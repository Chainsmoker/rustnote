use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::error::{DomainError, FieldError};
use crate::ids::{BoardColumnId, FileId, NoteId, ProjectId, SubtaskId, TaskId, WorkspaceId};
use crate::note::deserialize_double_option;
use crate::project::{Priority, Project, ProjectMilestone, ProjectStatus, TagName, normalize_tags};
use crate::revision::Revision;
use crate::text::{EntityName, MarkdownText, TextError};
use crate::timestamp::{DateOnly, Timestamp};

/// Default spacing between consecutive board columns or tasks.
pub const BOARD_RANK_STEP: i64 = 1000;

/// Semantic category for a Kanban board column.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusCategory {
    #[default]
    Todo,
    InProgress,
    Done,
}

impl StatusCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::InProgress => "in_progress",
            Self::Done => "done",
        }
    }
}

impl FromStr for StatusCategory {
    type Err = TextError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "todo" => Ok(Self::Todo),
            "in_progress" => Ok(Self::InProgress),
            "done" => Ok(Self::Done),
            _ => Err(TextError::ControlCharacters),
        }
    }
}

/// Unvalidated input for creating a board column inside a project.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BoardColumnDraft {
    pub name: String,
    #[serde(default)]
    pub category: StatusCategory,
}

/// Partial update for renaming or reclassifying a board column.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BoardColumnUpdate {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub category: Option<StatusCategory>,
}

/// Configurable column on a project's Kanban board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoardColumn {
    pub id: BoardColumnId,
    pub project_id: ProjectId,
    pub name: EntityName,
    pub category: StatusCategory,
    pub rank: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl BoardColumn {
    /// Builds the three standard columns created automatically for every new project.
    pub fn default_columns(
        ids: [BoardColumnId; 3],
        project_id: ProjectId,
        now: Timestamp,
    ) -> Vec<Self> {
        let specs = [
            (ids[0], "To do", StatusCategory::Todo, BOARD_RANK_STEP),
            (
                ids[1],
                "In progress",
                StatusCategory::InProgress,
                BOARD_RANK_STEP * 2,
            ),
            (ids[2], "Done", StatusCategory::Done, BOARD_RANK_STEP * 3),
        ];
        specs
            .into_iter()
            .map(|(id, name, category, rank)| Self {
                id,
                project_id,
                name: EntityName::new(name).unwrap_or_else(|_| unreachable!()),
                category,
                rank,
                created_at: now,
                updated_at: now,
                revision: Revision::INITIAL,
            })
            .collect()
    }

    pub fn create(
        id: BoardColumnId,
        project_id: ProjectId,
        draft: BoardColumnDraft,
        rank: i64,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let name = EntityName::new(&draft.name).map_err(|e| DomainError::field("name", e))?;
        Ok(Self {
            id,
            project_id,
            name,
            category: draft.category,
            rank,
            created_at: now,
            updated_at: now,
            revision: Revision::INITIAL,
        })
    }

    pub fn apply_update(
        &mut self,
        patch: BoardColumnUpdate,
        now: Timestamp,
    ) -> Result<bool, DomainError> {
        let next_name = match patch.name {
            Some(ref raw) => Some(EntityName::new(raw).map_err(|e| DomainError::field("name", e))?),
            None => None,
        };
        let name_changed = next_name.as_ref().is_some_and(|v| *v != self.name);
        let category_changed = patch.category.is_some_and(|v| v != self.category);
        if !(name_changed || category_changed) {
            return Ok(false);
        }
        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.updated_at = self.updated_at.max(now);
        if let Some(name) = next_name {
            self.name = name;
        }
        if let Some(category) = patch.category {
            self.category = category;
        }
        Ok(true)
    }
}

/// Unvalidated input for adding a subtask to a task.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SubtaskDraft {
    pub title: String,
    #[serde(default)]
    pub done: bool,
}

/// Partial update for an existing subtask.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SubtaskUpdate {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub done: Option<bool>,
}

/// Checklist subtask item belonging to a [`Task`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskSubtask {
    pub id: SubtaskId,
    pub task_id: TaskId,
    pub title: EntityName,
    pub done: bool,
    pub rank: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl TaskSubtask {
    pub fn create(
        id: SubtaskId,
        task_id: TaskId,
        draft: SubtaskDraft,
        rank: i64,
        now: Timestamp,
    ) -> Result<Self, DomainError> {
        let title = EntityName::new(&draft.title).map_err(|e| DomainError::field("title", e))?;
        Ok(Self {
            id,
            task_id,
            title,
            done: draft.done,
            rank,
            created_at: now,
            updated_at: now,
            revision: Revision::INITIAL,
        })
    }

    pub fn apply_update(
        &mut self,
        patch: SubtaskUpdate,
        now: Timestamp,
    ) -> Result<bool, DomainError> {
        let next_title = match patch.title {
            Some(ref raw) => {
                Some(EntityName::new(raw).map_err(|e| DomainError::field("title", e))?)
            }
            None => None,
        };
        let title_changed = next_title.as_ref().is_some_and(|v| *v != self.title);
        let done_changed = patch.done.is_some_and(|v| v != self.done);
        if !(title_changed || done_changed) {
            return Ok(false);
        }
        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.updated_at = self.updated_at.max(now);
        if let Some(title) = next_title {
            self.title = title;
        }
        if let Some(done) = patch.done {
            self.done = done;
        }
        Ok(true)
    }
}

/// Unvalidated input for creating a task inside a project.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TaskDraft {
    pub title: String,
    #[serde(default)]
    pub description_md: String,
    #[serde(default)]
    pub column_id: Option<BoardColumnId>,
    #[serde(default)]
    pub priority: Priority,
    #[serde(default)]
    pub due_date: Option<DateOnly>,
    #[serde(default)]
    pub tags: Vec<String>,
}

/// Validated fields extracted from [`TaskDraft`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedTaskDraft {
    pub title: EntityName,
    pub description_md: MarkdownText,
    pub column_id: Option<BoardColumnId>,
    pub priority: Priority,
    pub due_date: Option<DateOnly>,
    pub tags: Vec<TagName>,
}

impl TaskDraft {
    pub fn validate(self) -> Result<ValidatedTaskDraft, DomainError> {
        let mut errors = Vec::new();
        let title = match EntityName::new(&self.title) {
            Ok(v) => Some(v),
            Err(error) => {
                errors.push(FieldError {
                    field: "title",
                    error,
                });
                None
            }
        };
        let description_md = match MarkdownText::new(self.description_md) {
            Ok(v) => Some(v),
            Err(error) => {
                errors.push(FieldError {
                    field: "description_md",
                    error,
                });
                None
            }
        };
        let tags = match normalize_tags(self.tags, "tags") {
            Ok(v) => Some(v),
            Err(DomainError::Validation { errors: tag_errors }) => {
                errors.extend(tag_errors);
                None
            }
            Err(_) => None,
        };
        if !errors.is_empty() {
            return Err(DomainError::Validation { errors });
        }
        match (title, description_md, tags) {
            (Some(title), Some(description_md), Some(tags)) => Ok(ValidatedTaskDraft {
                title,
                description_md,
                column_id: self.column_id,
                priority: self.priority,
                due_date: self.due_date,
                tags,
            }),
            _ => Err(DomainError::Validation { errors }),
        }
    }
}

/// Partial update for an existing task.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TaskUpdate {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description_md: Option<String>,
    #[serde(default)]
    pub column_id: Option<BoardColumnId>,
    #[serde(default)]
    pub priority: Option<Priority>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub due_date: Option<Option<DateOnly>>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

/// Trackable work item inside a project board/list/timeline.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Task {
    pub id: TaskId,
    pub workspace_id: WorkspaceId,
    pub project_id: ProjectId,
    pub column_id: BoardColumnId,
    pub identifier: String,
    pub title: EntityName,
    pub description_md: MarkdownText,
    pub priority: Priority,
    pub due_date: Option<DateOnly>,
    pub rank: i64,
    pub tags: Vec<TagName>,
    #[serde(default)]
    pub subtasks: Vec<TaskSubtask>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub revision: Revision,
}

impl Task {
    #[allow(clippy::too_many_arguments)]
    pub fn create(
        id: TaskId,
        workspace_id: WorkspaceId,
        project_id: ProjectId,
        column_id: BoardColumnId,
        identifier: String,
        validated: ValidatedTaskDraft,
        rank: i64,
        now: Timestamp,
    ) -> Self {
        Self {
            id,
            workspace_id,
            project_id,
            column_id,
            identifier,
            title: validated.title,
            description_md: validated.description_md,
            priority: validated.priority,
            due_date: validated.due_date,
            rank,
            tags: validated.tags,
            subtasks: Vec::new(),
            created_at: now,
            updated_at: now,
            revision: Revision::INITIAL,
        }
    }

    pub fn apply_update(&mut self, patch: TaskUpdate, now: Timestamp) -> Result<bool, DomainError> {
        let mut errors = Vec::new();
        let next_title = match patch.title {
            Some(ref raw) => match EntityName::new(raw) {
                Ok(v) => Some(v),
                Err(error) => {
                    errors.push(FieldError {
                        field: "title",
                        error,
                    });
                    None
                }
            },
            None => None,
        };
        let next_desc = match patch.description_md {
            Some(raw) => match MarkdownText::new(raw) {
                Ok(v) => Some(v),
                Err(error) => {
                    errors.push(FieldError {
                        field: "description_md",
                        error,
                    });
                    None
                }
            },
            None => None,
        };
        let next_tags = match patch.tags {
            Some(raw) => match normalize_tags(raw, "tags") {
                Ok(v) => Some(v),
                Err(DomainError::Validation { errors: tag_errors }) => {
                    errors.extend(tag_errors);
                    None
                }
                Err(_) => None,
            },
            None => None,
        };
        if !errors.is_empty() {
            return Err(DomainError::Validation { errors });
        }

        let title_changed = next_title.as_ref().is_some_and(|v| *v != self.title);
        let desc_changed = next_desc
            .as_ref()
            .is_some_and(|v| *v != self.description_md);
        let col_changed = patch.column_id.is_some_and(|v| v != self.column_id);
        let priority_changed = patch.priority.is_some_and(|v| v != self.priority);
        let due_changed = patch.due_date.is_some_and(|v| v != self.due_date);
        let tags_changed = next_tags.as_ref().is_some_and(|v| *v != self.tags);

        if !(title_changed
            || desc_changed
            || col_changed
            || priority_changed
            || due_changed
            || tags_changed)
        {
            return Ok(false);
        }

        self.revision = self.revision.next().ok_or(DomainError::RevisionOverflow)?;
        self.updated_at = self.updated_at.max(now);
        if let Some(title) = next_title {
            self.title = title;
        }
        if let Some(desc) = next_desc {
            self.description_md = desc;
        }
        if let Some(col) = patch.column_id {
            self.column_id = col;
        }
        if let Some(priority) = patch.priority {
            self.priority = priority;
        }
        if let Some(due_date) = patch.due_date {
            self.due_date = due_date;
        }
        if let Some(tags) = next_tags {
            self.tags = tags;
        }
        Ok(true)
    }
}

/// Result of computing a task's new rank inside a target column.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RankPlacement {
    /// Only the moving task's rank needs to be updated.
    Direct(i64),
    /// Midpoint gap was exhausted; the entire target column must be rebalanced
    /// with these `(task_id, rank)` pairs in order.
    Rebalanced(Vec<(TaskId, i64)>),
}

/// Error returned when `before_task_id` does not exist in the target column.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RankTargetNotFound;

/// Computes the new rank for `moving_task_id` when placed in `ordered_column_tasks`
/// immediately before `before_task_id` (or at the end when `None`).
pub fn compute_task_rank_placement(
    ordered_column_tasks: &[(TaskId, i64)],
    moving_task_id: TaskId,
    before_task_id: Option<TaskId>,
) -> Result<RankPlacement, RankTargetNotFound> {
    if let Some(target_id) = before_task_id
        && target_id != moving_task_id
        && !ordered_column_tasks.iter().any(|(id, _)| *id == target_id)
    {
        return Err(RankTargetNotFound);
    }

    let others: Vec<(TaskId, i64)> = ordered_column_tasks
        .iter()
        .copied()
        .filter(|(id, _)| *id != moving_task_id)
        .collect();

    let insert_idx = match before_task_id {
        None => others.len(),
        Some(target_id) if target_id == moving_task_id => ordered_column_tasks
            .iter()
            .position(|(id, _)| *id == moving_task_id)
            .unwrap_or(others.len())
            .min(others.len()),
        Some(target_id) => others
            .iter()
            .position(|(id, _)| *id == target_id)
            .ok_or(RankTargetNotFound)?,
    };

    let prev_rank = insert_idx
        .checked_sub(1)
        .and_then(|i| others.get(i))
        .map(|(_, r)| *r);
    let next_rank = others.get(insert_idx).map(|(_, r)| *r);

    match (prev_rank, next_rank) {
        (None, None) => Ok(RankPlacement::Direct(BOARD_RANK_STEP)),
        (Some(prev), None) => match prev.checked_add(BOARD_RANK_STEP) {
            Some(rank) => Ok(RankPlacement::Direct(rank)),
            None => Ok(RankPlacement::Rebalanced(rebalance_with_insert(
                &others,
                moving_task_id,
                insert_idx,
            ))),
        },
        (None, Some(next)) => match next.checked_sub(BOARD_RANK_STEP) {
            Some(rank) => Ok(RankPlacement::Direct(rank)),
            None => Ok(RankPlacement::Rebalanced(rebalance_with_insert(
                &others,
                moving_task_id,
                insert_idx,
            ))),
        },
        (Some(prev), Some(next)) => {
            let gap = i128::from(next) - i128::from(prev);
            if gap > 1 {
                let mid = i128::from(prev) + gap / 2;
                Ok(RankPlacement::Direct(mid as i64))
            } else {
                Ok(RankPlacement::Rebalanced(rebalance_with_insert(
                    &others,
                    moving_task_id,
                    insert_idx,
                )))
            }
        }
    }
}

fn rebalance_with_insert(
    others: &[(TaskId, i64)],
    moving_task_id: TaskId,
    insert_idx: usize,
) -> Vec<(TaskId, i64)> {
    let mut ids: Vec<TaskId> = others.iter().map(|(id, _)| *id).collect();
    ids.insert(insert_idx, moving_task_id);
    ids.into_iter()
        .enumerate()
        .map(|(idx, id)| (id, ((idx as i64) + 1) * BOARD_RANK_STEP))
        .collect()
}

/// Complete hydrated view of a project with its columns, tasks, milestones and links.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectDetails {
    pub project: Project,
    pub columns: Vec<BoardColumn>,
    pub tasks: Vec<Task>,
    pub milestones: Vec<ProjectMilestone>,
    pub linked_note_ids: Vec<NoteId>,
    pub linked_file_ids: Vec<FileId>,
}

/// Point-in-time snapshot of all projects (active/archived + trashed) in a workspace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectsSnapshot {
    pub projects: Vec<ProjectDetails>,
    pub trashed_projects: Vec<Project>,
}

/// Optional filter parameters for listing projects.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProjectListFilter {
    pub status: Option<ProjectStatus>,
    pub include_archived: bool,
    pub query: Option<String>,
}

/// Summary returned when deleting a board column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeleteColumnOutcome {
    pub deleted_column_id: BoardColumnId,
    pub moved_to_column_id: Option<BoardColumnId>,
    pub moved_task_ids: Vec<TaskId>,
}

/// Summary returned after moving a task within or across board columns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MoveTaskOutcome {
    pub task: Task,
    /// Present when midpoint precision in the target column required rebalancing
    /// every task rank in that column.
    pub rebalanced_tasks: Option<Vec<Task>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task_id(n: u8) -> TaskId {
        format!("0193b6a2-0000-7000-8000-0000000001{n:02}")
            .parse()
            .unwrap()
    }

    fn ts(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    #[test]
    fn default_columns_have_three_semantic_categories() {
        let pid: ProjectId = "0193b6a2-0000-7000-8000-0000000000a1".parse().unwrap();
        let cols = BoardColumn::default_columns(
            [
                "0193b6a2-0000-7000-8000-000000000201".parse().unwrap(),
                "0193b6a2-0000-7000-8000-000000000202".parse().unwrap(),
                "0193b6a2-0000-7000-8000-000000000203".parse().unwrap(),
            ],
            pid,
            ts("2026-01-01T00:00:00Z"),
        );
        assert_eq!(cols.len(), 3);
        assert_eq!(cols[0].category, StatusCategory::Todo);
        assert_eq!(cols[1].category, StatusCategory::InProgress);
        assert_eq!(cols[2].category, StatusCategory::Done);
        assert_eq!(cols[0].rank, 1000);
        assert_eq!(cols[1].rank, 2000);
        assert_eq!(cols[2].rank, 3000);
    }

    #[test]
    fn task_rank_placement_handles_head_middle_tail_and_rebalance() {
        let t1 = task_id(1);
        let t2 = task_id(2);
        let t3 = task_id(3);

        // Empty column -> 1000
        assert_eq!(
            compute_task_rank_placement(&[], t1, None),
            Ok(RankPlacement::Direct(1000))
        );

        // Append at end -> 2000 + 1000
        assert_eq!(
            compute_task_rank_placement(&[(t1, 1000), (t2, 2000)], t3, None),
            Ok(RankPlacement::Direct(3000))
        );

        // Insert at head -> 1000 - 1000 = 0
        assert_eq!(
            compute_task_rank_placement(&[(t1, 1000), (t2, 2000)], t3, Some(t1)),
            Ok(RankPlacement::Direct(0))
        );

        // Insert between 1000 and 2000 -> 1500
        assert_eq!(
            compute_task_rank_placement(&[(t1, 1000), (t2, 2000)], t3, Some(t2)),
            Ok(RankPlacement::Direct(1500))
        );

        // Exhausted gap (10 and 11) -> rebalance all three to 1000, 2000, 3000
        assert_eq!(
            compute_task_rank_placement(&[(t1, 10), (t2, 11)], t3, Some(t2)),
            Ok(RankPlacement::Rebalanced(vec![
                (t1, 1000),
                (t3, 2000),
                (t2, 3000)
            ]))
        );

        // Unknown target -> error
        assert_eq!(
            compute_task_rank_placement(&[(t1, 1000)], t2, Some(t3)),
            Err(RankTargetNotFound)
        );
    }

    #[test]
    fn task_update_is_atomic_and_skips_noops() {
        let ws: WorkspaceId = "0193b6a2-0000-7000-8000-000000000001".parse().unwrap();
        let pid: ProjectId = "0193b6a2-0000-7000-8000-0000000000a1".parse().unwrap();
        let cid: BoardColumnId = "0193b6a2-0000-7000-8000-000000000201".parse().unwrap();
        let t1 = task_id(1);
        let t_now = ts("2026-01-01T00:00:00Z");

        let validated = TaskDraft {
            title: "Build API".into(),
            description_md: "Initial".into(),
            column_id: Some(cid),
            priority: Priority::High,
            due_date: Some("2026-02-01".parse().unwrap()),
            tags: vec!["Backend".into()],
        }
        .validate()
        .unwrap();

        let mut task = Task::create(t1, ws, pid, cid, "WRK-1".into(), validated, 1000, t_now);
        let before = task.clone();

        // No-op returns Ok(false)
        assert_eq!(
            task.apply_update(
                TaskUpdate {
                    title: Some("  Build API ".into()),
                    priority: Some(Priority::High),
                    ..TaskUpdate::default()
                },
                ts("2026-01-02T00:00:00Z")
            ),
            Ok(false)
        );
        assert_eq!(task, before);

        // Invalid title aborts whole patch
        assert!(
            task.apply_update(
                TaskUpdate {
                    title: Some("".into()),
                    priority: Some(Priority::Low),
                    ..TaskUpdate::default()
                },
                ts("2026-01-02T00:00:00Z")
            )
            .is_err()
        );
        assert_eq!(task, before);

        // Clear due_date explicitly with Some(None)
        assert_eq!(
            task.apply_update(
                TaskUpdate {
                    due_date: Some(None),
                    tags: Some(vec!["rust".into(), "api".into()]),
                    ..TaskUpdate::default()
                },
                ts("2026-01-02T00:00:00Z")
            ),
            Ok(true)
        );
        assert_eq!(task.due_date, None);
        assert_eq!(task.revision.get(), 2);
    }
}
