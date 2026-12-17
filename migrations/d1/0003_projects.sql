-- 0003_projects.sql — Complete Projects module: extended project metadata,
-- configurable Kanban columns, tasks, subtasks, tags, milestones, and
-- project links to notes and files.

ALTER TABLE projects ADD COLUMN project_key TEXT NOT NULL DEFAULT 'PRJ';
ALTER TABLE projects ADD COLUMN summary TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'planned', 'paused', 'completed'));
ALTER TABLE projects ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('urgent', 'high', 'medium', 'low'));
ALTER TABLE projects ADD COLUMN target_date TEXT NULL;
ALTER TABLE projects ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1));
ALTER TABLE projects ADD COLUMN next_task_seq INTEGER NOT NULL DEFAULT 1 CHECK (next_task_seq >= 1);
ALTER TABLE projects ADD COLUMN deleted_at TEXT NULL;

CREATE INDEX idx_projects_workspace_active
    ON projects(workspace_id, deleted_at, archived_at, updated_at DESC);

CREATE TABLE project_tags (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (project_id, tag)
);

CREATE INDEX idx_project_tags_project
    ON project_tags(project_id, position);

CREATE TABLE project_columns (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('todo', 'in_progress', 'done')),
    rank INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
);

CREATE INDEX idx_project_columns_project
    ON project_columns(project_id, rank ASC, id ASC);

CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    column_id TEXT NOT NULL REFERENCES project_columns(id) ON DELETE CASCADE,
    identifier TEXT NOT NULL,
    title TEXT NOT NULL,
    description_md TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('urgent', 'high', 'medium', 'low')),
    due_date TEXT NULL,
    rank INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    UNIQUE (project_id, identifier)
);

CREATE INDEX idx_tasks_project_column
    ON tasks(project_id, column_id, rank ASC, id ASC);

CREATE INDEX idx_tasks_workspace_due
    ON tasks(workspace_id, due_date)
    WHERE due_date IS NOT NULL;

CREATE TABLE task_tags (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (task_id, tag)
);

CREATE INDEX idx_task_tags_task
    ON task_tags(task_id, position);

CREATE TABLE task_subtasks (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    rank INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
);

CREATE INDEX idx_task_subtasks_task
    ON task_subtasks(task_id, rank ASC, id ASC);

CREATE TABLE project_milestones (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    due_date TEXT NULL,
    done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    rank INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1)
);

CREATE INDEX idx_project_milestones_project
    ON project_milestones(project_id, rank ASC, id ASC);

CREATE TABLE project_note_links (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, note_id)
);

CREATE INDEX idx_project_note_links_note
    ON project_note_links(note_id);

CREATE TABLE project_file_links (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, file_id)
);

CREATE INDEX idx_project_file_links_file
    ON project_file_links(file_id);
