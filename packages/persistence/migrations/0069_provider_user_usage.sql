-- Keep usage membership separate from operational dispatch, retries and probes.
CREATE TABLE app.platform_user_model_usage (
  call_id uuid PRIMARY KEY REFERENCES app.model_call_ledger(id) ON DELETE CASCADE
);
CREATE TABLE app.live_model_connection_probes (
  call_id uuid PRIMARY KEY REFERENCES app.model_call_ledger(id) ON DELETE CASCADE
);

INSERT INTO app.platform_user_model_usage(call_id)
SELECT l.id FROM app.model_call_ledger l
WHERE l.execution_origin='liveProvider' AND l.initiator_user_id IS NOT NULL
  AND (
    EXISTS(SELECT 1 FROM app.ai_tasks t WHERE t.id=l.task_id AND t.owner_id=l.initiator_user_id)
    OR EXISTS(SELECT 1 FROM app.auxiliary_tasks a WHERE a.id=l.auxiliary_task_id AND a.owner_id=l.initiator_user_id)
    OR EXISTS(SELECT 1 FROM app.recovery_dispatch_fences f WHERE f.id=l.id
      AND f.namespace IN ('model','auxiliary') AND f.actor_id=l.initiator_user_id)
  );

INSERT INTO app.live_model_connection_probes(call_id)
SELECT l.id FROM app.model_call_ledger l
WHERE l.execution_origin='liveProvider' AND l.source='background'
  AND l.logical_call_id=l.id AND l.task_id IS NULL AND l.auxiliary_task_id IS NULL;

-- Standalone excluded usage can be discarded. Retain operational records that
-- underpin a task, retry, recovery fence or connection diagnostic receipt.
DELETE FROM app.model_call_ledger l
WHERE l.execution_origin IN ('fixture','legacyUnknown')
  AND l.task_id IS NULL AND l.auxiliary_task_id IS NULL
  AND NOT (l.source='background' AND l.logical_call_id IS NOT DISTINCT FROM l.id)
  AND NOT EXISTS(SELECT 1 FROM app.auxiliary_tasks a WHERE a.call_id=l.id)
  AND NOT EXISTS(SELECT 1 FROM app.ai_model_attempts a WHERE a.id=l.id)
  AND NOT EXISTS(SELECT 1 FROM app.recovery_dispatch_fences f WHERE f.id=l.id);

UPDATE app.model_call_ledger
SET input_tokens=NULL,output_tokens=NULL,total_tokens=NULL,
    cached_input_tokens=NULL,reasoning_output_tokens=NULL
WHERE execution_origin IN ('fixture','legacyUnknown');

ALTER TABLE app.model_call_ledger DROP COLUMN execution_origin;

CREATE VIEW app.platform_user_model_calls AS
SELECT l.* FROM app.model_call_ledger l
JOIN app.platform_user_model_usage u ON u.call_id=l.id;
