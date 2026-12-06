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
CREATE FUNCTION app.validate_knowledge_space_tree()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  ancestor_depth integer;
  ancestor_ids uuid[];
  effective_archived boolean;
  subtree_height integer;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;

  WITH RECURSIVE ancestors AS (
    SELECT space.id,space.parent_id,space.archived_at,space.deleted_at,
      1 depth,ARRAY[space.id]::uuid[] visited
    FROM app.knowledge_spaces space
    WHERE space.id=NEW.parent_id
      AND space.project_id=NEW.project_id
    UNION ALL
    SELECT parent.id,parent.parent_id,parent.archived_at,parent.deleted_at,
      child.depth+1,child.visited||parent.id
    FROM app.knowledge_spaces parent
    JOIN ancestors child ON child.parent_id=parent.id
    WHERE parent.project_id=NEW.project_id
      AND child.depth<8
      AND NOT parent.id=ANY(child.visited)
  )
  SELECT max(depth),
    bool_or(archived_at IS NOT NULL OR deleted_at IS NOT NULL),
    array_agg(id ORDER BY depth DESC)
  INTO ancestor_depth,effective_archived,ancestor_ids
  FROM ancestors;

  IF ancestor_depth IS NULL OR effective_archived THEN
    RAISE EXCEPTION 'knowledge space parent is missing, archived or deleted'
      USING ERRCODE='23514';
  END IF;
  IF NEW.id=ANY(ancestor_ids) THEN
    RAISE EXCEPTION 'knowledge space parent cycle'
      USING ERRCODE='23514';
  END IF;

  WITH RECURSIVE descendants AS (
    SELECT NEW.id id,0 depth,ARRAY[NEW.id]::uuid[] visited
    UNION ALL
    SELECT child.id,parent.depth+1,parent.visited||child.id
    FROM app.knowledge_spaces child
    JOIN descendants parent ON child.parent_id=parent.id
    WHERE child.project_id=NEW.project_id
      AND NOT child.id=ANY(parent.visited)
  )
  SELECT coalesce(max(depth),0)+1 INTO subtree_height FROM descendants;

  IF ancestor_depth+subtree_height>8 THEN
    RAISE EXCEPTION 'knowledge space tree exceeds 8 levels'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER knowledge_spaces_validate_tree
  BEFORE INSERT OR UPDATE OF parent_id ON app.knowledge_spaces
  FOR EACH ROW EXECUTE FUNCTION app.validate_knowledge_space_tree();
CREATE INDEX knowledge_spaces_parent_idx
  ON app.knowledge_spaces(project_id,parent_id,position,id)
  WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX knowledge_spaces_active_name_uidx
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
