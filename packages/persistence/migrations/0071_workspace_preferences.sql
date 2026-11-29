CREATE TABLE app.user_workspace_preferences (
  user_id uuid PRIMARY KEY REFERENCES app.users(id),
  selected_project_id uuid REFERENCES app.projects(id) ON DELETE SET NULL,
  project_version integer NOT NULL DEFAULT 0 CHECK(project_version >= 0),
  send_mode text NOT NULL DEFAULT 'queue' CHECK(send_mode IN ('queue','steer')),
  send_mode_version integer NOT NULL DEFAULT 0 CHECK(send_mode_version >= 0)
);
CREATE INDEX ai_tasks_owner_latest_idx ON app.ai_tasks(owner_id, created_at DESC, id DESC);
