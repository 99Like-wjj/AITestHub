-- The retired declaration says nothing about the execution channel. Keep the
-- original run, snapshots, outcomes, evidence, keys and request digests intact.
-- Only platform-owned metadata paths are eligible, never free text or test JSON.
LOCK TABLE app.runs, app.ui_execution_facts, app.report_revisions, app.audit_events,
  app.outbox, app.commands, app.business_confirmations IN ACCESS EXCLUSIVE MODE;

UPDATE app.runs SET execution_provenance='unknown'
  WHERE execution_provenance='protocol-synthetic';
ALTER TABLE app.runs DROP CONSTRAINT runs_execution_provenance_check,
  ADD CONSTRAINT runs_execution_provenance_check
    CHECK (execution_provenance IN ('local-ai','unknown','platform-api'));

-- Only suspend the individual history guards inside the migration transaction.
ALTER TABLE app.ui_execution_facts DISABLE TRIGGER ui_execution_facts_immutable;
UPDATE app.ui_execution_facts SET provenance='unknown'
  WHERE provenance='protocol-synthetic';
UPDATE app.ui_execution_facts
  SET receipt=jsonb_set(receipt,'{fact,provenance}','"unknown"',false)
  WHERE receipt #>> '{fact,provenance}'='protocol-synthetic';
ALTER TABLE app.ui_execution_facts ENABLE TRIGGER ui_execution_facts_immutable;
ALTER TABLE app.ui_execution_facts DROP CONSTRAINT ui_execution_facts_provenance_check,
  ADD CONSTRAINT ui_execution_facts_provenance_check
    CHECK (provenance IN ('local-ai','unknown','legacy-v1'));

ALTER TABLE app.report_revisions DISABLE TRIGGER report_revisions_immutable;
UPDATE app.report_revisions
  SET facts=jsonb_set(facts,'{executionProvenance}','"unknown"',false)
  WHERE facts->>'executionProvenance'='protocol-synthetic';
ALTER TABLE app.report_revisions ENABLE TRIGGER report_revisions_immutable;

ALTER TABLE app.audit_events DISABLE TRIGGER audit_events_immutable;
UPDATE app.audit_events
  SET payload=jsonb_set(payload,'{executionProvenance}','"unknown"',false)
  WHERE action='ui-execution.claimed' AND payload->>'executionProvenance'='protocol-synthetic';
ALTER TABLE app.audit_events ENABLE TRIGGER audit_events_immutable;

ALTER TABLE app.outbox DISABLE TRIGGER outbox_immutable;
UPDATE app.outbox
  SET payload=jsonb_set(payload,'{executionProvenance}','"unknown"',false)
  WHERE event_type='ui-execution.claimed' AND payload->>'executionProvenance'='protocol-synthetic';
ALTER TABLE app.outbox ENABLE TRIGGER outbox_immutable;

UPDATE app.commands
  SET response=jsonb_set(response,'{executionProvenance}','"unknown"',false)
  WHERE operation LIKE 'ui-executions.claim.%' AND response->>'executionProvenance'='protocol-synthetic';
UPDATE app.commands
  SET response=jsonb_set(response,'{fact,provenance}','"unknown"',false)
  WHERE operation IN ('ui-executions.declare-end','ui-executions.declare-resume')
    AND response #>> '{fact,provenance}'='protocol-synthetic';

-- The same problem summary is carried by single receipts and batch previews.
-- Preserve order, the selection and its original approval digest.
CREATE FUNCTION pg_temp.normalize_problem_origin(doc jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
BEGIN
  IF doc #>> '{problem,sourceExecutionProvenance}'='protocol-synthetic' THEN
    doc := jsonb_set(doc,'{problem,sourceExecutionProvenance}','"unknown"',false);
  END IF;
  IF doc @> '{"items":[{"problem":{"sourceExecutionProvenance":"protocol-synthetic"}}]}' THEN
    doc := jsonb_set(doc,'{items}',(
      SELECT jsonb_agg(
        CASE WHEN item #>> '{problem,sourceExecutionProvenance}'='protocol-synthetic'
          THEN jsonb_set(item,'{problem,sourceExecutionProvenance}','"unknown"',false)
          ELSE item END ORDER BY ord)
      FROM jsonb_array_elements(doc->'items') WITH ORDINALITY AS entries(item,ord)
    ),false);
  END IF;
  RETURN doc;
END;
$$;

UPDATE app.commands SET response=pg_temp.normalize_problem_origin(response)
  WHERE operation LIKE 'problems.%' AND response IS DISTINCT FROM pg_temp.normalize_problem_origin(response);

-- Never let an altered proposal be approved or dispatched with its old digest.
DO $$
DECLARE
  rec record;
  next_scope jsonb;
BEGIN
  FOR rec IN
    SELECT id, state, proposal->'scope' AS scope
    FROM app.business_confirmations WHERE tool_name='ath_problems'
  LOOP
    next_scope := pg_temp.normalize_problem_origin(rec.scope);
    IF next_scope ? 'preview' THEN
      next_scope := jsonb_set(next_scope,'{preview}',
        pg_temp.normalize_problem_origin(next_scope->'preview'),false);
    END IF;
    IF next_scope IS DISTINCT FROM rec.scope THEN
      IF rec.state='executing' THEN
        RAISE EXCEPTION 'A problem confirmation is in progress. Retry after it finishes.';
      END IF;
      UPDATE app.business_confirmations
        SET proposal=jsonb_set(proposal,'{scope}',next_scope,false),
            expires_at=CASE WHEN state='waitingConfirmation'
              THEN LEAST(expires_at,clock_timestamp()) ELSE expires_at END
        WHERE id=rec.id;
    END IF;
  END LOOP;
END;
$$;
UPDATE app.business_confirmations SET response=pg_temp.normalize_problem_origin(response)
  WHERE tool_name='ath_problems' AND response IS DISTINCT FROM pg_temp.normalize_problem_origin(response);
DROP FUNCTION pg_temp.normalize_problem_origin(jsonb);
