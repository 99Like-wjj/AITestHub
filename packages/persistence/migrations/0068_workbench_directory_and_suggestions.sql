CREATE TABLE app.asset_directories (
  project_id uuid NOT NULL,
  requirement_version_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('UI','API')),
  content jsonb NOT NULL CHECK (jsonb_typeof(content)='object'),
  PRIMARY KEY (project_id, requirement_version_id, kind),
  FOREIGN KEY (project_id,requirement_version_id)
    REFERENCES app.requirement_versions(project_id,id) ON DELETE CASCADE
);

ALTER TABLE app.review_opinions
  ADD COLUMN edited_by uuid REFERENCES app.users(id),
  ADD COLUMN edited_at timestamptz;

CREATE UNIQUE INDEX review_opinions_shared_case_idx ON app.review_opinions(asset_id)
  WHERE edited_at IS NOT NULL AND removed_at IS NULL AND resolved_approval_id IS NULL;
