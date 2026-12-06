ALTER TABLE app.projects
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES app.users(id);
ALTER TABLE app.projects
  ADD CONSTRAINT projects_deleted_inactive
  CHECK (deleted_at IS NULL OR active = false);
CREATE INDEX projects_visible_idx
  ON app.projects(created_at,id)
  WHERE active AND deleted_at IS NULL;

ALTER TABLE app.knowledge_spaces
  ADD COLUMN parent_id uuid,
  ADD COLUMN position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN archived_by uuid REFERENCES app.users(id),
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES app.users(id);
ALTER TABLE app.knowledge_spaces
  ADD CONSTRAINT knowledge_spaces_parent_fk
  FOREIGN KEY(project_id,parent_id)
  REFERENCES app.knowledge_spaces(project_id,id);
ALTER TABLE app.knowledge_spaces
  ADD CONSTRAINT knowledge_spaces_parent_not_self
  CHECK (parent_id IS NULL OR parent_id <> id);
ALTER TABLE app.knowledge_spaces
  ADD CONSTRAINT knowledge_spaces_lifecycle_exclusive
  CHECK (archived_at IS NULL OR deleted_at IS NULL);
CREATE INDEX knowledge_spaces_parent_idx
  ON app.knowledge_spaces(project_id,parent_id,position,id)
  WHERE deleted_at IS NULL;
CREATE INDEX knowledge_spaces_name_lookup_idx
  ON app.knowledge_spaces(project_id,COALESCE(parent_id,'00000000-0000-0000-0000-000000000000'::uuid),lower(btrim(name)))
  WHERE deleted_at IS NULL AND archived_at IS NULL;

ALTER TABLE app.knowledge_entries
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN archived_by uuid REFERENCES app.users(id);
ALTER TABLE app.knowledge_entries
  ADD CONSTRAINT knowledge_entries_lifecycle_exclusive
  CHECK (NOT (deleted AND archived_at IS NOT NULL));
CREATE INDEX knowledge_entries_tree_idx
  ON app.knowledge_entries(project_id,space_id,archived_at,id);

ALTER TABLE app.test_plans
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN archived_by uuid REFERENCES app.users(id),
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES app.users(id);
ALTER TABLE app.test_plans
  ADD CONSTRAINT test_plans_lifecycle_exclusive
  CHECK (archived_at IS NULL OR deleted_at IS NULL);
CREATE INDEX test_plans_visible_idx
  ON app.test_plans(project_id,kind,created_at DESC,id)
  WHERE deleted_at IS NULL;

ALTER TABLE app.api_shared_scripts
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN archived_by uuid REFERENCES app.users(id),
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES app.users(id);
ALTER TABLE app.api_shared_scripts
  ADD CONSTRAINT api_shared_scripts_lifecycle_exclusive
  CHECK (archived_at IS NULL OR deleted_at IS NULL);
CREATE INDEX api_shared_scripts_visible_idx
  ON app.api_shared_scripts(project_id,created_at,id)
  WHERE deleted_at IS NULL;
