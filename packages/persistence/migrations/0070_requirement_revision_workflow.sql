-- The first asset's material version is the stable structural anchor. Publishing
-- another version on the same requirement leaves the original assets in place.
CREATE OR REPLACE FUNCTION app.guard_requirement_material_lock() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.material_lock_version_id IS NOT NULL AND (
    NEW.material_lock_version_id IS DISTINCT FROM OLD.material_lock_version_id
    OR NEW.material_locked_at IS DISTINCT FROM OLD.material_locked_at
    OR NEW.material_locked_by IS DISTINCT FROM OLD.material_locked_by
    OR NEW.business_number IS DISTINCT FROM OLD.business_number
  ) THEN
    RAISE EXCEPTION 'requirement asset anchor and number are immutable';
  END IF;
  IF NEW.predecessor_requirement_id IS DISTINCT FROM OLD.predecessor_requirement_id
    OR NEW.predecessor_version_id IS DISTINCT FROM OLD.predecessor_version_id THEN
    RAISE EXCEPTION 'requirement predecessor is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE INDEX audit_report_retest_scope_idx ON app.audit_events(project_id,object_id,seq DESC)
  WHERE action IN ('result.human-retest','problem.review-retest','reviews.reopened');

ALTER TABLE app.issues
  ADD COLUMN module_id uuid,
  ADD COLUMN module_title text,
  ADD CONSTRAINT issues_module_pair CHECK ((module_id IS NULL) = (module_title IS NULL));

ALTER TABLE app.problem_candidates
  ADD COLUMN module_id uuid,
  ADD COLUMN module_title text,
  ADD CONSTRAINT problem_candidates_module_pair CHECK ((module_id IS NULL) = (module_title IS NULL));

CREATE INDEX issues_module_idx ON app.issues(project_id,requirement_id,module_id) WHERE module_id IS NOT NULL;
CREATE INDEX problem_candidates_module_idx ON app.problem_candidates(project_id,requirement_id,module_id) WHERE module_id IS NOT NULL;
