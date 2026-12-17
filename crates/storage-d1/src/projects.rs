use std::collections::{HashMap, HashSet};

use worker::D1PreparedStatement;
use worker::d1::D1Type;
use workspace_core::{
    BOARD_RANK_STEP, BoardColumn, BoardColumnDraft, BoardColumnId, BoardColumnUpdate,
    DeleteColumnOutcome, DomainError, FileId, MilestoneDraft, MilestoneId, MilestoneUpdate,
    MoveTaskOutcome, NoteId, Project, ProjectDetails, ProjectDraft, ProjectId, ProjectListFilter,
    ProjectMilestone, ProjectUpdate, ProjectsRepository, ProjectsSnapshot, RankPlacement,
    RepositoryError, SubtaskDraft, SubtaskId, SubtaskUpdate, TagName, Task, TaskDraft, TaskId,
    TaskSubtask, TaskUpdate, Timestamp, WorkspaceId, compute_task_rank_placement,
};

use crate::rows::{
    BoardColumnRow, MilestoneRow, ProjectFileLinkRow, ProjectNoteLinkRow, ProjectRow,
    ProjectTagRow, TaskRow, TaskSubtaskRow, TaskTagRow,
};
use crate::{D1Store, d1_err, opt_text, rev_to_d1};

impl D1Store<'_> {
    async fn load_project_tags(
        &self,
        project_id: ProjectId,
    ) -> Result<Vec<TagName>, RepositoryError> {
        let pid = project_id.to_string();
        let rows: Vec<ProjectTagRow> = self
            .db
            .prepare(
                "SELECT project_id, tag FROM project_tags
                 WHERE project_id = ?1
                 ORDER BY position ASC, tag ASC",
            )
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter()
            .map(|r| r.into_pair().map(|(_, tag)| tag))
            .collect()
    }

    async fn get_project_with_tags(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
    ) -> Result<Option<Project>, RepositoryError> {
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, workspace_id, project_key, name, summary, description_md,
                        status, priority, target_date, favorite, next_task_seq,
                        archived_at, deleted_at, created_at, updated_at, revision
                 FROM projects
                 WHERE workspace_id = ?1 AND id = ?2",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid)])
            .map_err(d1_err)?
            .first::<ProjectRow>(None)
            .await
            .map_err(d1_err)?;
        let Some(row) = row else {
            return Ok(None);
        };
        let mut project = Project::try_from(row)?;
        project.tags = self.load_project_tags(project.id).await?;
        Ok(Some(project))
    }

    async fn get_editable_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
    ) -> Result<Project, RepositoryError> {
        let project = self
            .get_project_with_tags(workspace_id, project_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "project" })?;
        project.ensure_editable()?;
        Ok(project)
    }

    async fn list_project_columns(
        &self,
        project_id: ProjectId,
    ) -> Result<Vec<BoardColumn>, RepositoryError> {
        let pid = project_id.to_string();
        let rows: Vec<BoardColumnRow> = self
            .db
            .prepare(
                "SELECT id, project_id, name, category, rank, created_at, updated_at, revision
                 FROM project_columns
                 WHERE project_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter().map(BoardColumn::try_from).collect()
    }

    async fn get_project_column(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        column_id: BoardColumnId,
    ) -> Result<Option<BoardColumn>, RepositoryError> {
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let cid = column_id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, project_id, name, category, rank, created_at, updated_at, revision
                 FROM project_columns
                 WHERE workspace_id = ?1 AND project_id = ?2 AND id = ?3",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid), D1Type::Text(&cid)])
            .map_err(d1_err)?
            .first::<BoardColumnRow>(None)
            .await
            .map_err(d1_err)?;
        row.map(BoardColumn::try_from).transpose()
    }

    async fn list_project_tasks(
        &self,
        project_id: ProjectId,
    ) -> Result<Vec<Task>, RepositoryError> {
        let pid = project_id.to_string();
        let task_rows: Vec<TaskRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, project_id, column_id, identifier, title,
                        description_md, priority, due_date, rank, created_at, updated_at, revision
                 FROM tasks
                 WHERE project_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let tag_rows: Vec<TaskTagRow> = self
            .db
            .prepare(
                "SELECT tt.task_id, tt.tag
                 FROM task_tags tt
                 INNER JOIN tasks t ON t.id = tt.task_id
                 WHERE t.project_id = ?1
                 ORDER BY tt.position ASC, tt.tag ASC",
            )
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let subtask_rows: Vec<TaskSubtaskRow> = self
            .db
            .prepare(
                "SELECT id, task_id, title, done, rank, created_at, updated_at, revision
                 FROM task_subtasks
                 WHERE project_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        hydrate_tasks(task_rows, tag_rows, subtask_rows)
    }

    async fn list_project_milestones(
        &self,
        project_id: ProjectId,
    ) -> Result<Vec<ProjectMilestone>, RepositoryError> {
        let pid = project_id.to_string();
        let rows: Vec<MilestoneRow> = self
            .db
            .prepare(
                "SELECT id, project_id, title, due_date, done, rank, created_at, updated_at, revision
                 FROM project_milestones
                 WHERE project_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter().map(ProjectMilestone::try_from).collect()
    }

    async fn list_project_note_links(
        &self,
        project_id: ProjectId,
    ) -> Result<Vec<NoteId>, RepositoryError> {
        let pid = project_id.to_string();
        let rows: Vec<ProjectNoteLinkRow> = self
            .db
            .prepare(
                "SELECT l.project_id, l.note_id
                 FROM project_note_links l
                 INNER JOIN notes n ON n.id = l.note_id
                 WHERE l.project_id = ?1 AND n.deleted_at IS NULL
                 ORDER BY l.created_at DESC, l.note_id ASC",
            )
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter()
            .map(|r| {
                r.note_id
                    .parse::<NoteId>()
                    .map_err(|e| RepositoryError::CorruptData(format!("invalid note_id: {e}")))
            })
            .collect()
    }

    async fn list_project_file_links(
        &self,
        project_id: ProjectId,
    ) -> Result<Vec<FileId>, RepositoryError> {
        let pid = project_id.to_string();
        let rows: Vec<ProjectFileLinkRow> = self
            .db
            .prepare(
                "SELECT l.project_id, l.file_id
                 FROM project_file_links l
                 INNER JOIN files f ON f.id = l.file_id
                 WHERE l.project_id = ?1 AND f.deleted_at IS NULL
                 ORDER BY l.created_at DESC, l.file_id ASC",
            )
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;
        rows.into_iter()
            .map(|r| {
                r.file_id
                    .parse::<FileId>()
                    .map_err(|e| RepositoryError::CorruptData(format!("invalid file_id: {e}")))
            })
            .collect()
    }

    async fn hydrate_single_project(
        &self,
        project: Project,
    ) -> Result<ProjectDetails, RepositoryError> {
        let columns = self.list_project_columns(project.id).await?;
        let tasks = self.list_project_tasks(project.id).await?;
        let milestones = self.list_project_milestones(project.id).await?;
        let linked_note_ids = self.list_project_note_links(project.id).await?;
        let linked_file_ids = self.list_project_file_links(project.id).await?;
        Ok(ProjectDetails {
            project,
            columns,
            tasks,
            milestones,
            linked_note_ids,
            linked_file_ids,
        })
    }

    async fn hydrate_workspace_projects(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<(Vec<ProjectDetails>, Vec<Project>), RepositoryError> {
        let ws = workspace_id.to_string();

        let project_rows: Vec<ProjectRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, project_key, name, summary, description_md,
                        status, priority, target_date, favorite, next_task_seq,
                        archived_at, deleted_at, created_at, updated_at, revision
                 FROM projects
                 WHERE workspace_id = ?1
                 ORDER BY favorite DESC, updated_at DESC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let project_tag_rows: Vec<ProjectTagRow> = self
            .db
            .prepare(
                "SELECT pt.project_id, pt.tag
                 FROM project_tags pt
                 INNER JOIN projects p ON p.id = pt.project_id
                 WHERE p.workspace_id = ?1
                 ORDER BY pt.position ASC, pt.tag ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut tags_by_project: HashMap<String, Vec<TagName>> = HashMap::new();
        for row in project_tag_rows {
            let (pid, tag) = row.into_pair()?;
            tags_by_project.entry(pid).or_default().push(tag);
        }

        let mut active_projects = Vec::new();
        let mut trashed_projects = Vec::new();
        for row in project_rows {
            let pid = row.id.clone();
            let mut project = Project::try_from(row)?;
            if let Some(tags) = tags_by_project.remove(&pid) {
                project.tags = tags;
            }
            if project.is_trashed() {
                trashed_projects.push(project);
            } else {
                active_projects.push(project);
            }
        }

        if active_projects.is_empty() {
            return Ok((Vec::new(), trashed_projects));
        }

        let column_rows: Vec<BoardColumnRow> = self
            .db
            .prepare(
                "SELECT id, project_id, name, category, rank, created_at, updated_at, revision
                 FROM project_columns
                 WHERE workspace_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut cols_by_project: HashMap<ProjectId, Vec<BoardColumn>> = HashMap::new();
        for row in column_rows {
            let col = BoardColumn::try_from(row)?;
            cols_by_project.entry(col.project_id).or_default().push(col);
        }

        let task_rows: Vec<TaskRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, project_id, column_id, identifier, title,
                        description_md, priority, due_date, rank, created_at, updated_at, revision
                 FROM tasks
                 WHERE workspace_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let task_tag_rows: Vec<TaskTagRow> = self
            .db
            .prepare(
                "SELECT tt.task_id, tt.tag
                 FROM task_tags tt
                 INNER JOIN tasks t ON t.id = tt.task_id
                 WHERE t.workspace_id = ?1
                 ORDER BY tt.position ASC, tt.tag ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let subtask_rows: Vec<TaskSubtaskRow> = self
            .db
            .prepare(
                "SELECT id, task_id, title, done, rank, created_at, updated_at, revision
                 FROM task_subtasks
                 WHERE workspace_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let tasks = hydrate_tasks(task_rows, task_tag_rows, subtask_rows)?;
        let mut tasks_by_project: HashMap<ProjectId, Vec<Task>> = HashMap::new();
        for task in tasks {
            tasks_by_project
                .entry(task.project_id)
                .or_default()
                .push(task);
        }

        let milestone_rows: Vec<MilestoneRow> = self
            .db
            .prepare(
                "SELECT id, project_id, title, due_date, done, rank, created_at, updated_at, revision
                 FROM project_milestones
                 WHERE workspace_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut milestones_by_project: HashMap<ProjectId, Vec<ProjectMilestone>> = HashMap::new();
        for row in milestone_rows {
            let ms = ProjectMilestone::try_from(row)?;
            milestones_by_project
                .entry(ms.project_id)
                .or_default()
                .push(ms);
        }

        let note_link_rows: Vec<ProjectNoteLinkRow> = self
            .db
            .prepare(
                "SELECT l.project_id, l.note_id
                 FROM project_note_links l
                 INNER JOIN projects p ON p.id = l.project_id
                 INNER JOIN notes n ON n.id = l.note_id
                 WHERE p.workspace_id = ?1 AND n.deleted_at IS NULL
                 ORDER BY l.created_at DESC, l.note_id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut notes_by_project: HashMap<ProjectId, Vec<NoteId>> = HashMap::new();
        for row in note_link_rows {
            let pid: ProjectId = row
                .project_id
                .parse()
                .map_err(|e| RepositoryError::CorruptData(format!("invalid project_id: {e}")))?;
            let nid: NoteId = row
                .note_id
                .parse()
                .map_err(|e| RepositoryError::CorruptData(format!("invalid note_id: {e}")))?;
            notes_by_project.entry(pid).or_default().push(nid);
        }

        let file_link_rows: Vec<ProjectFileLinkRow> = self
            .db
            .prepare(
                "SELECT l.project_id, l.file_id
                 FROM project_file_links l
                 INNER JOIN projects p ON p.id = l.project_id
                 INNER JOIN files f ON f.id = l.file_id
                 WHERE p.workspace_id = ?1 AND f.deleted_at IS NULL
                 ORDER BY l.created_at DESC, l.file_id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut files_by_project: HashMap<ProjectId, Vec<FileId>> = HashMap::new();
        for row in file_link_rows {
            let pid: ProjectId = row
                .project_id
                .parse()
                .map_err(|e| RepositoryError::CorruptData(format!("invalid project_id: {e}")))?;
            let fid: FileId = row
                .file_id
                .parse()
                .map_err(|e| RepositoryError::CorruptData(format!("invalid file_id: {e}")))?;
            files_by_project.entry(pid).or_default().push(fid);
        }

        let details = active_projects
            .into_iter()
            .map(|project| {
                let pid = project.id;
                ProjectDetails {
                    project,
                    columns: cols_by_project.remove(&pid).unwrap_or_default(),
                    tasks: tasks_by_project.remove(&pid).unwrap_or_default(),
                    milestones: milestones_by_project.remove(&pid).unwrap_or_default(),
                    linked_note_ids: notes_by_project.remove(&pid).unwrap_or_default(),
                    linked_file_ids: files_by_project.remove(&pid).unwrap_or_default(),
                }
            })
            .collect();

        Ok((details, trashed_projects))
    }

    async fn max_column_rank_in_project(
        &self,
        project_id: ProjectId,
    ) -> Result<i64, RepositoryError> {
        let pid = project_id.to_string();
        let max_rank: Option<f64> = self
            .db
            .prepare("SELECT MAX(rank) AS max_rank FROM project_columns WHERE project_id = ?1")
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .first::<Option<f64>>(Some("max_rank"))
            .await
            .map_err(d1_err)?
            .flatten();
        Ok(max_rank.unwrap_or(0.0) as i64)
    }

    async fn max_task_rank_in_column(
        &self,
        project_id: ProjectId,
        column_id: BoardColumnId,
    ) -> Result<i64, RepositoryError> {
        let pid = project_id.to_string();
        let cid = column_id.to_string();
        let max_rank: Option<f64> = self
            .db
            .prepare(
                "SELECT MAX(rank) AS max_rank FROM tasks WHERE project_id = ?1 AND column_id = ?2",
            )
            .bind_refs(&[D1Type::Text(&pid), D1Type::Text(&cid)])
            .map_err(d1_err)?
            .first::<Option<f64>>(Some("max_rank"))
            .await
            .map_err(d1_err)?
            .flatten();
        Ok(max_rank.unwrap_or(0.0) as i64)
    }

    async fn load_task_with_relations(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
    ) -> Result<Option<Task>, RepositoryError> {
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let tid = task_id.to_string();
        let row = self
            .db
            .prepare(
                "SELECT id, workspace_id, project_id, column_id, identifier, title,
                        description_md, priority, due_date, rank, created_at, updated_at, revision
                 FROM tasks
                 WHERE workspace_id = ?1 AND project_id = ?2 AND id = ?3",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid), D1Type::Text(&tid)])
            .map_err(d1_err)?
            .first::<TaskRow>(None)
            .await
            .map_err(d1_err)?;
        let Some(row) = row else {
            return Ok(None);
        };

        let tag_rows: Vec<TaskTagRow> = self
            .db
            .prepare(
                "SELECT task_id, tag FROM task_tags
                 WHERE task_id = ?1
                 ORDER BY position ASC, tag ASC",
            )
            .bind_refs(&[D1Type::Text(&tid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let subtask_rows: Vec<TaskSubtaskRow> = self
            .db
            .prepare(
                "SELECT id, task_id, title, done, rank, created_at, updated_at, revision
                 FROM task_subtasks
                 WHERE task_id = ?1
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&tid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut tasks = hydrate_tasks(vec![row], tag_rows, subtask_rows)?;
        Ok(tasks.pop())
    }

    async fn ensure_note_active_in_workspace(
        &self,
        workspace_id: WorkspaceId,
        note_id: NoteId,
    ) -> Result<(), RepositoryError> {
        let ws = workspace_id.to_string();
        let nid = note_id.to_string();
        let found: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM notes WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&nid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        if found.is_some() {
            Ok(())
        } else {
            Err(RepositoryError::InvalidReference { field: "note_id" })
        }
    }

    async fn ensure_file_in_workspace(
        &self,
        workspace_id: WorkspaceId,
        file_id: FileId,
    ) -> Result<(), RepositoryError> {
        let ws = workspace_id.to_string();
        let fid = file_id.to_string();
        let found: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM files WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        if found.is_some() {
            Ok(())
        } else {
            Err(RepositoryError::InvalidReference { field: "file_id" })
        }
    }

    fn replace_project_tags_stmts(
        &self,
        project_id: ProjectId,
        tags: &[TagName],
    ) -> Result<Vec<D1PreparedStatement>, RepositoryError> {
        let pid = project_id.to_string();
        let mut stmts = Vec::with_capacity(tags.len() + 1);
        stmts.push(
            self.db
                .prepare("DELETE FROM project_tags WHERE project_id = ?1")
                .bind_refs(&[D1Type::Text(&pid)])
                .map_err(d1_err)?,
        );
        for (idx, tag) in tags.iter().enumerate() {
            stmts.push(
                self.db
                    .prepare(
                        "INSERT INTO project_tags (project_id, tag, position)
                         VALUES (?1, ?2, ?3)",
                    )
                    .bind_refs(&[
                        D1Type::Text(&pid),
                        D1Type::Text(tag.as_str()),
                        D1Type::Integer(idx as i32),
                    ])
                    .map_err(d1_err)?,
            );
        }
        Ok(stmts)
    }

    fn replace_task_tags_stmts(
        &self,
        task_id: TaskId,
        tags: &[TagName],
    ) -> Result<Vec<D1PreparedStatement>, RepositoryError> {
        let tid = task_id.to_string();
        let mut stmts = Vec::with_capacity(tags.len() + 1);
        stmts.push(
            self.db
                .prepare("DELETE FROM task_tags WHERE task_id = ?1")
                .bind_refs(&[D1Type::Text(&tid)])
                .map_err(d1_err)?,
        );
        for (idx, tag) in tags.iter().enumerate() {
            stmts.push(
                self.db
                    .prepare(
                        "INSERT INTO task_tags (task_id, tag, position)
                         VALUES (?1, ?2, ?3)",
                    )
                    .bind_refs(&[
                        D1Type::Text(&tid),
                        D1Type::Text(tag.as_str()),
                        D1Type::Integer(idx as i32),
                    ])
                    .map_err(d1_err)?,
            );
        }
        Ok(stmts)
    }

    fn touch_project_updated_stmt(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> Result<D1PreparedStatement, RepositoryError> {
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let now_str = now.to_rfc3339();
        self.db
            .prepare(
                "UPDATE projects
                 SET updated_at = CASE WHEN updated_at < ?1 THEN ?1 ELSE updated_at END
                 WHERE workspace_id = ?2 AND id = ?3",
            )
            .bind_refs(&[
                D1Type::Text(&now_str),
                D1Type::Text(&ws),
                D1Type::Text(&pid),
            ])
            .map_err(d1_err)
    }
}

fn hydrate_tasks(
    task_rows: Vec<TaskRow>,
    tag_rows: Vec<TaskTagRow>,
    subtask_rows: Vec<TaskSubtaskRow>,
) -> Result<Vec<Task>, RepositoryError> {
    let mut tags_by_task: HashMap<String, Vec<TagName>> = HashMap::new();
    for row in tag_rows {
        let (tid, tag) = row.into_pair()?;
        tags_by_task.entry(tid).or_default().push(tag);
    }

    let mut subtasks_by_task: HashMap<String, Vec<TaskSubtask>> = HashMap::new();
    for row in subtask_rows {
        let sub = TaskSubtask::try_from(row)?;
        subtasks_by_task
            .entry(sub.task_id.to_string())
            .or_default()
            .push(sub);
    }

    let mut tasks = Vec::with_capacity(task_rows.len());
    for row in task_rows {
        let tid = row.id.clone();
        let mut task = Task::try_from(row)?;
        if let Some(tags) = tags_by_task.remove(&tid) {
            task.tags = tags;
        }
        if let Some(subs) = subtasks_by_task.remove(&tid) {
            task.subtasks = subs;
        }
        tasks.push(task);
    }
    Ok(tasks)
}

impl ProjectsRepository for D1Store<'_> {
    async fn projects_snapshot(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<ProjectsSnapshot, RepositoryError> {
        let (projects, trashed_projects) = self.hydrate_workspace_projects(workspace_id).await?;
        Ok(ProjectsSnapshot {
            projects,
            trashed_projects,
        })
    }

    async fn list_projects(
        &self,
        workspace_id: WorkspaceId,
        filter: ProjectListFilter,
    ) -> Result<Vec<ProjectDetails>, RepositoryError> {
        let (projects, _) = self.hydrate_workspace_projects(workspace_id).await?;
        let needle = filter
            .query
            .as_deref()
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(str::to_ascii_lowercase);

        Ok(projects
            .into_iter()
            .filter(|details| {
                let p = &details.project;
                if !filter.include_archived && p.is_archived() {
                    return false;
                }
                if let Some(status) = filter.status
                    && p.status != status
                {
                    return false;
                }
                if let Some(ref q) = needle {
                    let matches_meta = p.name.as_str().to_ascii_lowercase().contains(q)
                        || p.key.as_str().to_ascii_lowercase().contains(q)
                        || p.summary.as_str().to_ascii_lowercase().contains(q)
                        || p.tags
                            .iter()
                            .any(|t| t.as_str().to_ascii_lowercase().contains(q));
                    if !matches_meta {
                        return false;
                    }
                }
                true
            })
            .collect())
    }

    async fn get_project_details(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
    ) -> Result<Option<ProjectDetails>, RepositoryError> {
        let Some(project) = self.get_project_with_tags(workspace_id, project_id).await? else {
            return Ok(None);
        };
        if project.is_trashed() {
            return Ok(None);
        }
        Ok(Some(self.hydrate_single_project(project).await?))
    }

    async fn create_project(
        &self,
        workspace_id: WorkspaceId,
        id: ProjectId,
        default_column_ids: [BoardColumnId; 3],
        draft: ProjectDraft,
        now: Timestamp,
    ) -> Result<ProjectDetails, RepositoryError> {
        let project = Project::create(id, workspace_id, draft, now)?;
        let columns = BoardColumn::default_columns(default_column_ids, project.id, now);

        let pid = project.id.to_string();
        let ws = project.workspace_id.to_string();
        let target_str = project.target_date.map(|d| d.to_iso_date());
        let created = project.created_at.to_rfc3339();
        let updated = project.updated_at.to_rfc3339();
        let rev = rev_to_d1(project.revision)?;

        let mut stmts = Vec::with_capacity(1 + project.tags.len() + columns.len());
        stmts.push(
            self.db
                .prepare(
                    "INSERT INTO projects (
                        id, workspace_id, project_key, name, summary, description_md,
                        status, priority, target_date, favorite, next_task_seq,
                        archived_at, deleted_at, created_at, updated_at, revision
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, NULL, ?12, ?13, ?14)",
                )
                .bind_refs(&[
                    D1Type::Text(&pid),
                    D1Type::Text(&ws),
                    D1Type::Text(project.key.as_str()),
                    D1Type::Text(project.name.as_str()),
                    D1Type::Text(project.summary.as_str()),
                    D1Type::Text(project.description_md.as_str()),
                    D1Type::Text(project.status.as_str()),
                    D1Type::Text(project.priority.as_str()),
                    opt_text(target_str.as_deref()),
                    D1Type::Integer(i32::from(project.favorite)),
                    D1Type::Real(project.next_task_seq as f64),
                    D1Type::Text(&created),
                    D1Type::Text(&updated),
                    D1Type::Real(rev),
                ])
                .map_err(d1_err)?,
        );

        for (idx, tag) in project.tags.iter().enumerate() {
            stmts.push(
                self.db
                    .prepare(
                        "INSERT INTO project_tags (project_id, tag, position)
                         VALUES (?1, ?2, ?3)",
                    )
                    .bind_refs(&[
                        D1Type::Text(&pid),
                        D1Type::Text(tag.as_str()),
                        D1Type::Integer(idx as i32),
                    ])
                    .map_err(d1_err)?,
            );
        }

        for col in &columns {
            let cid = col.id.to_string();
            let c_created = col.created_at.to_rfc3339();
            let c_updated = col.updated_at.to_rfc3339();
            let c_rev = rev_to_d1(col.revision)?;
            stmts.push(
                self.db
                    .prepare(
                        "INSERT INTO project_columns (
                            id, project_id, workspace_id, name, category, rank,
                            created_at, updated_at, revision
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    )
                    .bind_refs(&[
                        D1Type::Text(&cid),
                        D1Type::Text(&pid),
                        D1Type::Text(&ws),
                        D1Type::Text(col.name.as_str()),
                        D1Type::Text(col.category.as_str()),
                        D1Type::Real(col.rank as f64),
                        D1Type::Text(&c_created),
                        D1Type::Text(&c_updated),
                        D1Type::Real(c_rev),
                    ])
                    .map_err(d1_err)?,
            );
        }

        self.db.batch(stmts).await.map_err(d1_err)?;

        Ok(ProjectDetails {
            project,
            columns,
            tasks: Vec::new(),
            milestones: Vec::new(),
            linked_note_ids: Vec::new(),
            linked_file_ids: Vec::new(),
        })
    }

    async fn update_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        patch: ProjectUpdate,
        now: Timestamp,
    ) -> Result<Project, RepositoryError> {
        let mut project = self
            .get_project_with_tags(workspace_id, project_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "project" })?;
        let tags_provided = patch.tags.is_some();

        if project.apply_update(patch, now)? {
            let ws = workspace_id.to_string();
            let pid = project_id.to_string();
            let target_str = project.target_date.map(|d| d.to_iso_date());
            let updated = project.updated_at.to_rfc3339();
            let rev = rev_to_d1(project.revision)?;

            let mut stmts = Vec::new();
            stmts.push(
                self.db
                    .prepare(
                        "UPDATE projects
                         SET project_key = ?1, name = ?2, summary = ?3, description_md = ?4,
                             status = ?5, priority = ?6, target_date = ?7, favorite = ?8,
                             updated_at = ?9, revision = ?10
                         WHERE workspace_id = ?11 AND id = ?12",
                    )
                    .bind_refs(&[
                        D1Type::Text(project.key.as_str()),
                        D1Type::Text(project.name.as_str()),
                        D1Type::Text(project.summary.as_str()),
                        D1Type::Text(project.description_md.as_str()),
                        D1Type::Text(project.status.as_str()),
                        D1Type::Text(project.priority.as_str()),
                        opt_text(target_str.as_deref()),
                        D1Type::Integer(i32::from(project.favorite)),
                        D1Type::Text(&updated),
                        D1Type::Real(rev),
                        D1Type::Text(&ws),
                        D1Type::Text(&pid),
                    ])
                    .map_err(d1_err)?,
            );
            if tags_provided {
                stmts.extend(self.replace_project_tags_stmts(project.id, &project.tags)?);
            }
            self.db.batch(stmts).await.map_err(d1_err)?;
        }

        Ok(project)
    }

    async fn archive_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> Result<Project, RepositoryError> {
        let mut project = self
            .get_project_with_tags(workspace_id, project_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "project" })?;
        project.archive(now)?;

        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let archived = project.archived_at.map(|ts| ts.to_rfc3339());
        let updated = project.updated_at.to_rfc3339();
        let rev = rev_to_d1(project.revision)?;

        self.db
            .prepare(
                "UPDATE projects
                 SET archived_at = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(archived.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&pid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(project)
    }

    async fn unarchive_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> Result<Project, RepositoryError> {
        let mut project = self
            .get_project_with_tags(workspace_id, project_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "project" })?;
        project.unarchive(now)?;

        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let updated = project.updated_at.to_rfc3339();
        let rev = rev_to_d1(project.revision)?;

        self.db
            .prepare(
                "UPDATE projects
                 SET archived_at = NULL, updated_at = ?1, revision = ?2
                 WHERE workspace_id = ?3 AND id = ?4",
            )
            .bind_refs(&[
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&pid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(project)
    }

    async fn trash_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> Result<Project, RepositoryError> {
        let mut project = self
            .get_project_with_tags(workspace_id, project_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "project" })?;
        project.trash(now)?;

        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let deleted = project.deleted_at.map(|ts| ts.to_rfc3339());
        let updated = project.updated_at.to_rfc3339();
        let rev = rev_to_d1(project.revision)?;

        self.db
            .prepare(
                "UPDATE projects
                 SET deleted_at = ?1, updated_at = ?2, revision = ?3
                 WHERE workspace_id = ?4 AND id = ?5",
            )
            .bind_refs(&[
                opt_text(deleted.as_deref()),
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&pid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        Ok(project)
    }

    async fn restore_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        now: Timestamp,
    ) -> Result<ProjectDetails, RepositoryError> {
        let mut project = self
            .get_project_with_tags(workspace_id, project_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "project" })?;
        project.restore(now)?;

        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let updated = project.updated_at.to_rfc3339();
        let rev = rev_to_d1(project.revision)?;

        self.db
            .prepare(
                "UPDATE projects
                 SET deleted_at = NULL, updated_at = ?1, revision = ?2
                 WHERE workspace_id = ?3 AND id = ?4",
            )
            .bind_refs(&[
                D1Type::Text(&updated),
                D1Type::Real(rev),
                D1Type::Text(&ws),
                D1Type::Text(&pid),
            ])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;

        self.hydrate_single_project(project).await
    }

    async fn permanently_delete_project(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
    ) -> Result<(), RepositoryError> {
        let project = self
            .get_project_with_tags(workspace_id, project_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "project" })?;
        if !project.is_trashed() {
            return Err(RepositoryError::Domain(DomainError::ProjectNotTrashed));
        }

        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        self.db
            .prepare("DELETE FROM projects WHERE workspace_id = ?1 AND id = ?2")
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid)])
            .map_err(d1_err)?
            .run()
            .await
            .map_err(d1_err)?;
        Ok(())
    }

    async fn empty_project_trash(
        &self,
        workspace_id: WorkspaceId,
    ) -> Result<usize, RepositoryError> {
        let ws = workspace_id.to_string();
        // D1's `meta().changes` counts cascaded child rows (columns, tasks, etc.),
        // so count the trashed project rows directly before deleting them.
        let count: Option<f64> = self
            .db
            .prepare(
                "SELECT COUNT(*) AS cnt FROM projects
                 WHERE workspace_id = ?1 AND deleted_at IS NOT NULL",
            )
            .bind_refs(&[D1Type::Text(&ws)])
            .map_err(d1_err)?
            .first::<f64>(Some("cnt"))
            .await
            .map_err(d1_err)?;
        let deleted = count.unwrap_or(0.0).max(0.0) as usize;
        if deleted > 0 {
            self.db
                .prepare("DELETE FROM projects WHERE workspace_id = ?1 AND deleted_at IS NOT NULL")
                .bind_refs(&[D1Type::Text(&ws)])
                .map_err(d1_err)?
                .run()
                .await
                .map_err(d1_err)?;
        }
        Ok(deleted)
    }

    async fn create_board_column(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        id: BoardColumnId,
        draft: BoardColumnDraft,
        now: Timestamp,
    ) -> Result<BoardColumn, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let next_rank = self
            .max_column_rank_in_project(project_id)
            .await?
            .saturating_add(BOARD_RANK_STEP);
        let col = BoardColumn::create(id, project_id, draft, next_rank, now)?;

        let cid = col.id.to_string();
        let pid = project_id.to_string();
        let ws = workspace_id.to_string();
        let created = col.created_at.to_rfc3339();
        let updated = col.updated_at.to_rfc3339();
        let rev = rev_to_d1(col.revision)?;

        let stmts = vec![
            self.db
                .prepare(
                    "INSERT INTO project_columns (
                        id, project_id, workspace_id, name, category, rank,
                        created_at, updated_at, revision
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                )
                .bind_refs(&[
                    D1Type::Text(&cid),
                    D1Type::Text(&pid),
                    D1Type::Text(&ws),
                    D1Type::Text(col.name.as_str()),
                    D1Type::Text(col.category.as_str()),
                    D1Type::Real(col.rank as f64),
                    D1Type::Text(&created),
                    D1Type::Text(&updated),
                    D1Type::Real(rev),
                ])
                .map_err(d1_err)?,
            self.touch_project_updated_stmt(workspace_id, project_id, now)?,
        ];
        self.db.batch(stmts).await.map_err(d1_err)?;
        Ok(col)
    }

    async fn update_board_column(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        column_id: BoardColumnId,
        patch: BoardColumnUpdate,
        now: Timestamp,
    ) -> Result<BoardColumn, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let mut col = self
            .get_project_column(workspace_id, project_id, column_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "column" })?;

        if col.apply_update(patch, now)? {
            let ws = workspace_id.to_string();
            let cid = column_id.to_string();
            let updated = col.updated_at.to_rfc3339();
            let rev = rev_to_d1(col.revision)?;

            let stmts = vec![
                self.db
                    .prepare(
                        "UPDATE project_columns
                         SET name = ?1, category = ?2, updated_at = ?3, revision = ?4
                         WHERE workspace_id = ?5 AND id = ?6",
                    )
                    .bind_refs(&[
                        D1Type::Text(col.name.as_str()),
                        D1Type::Text(col.category.as_str()),
                        D1Type::Text(&updated),
                        D1Type::Real(rev),
                        D1Type::Text(&ws),
                        D1Type::Text(&cid),
                    ])
                    .map_err(d1_err)?,
                self.touch_project_updated_stmt(workspace_id, project_id, now)?,
            ];
            self.db.batch(stmts).await.map_err(d1_err)?;
        }

        Ok(col)
    }

    async fn reorder_board_columns(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        ordered_column_ids: Vec<BoardColumnId>,
        now: Timestamp,
    ) -> Result<Vec<BoardColumn>, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let existing = self.list_project_columns(project_id).await?;

        let unique: HashSet<BoardColumnId> = ordered_column_ids.iter().copied().collect();
        if ordered_column_ids.len() != existing.len()
            || unique.len() != existing.len()
            || !existing.iter().all(|c| unique.contains(&c.id))
        {
            return Err(RepositoryError::InvalidReference {
                field: "column_ids",
            });
        }

        let mut by_id: HashMap<BoardColumnId, BoardColumn> =
            existing.into_iter().map(|c| (c.id, c)).collect();
        let ws = workspace_id.to_string();
        let mut stmts = Vec::with_capacity(ordered_column_ids.len() + 1);
        let mut reordered = Vec::with_capacity(ordered_column_ids.len());

        for (idx, cid) in ordered_column_ids.into_iter().enumerate() {
            let mut col = by_id
                .remove(&cid)
                .ok_or(RepositoryError::NotFound { entity: "column" })?;
            let new_rank = ((idx as i64) + 1) * BOARD_RANK_STEP;
            if col.rank != new_rank {
                col.rank = new_rank;
                col.revision = col
                    .revision
                    .next()
                    .ok_or(RepositoryError::Domain(DomainError::RevisionOverflow))?;
                col.updated_at = col.updated_at.max(now);
                let cid_str = col.id.to_string();
                let updated = col.updated_at.to_rfc3339();
                let rev = rev_to_d1(col.revision)?;
                stmts.push(
                    self.db
                        .prepare(
                            "UPDATE project_columns
                             SET rank = ?1, updated_at = ?2, revision = ?3
                             WHERE workspace_id = ?4 AND id = ?5",
                        )
                        .bind_refs(&[
                            D1Type::Real(col.rank as f64),
                            D1Type::Text(&updated),
                            D1Type::Real(rev),
                            D1Type::Text(&ws),
                            D1Type::Text(&cid_str),
                        ])
                        .map_err(d1_err)?,
                );
            }
            reordered.push(col);
        }

        if !stmts.is_empty() {
            stmts.push(self.touch_project_updated_stmt(workspace_id, project_id, now)?);
            self.db.batch(stmts).await.map_err(d1_err)?;
        }

        Ok(reordered)
    }

    async fn delete_board_column(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        column_id: BoardColumnId,
        move_to_column_id: Option<BoardColumnId>,
        now: Timestamp,
    ) -> Result<DeleteColumnOutcome, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let columns = self.list_project_columns(project_id).await?;
        if !columns.iter().any(|c| c.id == column_id) {
            return Err(RepositoryError::NotFound { entity: "column" });
        }
        if columns.len() <= 1 {
            return Err(RepositoryError::Domain(DomainError::LastBoardColumn));
        }
        if move_to_column_id == Some(column_id) {
            return Err(RepositoryError::Domain(
                DomainError::CannotMoveColumnTasksToSelf,
            ));
        }

        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let cid = column_id.to_string();

        let task_rows: Vec<TaskRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, project_id, column_id, identifier, title,
                        description_md, priority, due_date, rank, created_at, updated_at, revision
                 FROM tasks
                 WHERE workspace_id = ?1 AND project_id = ?2 AND column_id = ?3
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid), D1Type::Text(&cid)])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let mut stmts = Vec::new();
        let mut moved_task_ids = Vec::new();
        let mut effective_dest = None;

        if !task_rows.is_empty() {
            let dest_id =
                move_to_column_id.ok_or(RepositoryError::Domain(DomainError::ColumnNotEmpty))?;
            if !columns.iter().any(|c| c.id == dest_id) {
                return Err(RepositoryError::InvalidReference {
                    field: "move_to_column_id",
                });
            }
            effective_dest = Some(dest_id);
            let dest_str = dest_id.to_string();
            let mut next_rank = self.max_task_rank_in_column(project_id, dest_id).await?;
            let now_str = now.to_rfc3339();

            for row in task_rows {
                let mut task = Task::try_from(row)?;
                next_rank = next_rank.saturating_add(BOARD_RANK_STEP);
                task.revision = task
                    .revision
                    .next()
                    .ok_or(RepositoryError::Domain(DomainError::RevisionOverflow))?;
                task.updated_at = task.updated_at.max(now);
                let tid = task.id.to_string();
                let updated = task.updated_at.to_rfc3339();
                let rev = rev_to_d1(task.revision)?;
                stmts.push(
                    self.db
                        .prepare(
                            "UPDATE tasks
                             SET column_id = ?1, rank = ?2, updated_at = ?3, revision = ?4
                             WHERE workspace_id = ?5 AND id = ?6",
                        )
                        .bind_refs(&[
                            D1Type::Text(&dest_str),
                            D1Type::Real(next_rank as f64),
                            D1Type::Text(if updated.is_empty() {
                                &now_str
                            } else {
                                &updated
                            }),
                            D1Type::Real(rev),
                            D1Type::Text(&ws),
                            D1Type::Text(&tid),
                        ])
                        .map_err(d1_err)?,
                );
                moved_task_ids.push(task.id);
            }
        }

        stmts.push(
            self.db
                .prepare("DELETE FROM project_columns WHERE workspace_id = ?1 AND id = ?2")
                .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&cid)])
                .map_err(d1_err)?,
        );
        stmts.push(self.touch_project_updated_stmt(workspace_id, project_id, now)?);
        self.db.batch(stmts).await.map_err(d1_err)?;

        Ok(DeleteColumnOutcome {
            deleted_column_id: column_id,
            moved_to_column_id: effective_dest,
            moved_task_ids,
        })
    }

    async fn create_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        id: TaskId,
        draft: TaskDraft,
        now: Timestamp,
    ) -> Result<Task, RepositoryError> {
        let mut project = self.get_editable_project(workspace_id, project_id).await?;
        let validated = draft.validate()?;

        let columns = self.list_project_columns(project_id).await?;
        let target_column_id = match validated.column_id {
            Some(cid) => {
                if !columns.iter().any(|c| c.id == cid) {
                    return Err(RepositoryError::InvalidReference { field: "column_id" });
                }
                cid
            }
            None => columns
                .first()
                .map(|c| c.id)
                .ok_or(RepositoryError::NotFound { entity: "column" })?,
        };

        let identifier = project.allocate_task_identifier(now)?;
        let rank = self
            .max_task_rank_in_column(project_id, target_column_id)
            .await?
            .saturating_add(BOARD_RANK_STEP);
        let task = Task::create(
            id,
            workspace_id,
            project_id,
            target_column_id,
            identifier,
            validated,
            rank,
            now,
        );

        let tid = task.id.to_string();
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let cid = task.column_id.to_string();
        let due_str = task.due_date.map(|d| d.to_iso_date());
        let created = task.created_at.to_rfc3339();
        let updated = task.updated_at.to_rfc3339();
        let rev = rev_to_d1(task.revision)?;
        let p_updated = project.updated_at.to_rfc3339();

        let mut stmts = Vec::with_capacity(2 + task.tags.len());
        stmts.push(
            self.db
                .prepare(
                    "INSERT INTO tasks (
                        id, workspace_id, project_id, column_id, identifier, title,
                        description_md, priority, due_date, rank, created_at, updated_at, revision
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                )
                .bind_refs(&[
                    D1Type::Text(&tid),
                    D1Type::Text(&ws),
                    D1Type::Text(&pid),
                    D1Type::Text(&cid),
                    D1Type::Text(&task.identifier),
                    D1Type::Text(task.title.as_str()),
                    D1Type::Text(task.description_md.as_str()),
                    D1Type::Text(task.priority.as_str()),
                    opt_text(due_str.as_deref()),
                    D1Type::Real(task.rank as f64),
                    D1Type::Text(&created),
                    D1Type::Text(&updated),
                    D1Type::Real(rev),
                ])
                .map_err(d1_err)?,
        );

        for (idx, tag) in task.tags.iter().enumerate() {
            stmts.push(
                self.db
                    .prepare(
                        "INSERT INTO task_tags (task_id, tag, position)
                         VALUES (?1, ?2, ?3)",
                    )
                    .bind_refs(&[
                        D1Type::Text(&tid),
                        D1Type::Text(tag.as_str()),
                        D1Type::Integer(idx as i32),
                    ])
                    .map_err(d1_err)?,
            );
        }

        stmts.push(
            self.db
                .prepare(
                    "UPDATE projects
                     SET next_task_seq = ?1, updated_at = ?2
                     WHERE workspace_id = ?3 AND id = ?4",
                )
                .bind_refs(&[
                    D1Type::Real(project.next_task_seq as f64),
                    D1Type::Text(&p_updated),
                    D1Type::Text(&ws),
                    D1Type::Text(&pid),
                ])
                .map_err(d1_err)?,
        );

        self.db.batch(stmts).await.map_err(d1_err)?;
        Ok(task)
    }

    async fn get_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
    ) -> Result<Option<Task>, RepositoryError> {
        let Some(project) = self.get_project_with_tags(workspace_id, project_id).await? else {
            return Ok(None);
        };
        if project.is_trashed() {
            return Ok(None);
        }
        self.load_task_with_relations(workspace_id, project_id, task_id)
            .await
    }

    async fn update_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        patch: TaskUpdate,
        now: Timestamp,
    ) -> Result<Task, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let mut task = self
            .load_task_with_relations(workspace_id, project_id, task_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "task" })?;

        let previous_column = task.column_id;
        if let Some(dest_col) = patch.column_id
            && self
                .get_project_column(workspace_id, project_id, dest_col)
                .await?
                .is_none()
        {
            return Err(RepositoryError::InvalidReference { field: "column_id" });
        }

        let tags_provided = patch.tags.is_some();
        if task.apply_update(patch, now)? {
            if task.column_id != previous_column {
                task.rank = self
                    .max_task_rank_in_column(project_id, task.column_id)
                    .await?
                    .saturating_add(BOARD_RANK_STEP);
            }

            let ws = workspace_id.to_string();
            let tid = task_id.to_string();
            let cid = task.column_id.to_string();
            let due_str = task.due_date.map(|d| d.to_iso_date());
            let updated = task.updated_at.to_rfc3339();
            let rev = rev_to_d1(task.revision)?;

            let mut stmts = Vec::new();
            stmts.push(
                self.db
                    .prepare(
                        "UPDATE tasks
                         SET column_id = ?1, title = ?2, description_md = ?3, priority = ?4,
                             due_date = ?5, rank = ?6, updated_at = ?7, revision = ?8
                         WHERE workspace_id = ?9 AND id = ?10",
                    )
                    .bind_refs(&[
                        D1Type::Text(&cid),
                        D1Type::Text(task.title.as_str()),
                        D1Type::Text(task.description_md.as_str()),
                        D1Type::Text(task.priority.as_str()),
                        opt_text(due_str.as_deref()),
                        D1Type::Real(task.rank as f64),
                        D1Type::Text(&updated),
                        D1Type::Real(rev),
                        D1Type::Text(&ws),
                        D1Type::Text(&tid),
                    ])
                    .map_err(d1_err)?,
            );
            if tags_provided {
                stmts.extend(self.replace_task_tags_stmts(task.id, &task.tags)?);
            }
            stmts.push(self.touch_project_updated_stmt(workspace_id, project_id, now)?);
            self.db.batch(stmts).await.map_err(d1_err)?;
        }

        Ok(task)
    }

    async fn move_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        target_column_id: BoardColumnId,
        before_task_id: Option<TaskId>,
        now: Timestamp,
    ) -> Result<MoveTaskOutcome, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let mut task = self
            .load_task_with_relations(workspace_id, project_id, task_id)
            .await?
            .ok_or(RepositoryError::NotFound { entity: "task" })?;

        if self
            .get_project_column(workspace_id, project_id, target_column_id)
            .await?
            .is_none()
        {
            return Err(RepositoryError::InvalidReference { field: "column_id" });
        }

        if before_task_id == Some(task_id) && task.column_id == target_column_id {
            return Ok(MoveTaskOutcome {
                task,
                rebalanced_tasks: None,
            });
        }

        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let dest_cid = target_column_id.to_string();

        let dest_rows: Vec<TaskRow> = self
            .db
            .prepare(
                "SELECT id, workspace_id, project_id, column_id, identifier, title,
                        description_md, priority, due_date, rank, created_at, updated_at, revision
                 FROM tasks
                 WHERE workspace_id = ?1 AND project_id = ?2 AND column_id = ?3
                 ORDER BY rank ASC, id ASC",
            )
            .bind_refs(&[
                D1Type::Text(&ws),
                D1Type::Text(&pid),
                D1Type::Text(&dest_cid),
            ])
            .map_err(d1_err)?
            .all()
            .await
            .map_err(d1_err)?
            .results()
            .map_err(d1_err)?;

        let ordered_pairs: Vec<(TaskId, i64)> = dest_rows
            .iter()
            .map(|r| {
                let id = r
                    .id
                    .parse::<TaskId>()
                    .map_err(|e| RepositoryError::CorruptData(format!("invalid tasks.id: {e}")))?;
                Ok((id, r.rank as i64))
            })
            .collect::<Result<Vec<_>, RepositoryError>>()?;

        let placement = compute_task_rank_placement(&ordered_pairs, task_id, before_task_id)
            .map_err(|_| RepositoryError::InvalidReference {
                field: "before_task_id",
            })?;

        match placement {
            RankPlacement::Direct(new_rank) => {
                if task.column_id == target_column_id && task.rank == new_rank {
                    return Ok(MoveTaskOutcome {
                        task,
                        rebalanced_tasks: None,
                    });
                }
                task.column_id = target_column_id;
                task.rank = new_rank;
                task.revision = task
                    .revision
                    .next()
                    .ok_or(RepositoryError::Domain(DomainError::RevisionOverflow))?;
                task.updated_at = task.updated_at.max(now);

                let tid = task.id.to_string();
                let updated = task.updated_at.to_rfc3339();
                let rev = rev_to_d1(task.revision)?;

                let stmts = vec![
                    self.db
                        .prepare(
                            "UPDATE tasks
                             SET column_id = ?1, rank = ?2, updated_at = ?3, revision = ?4
                             WHERE workspace_id = ?5 AND id = ?6",
                        )
                        .bind_refs(&[
                            D1Type::Text(&dest_cid),
                            D1Type::Real(task.rank as f64),
                            D1Type::Text(&updated),
                            D1Type::Real(rev),
                            D1Type::Text(&ws),
                            D1Type::Text(&tid),
                        ])
                        .map_err(d1_err)?,
                    self.touch_project_updated_stmt(workspace_id, project_id, now)?,
                ];
                self.db.batch(stmts).await.map_err(d1_err)?;

                Ok(MoveTaskOutcome {
                    task,
                    rebalanced_tasks: None,
                })
            }
            RankPlacement::Rebalanced(pairs) => {
                let mut stmts = Vec::with_capacity(pairs.len() + 1);
                for (id, rank) in &pairs {
                    let id_str = id.to_string();
                    if *id == task.id {
                        task.column_id = target_column_id;
                        task.rank = *rank;
                        task.revision = task
                            .revision
                            .next()
                            .ok_or(RepositoryError::Domain(DomainError::RevisionOverflow))?;
                        task.updated_at = task.updated_at.max(now);
                        let updated = task.updated_at.to_rfc3339();
                        let rev = rev_to_d1(task.revision)?;
                        stmts.push(
                            self.db
                                .prepare(
                                    "UPDATE tasks
                                     SET column_id = ?1, rank = ?2, updated_at = ?3, revision = ?4
                                     WHERE workspace_id = ?5 AND id = ?6",
                                )
                                .bind_refs(&[
                                    D1Type::Text(&dest_cid),
                                    D1Type::Real(*rank as f64),
                                    D1Type::Text(&updated),
                                    D1Type::Real(rev),
                                    D1Type::Text(&ws),
                                    D1Type::Text(&id_str),
                                ])
                                .map_err(d1_err)?,
                        );
                    } else {
                        let now_str = now.to_rfc3339();
                        stmts.push(
                            self.db
                                .prepare(
                                    "UPDATE tasks
                                     SET rank = ?1, updated_at = CASE WHEN updated_at < ?2 THEN ?2 ELSE updated_at END,
                                         revision = revision + 1
                                     WHERE workspace_id = ?3 AND id = ?4",
                                )
                                .bind_refs(&[
                                    D1Type::Real(*rank as f64),
                                    D1Type::Text(&now_str),
                                    D1Type::Text(&ws),
                                    D1Type::Text(&id_str),
                                ])
                                .map_err(d1_err)?,
                        );
                    }
                }
                stmts.push(self.touch_project_updated_stmt(workspace_id, project_id, now)?);
                self.db.batch(stmts).await.map_err(d1_err)?;

                let all_project_tasks = self.list_project_tasks(project_id).await?;
                let col_tasks: Vec<Task> = all_project_tasks
                    .into_iter()
                    .filter(|t| t.column_id == target_column_id)
                    .collect();
                let refreshed = col_tasks
                    .iter()
                    .find(|t| t.id == task.id)
                    .cloned()
                    .unwrap_or(task);

                Ok(MoveTaskOutcome {
                    task: refreshed,
                    rebalanced_tasks: Some(col_tasks),
                })
            }
        }
    }

    async fn delete_task(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        now: Timestamp,
    ) -> Result<(), RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let tid = task_id.to_string();

        let exists: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM tasks WHERE workspace_id = ?1 AND project_id = ?2 AND id = ?3",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid), D1Type::Text(&tid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        if exists.is_none() {
            return Err(RepositoryError::NotFound { entity: "task" });
        }

        let stmts = vec![
            self.db
                .prepare(
                    "DELETE FROM tasks WHERE workspace_id = ?1 AND project_id = ?2 AND id = ?3",
                )
                .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid), D1Type::Text(&tid)])
                .map_err(d1_err)?,
            self.touch_project_updated_stmt(workspace_id, project_id, now)?,
        ];
        self.db.batch(stmts).await.map_err(d1_err)?;
        Ok(())
    }

    async fn create_subtask(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        id: SubtaskId,
        draft: SubtaskDraft,
        now: Timestamp,
    ) -> Result<TaskSubtask, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let tid = task_id.to_string();

        let task_exists: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM tasks WHERE workspace_id = ?1 AND project_id = ?2 AND id = ?3",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid), D1Type::Text(&tid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        if task_exists.is_none() {
            return Err(RepositoryError::NotFound { entity: "task" });
        }

        let max_rank: Option<f64> = self
            .db
            .prepare("SELECT MAX(rank) AS max_rank FROM task_subtasks WHERE task_id = ?1")
            .bind_refs(&[D1Type::Text(&tid)])
            .map_err(d1_err)?
            .first::<Option<f64>>(Some("max_rank"))
            .await
            .map_err(d1_err)?
            .flatten();
        let next_rank = (max_rank.unwrap_or(0.0) as i64).saturating_add(BOARD_RANK_STEP);

        let sub = TaskSubtask::create(id, task_id, draft, next_rank, now)?;
        let sid = sub.id.to_string();
        let created = sub.created_at.to_rfc3339();
        let updated = sub.updated_at.to_rfc3339();
        let rev = rev_to_d1(sub.revision)?;

        let stmts = vec![
            self.db
                .prepare(
                    "INSERT INTO task_subtasks (
                        id, task_id, project_id, workspace_id, title, done, rank,
                        created_at, updated_at, revision
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                )
                .bind_refs(&[
                    D1Type::Text(&sid),
                    D1Type::Text(&tid),
                    D1Type::Text(&pid),
                    D1Type::Text(&ws),
                    D1Type::Text(sub.title.as_str()),
                    D1Type::Integer(i32::from(sub.done)),
                    D1Type::Real(sub.rank as f64),
                    D1Type::Text(&created),
                    D1Type::Text(&updated),
                    D1Type::Real(rev),
                ])
                .map_err(d1_err)?,
            self.touch_project_updated_stmt(workspace_id, project_id, now)?,
        ];
        self.db.batch(stmts).await.map_err(d1_err)?;
        Ok(sub)
    }

    async fn update_subtask(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        subtask_id: SubtaskId,
        patch: SubtaskUpdate,
        now: Timestamp,
    ) -> Result<TaskSubtask, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let tid = task_id.to_string();
        let sid = subtask_id.to_string();

        let row = self
            .db
            .prepare(
                "SELECT id, task_id, title, done, rank, created_at, updated_at, revision
                 FROM task_subtasks
                 WHERE workspace_id = ?1 AND project_id = ?2 AND task_id = ?3 AND id = ?4",
            )
            .bind_refs(&[
                D1Type::Text(&ws),
                D1Type::Text(&pid),
                D1Type::Text(&tid),
                D1Type::Text(&sid),
            ])
            .map_err(d1_err)?
            .first::<TaskSubtaskRow>(None)
            .await
            .map_err(d1_err)?;
        let mut sub = row
            .map(TaskSubtask::try_from)
            .transpose()?
            .ok_or(RepositoryError::NotFound { entity: "subtask" })?;

        if sub.apply_update(patch, now)? {
            let updated = sub.updated_at.to_rfc3339();
            let rev = rev_to_d1(sub.revision)?;
            let stmts = vec![
                self.db
                    .prepare(
                        "UPDATE task_subtasks
                         SET title = ?1, done = ?2, updated_at = ?3, revision = ?4
                         WHERE workspace_id = ?5 AND id = ?6",
                    )
                    .bind_refs(&[
                        D1Type::Text(sub.title.as_str()),
                        D1Type::Integer(i32::from(sub.done)),
                        D1Type::Text(&updated),
                        D1Type::Real(rev),
                        D1Type::Text(&ws),
                        D1Type::Text(&sid),
                    ])
                    .map_err(d1_err)?,
                self.touch_project_updated_stmt(workspace_id, project_id, now)?,
            ];
            self.db.batch(stmts).await.map_err(d1_err)?;
        }
        Ok(sub)
    }

    async fn delete_subtask(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        task_id: TaskId,
        subtask_id: SubtaskId,
        now: Timestamp,
    ) -> Result<(), RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let tid = task_id.to_string();
        let sid = subtask_id.to_string();

        let exists: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM task_subtasks
                 WHERE workspace_id = ?1 AND project_id = ?2 AND task_id = ?3 AND id = ?4",
            )
            .bind_refs(&[
                D1Type::Text(&ws),
                D1Type::Text(&pid),
                D1Type::Text(&tid),
                D1Type::Text(&sid),
            ])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        if exists.is_none() {
            return Err(RepositoryError::NotFound { entity: "subtask" });
        }

        let stmts = vec![
            self.db
                .prepare("DELETE FROM task_subtasks WHERE workspace_id = ?1 AND id = ?2")
                .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&sid)])
                .map_err(d1_err)?,
            self.touch_project_updated_stmt(workspace_id, project_id, now)?,
        ];
        self.db.batch(stmts).await.map_err(d1_err)?;
        Ok(())
    }

    async fn create_milestone(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        id: MilestoneId,
        draft: MilestoneDraft,
        now: Timestamp,
    ) -> Result<ProjectMilestone, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();

        let max_rank: Option<f64> = self
            .db
            .prepare("SELECT MAX(rank) AS max_rank FROM project_milestones WHERE project_id = ?1")
            .bind_refs(&[D1Type::Text(&pid)])
            .map_err(d1_err)?
            .first::<Option<f64>>(Some("max_rank"))
            .await
            .map_err(d1_err)?
            .flatten();
        let next_rank = (max_rank.unwrap_or(0.0) as i64).saturating_add(BOARD_RANK_STEP);

        let ms = ProjectMilestone::create(id, project_id, draft, next_rank, now)?;
        let mid = ms.id.to_string();
        let due_str = ms.due_date.map(|d| d.to_iso_date());
        let created = ms.created_at.to_rfc3339();
        let updated = ms.updated_at.to_rfc3339();
        let rev = rev_to_d1(ms.revision)?;

        let stmts = vec![
            self.db
                .prepare(
                    "INSERT INTO project_milestones (
                        id, project_id, workspace_id, title, due_date, done, rank,
                        created_at, updated_at, revision
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                )
                .bind_refs(&[
                    D1Type::Text(&mid),
                    D1Type::Text(&pid),
                    D1Type::Text(&ws),
                    D1Type::Text(ms.title.as_str()),
                    opt_text(due_str.as_deref()),
                    D1Type::Integer(i32::from(ms.done)),
                    D1Type::Real(ms.rank as f64),
                    D1Type::Text(&created),
                    D1Type::Text(&updated),
                    D1Type::Real(rev),
                ])
                .map_err(d1_err)?,
            self.touch_project_updated_stmt(workspace_id, project_id, now)?,
        ];
        self.db.batch(stmts).await.map_err(d1_err)?;
        Ok(ms)
    }

    async fn update_milestone(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        milestone_id: MilestoneId,
        patch: MilestoneUpdate,
        now: Timestamp,
    ) -> Result<ProjectMilestone, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let mid = milestone_id.to_string();

        let row = self
            .db
            .prepare(
                "SELECT id, project_id, title, due_date, done, rank, created_at, updated_at, revision
                 FROM project_milestones
                 WHERE workspace_id = ?1 AND project_id = ?2 AND id = ?3",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid), D1Type::Text(&mid)])
            .map_err(d1_err)?
            .first::<MilestoneRow>(None)
            .await
            .map_err(d1_err)?;
        let mut ms =
            row.map(ProjectMilestone::try_from)
                .transpose()?
                .ok_or(RepositoryError::NotFound {
                    entity: "milestone",
                })?;

        if ms.apply_update(patch, now)? {
            let due_str = ms.due_date.map(|d| d.to_iso_date());
            let updated = ms.updated_at.to_rfc3339();
            let rev = rev_to_d1(ms.revision)?;
            let stmts = vec![
                self.db
                    .prepare(
                        "UPDATE project_milestones
                         SET title = ?1, due_date = ?2, done = ?3, updated_at = ?4, revision = ?5
                         WHERE workspace_id = ?6 AND id = ?7",
                    )
                    .bind_refs(&[
                        D1Type::Text(ms.title.as_str()),
                        opt_text(due_str.as_deref()),
                        D1Type::Integer(i32::from(ms.done)),
                        D1Type::Text(&updated),
                        D1Type::Real(rev),
                        D1Type::Text(&ws),
                        D1Type::Text(&mid),
                    ])
                    .map_err(d1_err)?,
                self.touch_project_updated_stmt(workspace_id, project_id, now)?,
            ];
            self.db.batch(stmts).await.map_err(d1_err)?;
        }
        Ok(ms)
    }

    async fn delete_milestone(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        milestone_id: MilestoneId,
        now: Timestamp,
    ) -> Result<(), RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        let ws = workspace_id.to_string();
        let pid = project_id.to_string();
        let mid = milestone_id.to_string();

        let exists: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM project_milestones
                 WHERE workspace_id = ?1 AND project_id = ?2 AND id = ?3",
            )
            .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&pid), D1Type::Text(&mid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;
        if exists.is_none() {
            return Err(RepositoryError::NotFound {
                entity: "milestone",
            });
        }

        let stmts = vec![
            self.db
                .prepare("DELETE FROM project_milestones WHERE workspace_id = ?1 AND id = ?2")
                .bind_refs(&[D1Type::Text(&ws), D1Type::Text(&mid)])
                .map_err(d1_err)?,
            self.touch_project_updated_stmt(workspace_id, project_id, now)?,
        ];
        self.db.batch(stmts).await.map_err(d1_err)?;
        Ok(())
    }

    async fn toggle_project_note_link(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        note_id: NoteId,
        now: Timestamp,
    ) -> Result<Vec<NoteId>, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        self.ensure_note_active_in_workspace(workspace_id, note_id)
            .await?;

        let pid = project_id.to_string();
        let nid = note_id.to_string();
        let existing: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM project_note_links WHERE project_id = ?1 AND note_id = ?2",
            )
            .bind_refs(&[D1Type::Text(&pid), D1Type::Text(&nid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;

        let mut stmts = Vec::with_capacity(2);
        if existing.is_some() {
            stmts.push(
                self.db
                    .prepare(
                        "DELETE FROM project_note_links WHERE project_id = ?1 AND note_id = ?2",
                    )
                    .bind_refs(&[D1Type::Text(&pid), D1Type::Text(&nid)])
                    .map_err(d1_err)?,
            );
        } else {
            let now_str = now.to_rfc3339();
            stmts.push(
                self.db
                    .prepare(
                        "INSERT INTO project_note_links (project_id, note_id, created_at)
                         VALUES (?1, ?2, ?3)",
                    )
                    .bind_refs(&[
                        D1Type::Text(&pid),
                        D1Type::Text(&nid),
                        D1Type::Text(&now_str),
                    ])
                    .map_err(d1_err)?,
            );
        }
        stmts.push(self.touch_project_updated_stmt(workspace_id, project_id, now)?);
        self.db.batch(stmts).await.map_err(d1_err)?;
        self.list_project_note_links(project_id).await
    }

    async fn toggle_project_file_link(
        &self,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        file_id: FileId,
        now: Timestamp,
    ) -> Result<Vec<FileId>, RepositoryError> {
        let _project = self.get_editable_project(workspace_id, project_id).await?;
        self.ensure_file_in_workspace(workspace_id, file_id).await?;

        let pid = project_id.to_string();
        let fid = file_id.to_string();
        let existing: Option<f64> = self
            .db
            .prepare(
                "SELECT 1 AS ok FROM project_file_links WHERE project_id = ?1 AND file_id = ?2",
            )
            .bind_refs(&[D1Type::Text(&pid), D1Type::Text(&fid)])
            .map_err(d1_err)?
            .first::<f64>(Some("ok"))
            .await
            .map_err(d1_err)?;

        let mut stmts = Vec::with_capacity(2);
        if existing.is_some() {
            stmts.push(
                self.db
                    .prepare(
                        "DELETE FROM project_file_links WHERE project_id = ?1 AND file_id = ?2",
                    )
                    .bind_refs(&[D1Type::Text(&pid), D1Type::Text(&fid)])
                    .map_err(d1_err)?,
            );
        } else {
            let now_str = now.to_rfc3339();
            stmts.push(
                self.db
                    .prepare(
                        "INSERT INTO project_file_links (project_id, file_id, created_at)
                         VALUES (?1, ?2, ?3)",
                    )
                    .bind_refs(&[
                        D1Type::Text(&pid),
                        D1Type::Text(&fid),
                        D1Type::Text(&now_str),
                    ])
                    .map_err(d1_err)?,
            );
        }
        stmts.push(self.touch_project_updated_stmt(workspace_id, project_id, now)?);
        self.db.batch(stmts).await.map_err(d1_err)?;
        self.list_project_file_links(project_id).await
    }
}
