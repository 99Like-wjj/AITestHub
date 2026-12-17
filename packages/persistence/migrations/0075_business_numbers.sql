-- A public locator is separate from the immutable internal key. No changes to
-- signed snapshots, command responses or evidence manifests.
CREATE TABLE app.business_number_counters (
  bucket text PRIMARY KEY,
  issued bigint NOT NULL CHECK (issued>0)
);
CREATE TABLE app.business_numbers (
  id uuid PRIMARY KEY,
  category text NOT NULL,
  code text NOT NULL,
  reference text NOT NULL UNIQUE,
  project_id uuid,
  owner_id uuid,
  parent_id uuid
);

CREATE FUNCTION app.business_code(object_id uuid) RETURNS text
LANGUAGE sql STABLE STRICT AS $$
  SELECT code FROM app.business_numbers WHERE id=object_id
$$;

CREATE FUNCTION app.business_digits(n bigint, width integer) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT lpad(n::text, greatest(length(n::text),width), '0')
$$;

-- A single counter row per date/type or per permanent parent serializes concurrent
-- allocation. Counters and numbers are committed with their objects. Nothing is
-- cascaded on deletion. Date is determined by the server-side creation instant.
CREATE FUNCTION app.issue_business_number(
  object_id uuid, prefix text, issued_at timestamptz,
  project uuid, owner_user uuid, parent uuid DEFAULT NULL, seq bigint DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  parent_row app.business_numbers%ROWTYPE;
  issued_code text;
  complete_ref text;
  n bigint;
  scope text;
BEGIN
  IF prefix IS NULL OR object_id IS NULL THEN
    RAISE EXCEPTION 'Business identity missing';
  END IF;
  IF parent IS NOT NULL THEN
    SELECT * INTO STRICT parent_row FROM app.business_numbers WHERE id=parent;
    project := coalesce(project, parent_row.project_id);
    owner_user := coalesce(owner_user, parent_row.owner_id);
    IF prefix IN ('R','V','ITEM','BUG') THEN
      issued_code := CASE prefix
        WHEN 'R' THEN parent_row.code||'-R'||app.business_digits(seq,3)
        WHEN 'V' THEN parent_row.code||'-V'||seq
        WHEN 'ITEM' THEN parent_row.code||'-I'||app.business_digits(seq,2)
        WHEN 'BUG' THEN 'BUG-'||app.business_digits(seq,5) END;
      complete_ref := CASE WHEN prefix='BUG' THEN parent_row.reference||'-'||issued_code
        ELSE parent_row.reference||substr(issued_code,length(parent_row.code)+1) END;
    ELSE
      scope := parent_row.reference || '-' || prefix;
    END IF;
  ELSIF prefix IN ('UI','MOD','AC','G','R','V','ITEM','BUG') OR issued_at IS NULL THEN
    RAISE EXCEPTION 'Business number has no scope';
  ELSE
    scope := prefix||'-'||to_char(issued_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD');
  END IF;
  IF scope IS NOT NULL THEN
    INSERT INTO app.business_number_counters(bucket,issued) VALUES(scope,1)
      ON CONFLICT(bucket) DO UPDATE SET issued=app.business_number_counters.issued+1
      RETURNING issued INTO n;
    IF parent IS NULL THEN
      issued_code := scope||'-'||app.business_digits(n,4);
      complete_ref := issued_code;
    ELSE
      issued_code := prefix||CASE WHEN prefix='G' THEN '' ELSE '-' END||
        app.business_digits(n,CASE WHEN prefix IN ('G','MOD') THEN 2 ELSE 3 END);
      complete_ref := parent_row.reference||'-'||issued_code;
    END IF;
  END IF;
  INSERT INTO app.business_numbers(id,category,code,reference,project_id,owner_id,parent_id)
    VALUES(object_id,CASE WHEN prefix IN ('V','R') THEN parent_row.category ELSE prefix END,
           issued_code,complete_ref,project,owner_user,parent);
END;
$$;

-- Directory modules and material identities may be reused in later versions.
CREATE FUNCTION app.number_members(entries jsonb, prefix text, project uuid, requirement uuid, created timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE member_id uuid;
BEGIN
  FOR member_id IN SELECT (item->>'id')::uuid FROM jsonb_array_elements(entries) item WHERE item->>'id' IS NOT NULL LOOP
    IF NOT EXISTS (SELECT 1 FROM app.business_numbers WHERE id=member_id) THEN
      PERFORM app.issue_business_number(member_id, prefix, created, project, NULL,
        CASE WHEN prefix='MOD' THEN requirement END);
    END IF;
  END LOOP;
END;
$$;

-- A request may emit several audit events. They share one human locator.
-- Worker labels and provider-supplied IDs are not platform request identifiers.
-- Worker request keys sometimes equal the run or task they process. Anchor
-- a trace to its first audit event, never to the object bearing that key.
CREATE TABLE app.business_request_numbers (
  owner_id uuid NOT NULL,
  request_id uuid NOT NULL,
  first_event uuid NOT NULL UNIQUE,
  PRIMARY KEY(owner_id,request_id)
);
CREATE FUNCTION app.number_audit_request(request_key text, created timestamptz, actor uuid, event_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actor IS NULL OR request_key IS NULL OR
     request_key !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN
    RETURN;
  END IF;
  INSERT INTO app.business_request_numbers(owner_id,request_id,first_event)
    VALUES(actor,request_key::uuid,event_id) ON CONFLICT(owner_id,request_id) DO NOTHING;
  IF FOUND THEN
    PERFORM app.issue_business_number(event_id,'TRACE',created,NULL,actor);
  END IF;
END;
$$;

-- Install the triggers first to exclude concurrent writes during the backfill.
CREATE FUNCTION app.number_inserted_object() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'users' THEN
      PERFORM app.issue_business_number(NEW.id, 'USR', NEW.created_at, NULL, NULL);
    WHEN 'projects' THEN
      PERFORM app.issue_business_number(NEW.id, 'PRJ', NEW.created_at, NEW.id, NULL);
    WHEN 'requirements' THEN
      PERFORM app.issue_business_number(NEW.id, 'REQ', NEW.created_at, NEW.project_id, NULL);
    WHEN 'requirement_versions' THEN
      PERFORM app.issue_business_number(NEW.id, 'V', NEW.created_at, NEW.project_id, NULL, NEW.requirement_id, NEW.version_no);
      PERFORM app.number_members(NEW.materials, 'MAT', NEW.project_id, NEW.requirement_id, NEW.created_at);
    WHEN 'test_assets' THEN
      PERFORM app.issue_business_number(NEW.id, CASE WHEN NEW.target_type='set' THEN 'SET' WHEN NEW.target_type='scenario' THEN 'SCN' WHEN NEW.kind='UI' THEN 'UI' ELSE 'API' END, NEW.created_at, NEW.project_id, NULL, CASE WHEN NEW.kind='UI' AND NEW.target_type IN ('case','scenario') THEN (SELECT requirement_id FROM app.requirement_versions WHERE id=NEW.requirement_version_id) END);
    WHEN 'asset_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NEW.project_id, NULL, NEW.asset_id, NEW.revision_no);
    WHEN 'coverage_checkpoints' THEN
      PERFORM app.issue_business_number(NEW.id, 'AC', NEW.created_at, NEW.project_id, NULL, (SELECT requirement_id FROM app.requirement_versions WHERE id=NEW.requirement_version_id));
    WHEN 'review_opinions' THEN
      PERFORM app.issue_business_number(NEW.id, 'REVW', NEW.created_at, NEW.project_id, NULL);
    WHEN 'optimization_notes' THEN
      PERFORM app.issue_business_number(NEW.id, 'REVW', NEW.created_at, NEW.project_id, NULL);
    WHEN 'approval_snapshots' THEN
      PERFORM app.issue_business_number(NEW.id, 'APR', NEW.approved_at, NEW.project_id, NULL);
    WHEN 'asset_context_approvals' THEN
      PERFORM app.issue_business_number(NEW.id, 'APR', NEW.approved_at, NEW.project_id, NULL);
    WHEN 'test_configurations' THEN
      PERFORM app.issue_business_number(NEW.id, CASE NEW.kind WHEN 'environment' THEN 'ENV' WHEN 'purpose' THEN 'PUR' WHEN 'account' THEN 'ACC' WHEN 'authProfile' THEN 'AUTH' WHEN 'binding' THEN 'BIND' WHEN 'databaseConnection' THEN 'DB' END, NEW.created_at, NEW.project_id, NULL);
    WHEN 'test_configuration_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NEW.project_id, NULL, NEW.configuration_id, NEW.revision_no);
    WHEN 'api_catalog_nodes' THEN
      PERFORM app.issue_business_number(NEW.id, 'ENDP', NEW.created_at, NEW.project_id, NULL);
    WHEN 'api_interface_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NEW.project_id, NULL, NEW.node_id, NEW.revision_number);
    WHEN 'api_shared_scripts' THEN
      PERFORM app.issue_business_number(NEW.id, 'SCR', NEW.created_at, NEW.project_id, NULL);
    WHEN 'api_shared_script_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NEW.project_id, NULL, NEW.script_id, NEW.revision_number);
    WHEN 'api_debug_drafts' THEN
      PERFORM app.issue_business_number(NEW.id, 'DBG', NEW.created_at, NEW.project_id, NULL);
    WHEN 'test_plans' THEN
      PERFORM app.issue_business_number(NEW.id, 'PLAN', NEW.created_at, NEW.project_id, NULL);
    WHEN 'plan_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NEW.project_id, NULL, NEW.plan_id, NEW.revision_no);
    WHEN 'api_schedules' THEN
      PERFORM app.issue_business_number(NEW.id, 'SCH', NEW.created_at, NEW.project_id, NULL);
    WHEN 'schedule_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NEW.project_id, NULL, NEW.schedule_id, NEW.revision_no);
    WHEN 'api_execution_requests' THEN
      PERFORM app.issue_business_number(NEW.id, 'JOB', NEW.created_at, NEW.project_id, NULL);
    WHEN 'schedule_occurrences' THEN
      PERFORM app.issue_business_number(NEW.id, 'JOB', NEW.created_at, NEW.project_id, NULL);
    WHEN 'runs' THEN
      PERFORM app.issue_business_number(NEW.id, 'RUN', NEW.created_at, NEW.project_id, NULL);
      IF NEW.source='uiArchive' THEN
        PERFORM app.issue_business_number(NEW.run_snapshot_id,'ARC',NEW.created_at,NEW.project_id,NULL);
      END IF;
    WHEN 'audit_events' THEN
      PERFORM app.number_audit_request(NEW.request_id,NEW.created_at,NEW.actor_id,NEW.id);
    WHEN 'run_items' THEN
      PERFORM app.issue_business_number(NEW.id, 'ITEM', NULL, NEW.project_id, NULL, NEW.run_id, NEW.ordinal);
    WHEN 'api_step_attempts' THEN
      PERFORM app.issue_business_number(NEW.id, 'STEP', NEW.created_at, NEW.project_id, NULL);
    WHEN 'results' THEN
      PERFORM app.issue_business_number(NEW.id, 'RES', NEW.created_at, NEW.project_id, NULL);
    WHEN 'result_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NULL, NULL, NEW.result_id, NEW.revision_no);
    WHEN 'result_assessments' THEN
      PERFORM app.issue_business_number(NEW.id, 'REVW', NEW.created_at, NULL, NEW.actor_id);
    WHEN 'reports' THEN
      PERFORM app.issue_business_number(NEW.id, 'RPT', NEW.created_at, NEW.project_id, NULL);
    WHEN 'report_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NULL, NULL, NEW.report_id, NEW.revision_no);
    WHEN 'result_submissions' THEN
      PERFORM app.issue_business_number(NEW.id, 'SUB', NEW.received_at, NULL, NEW.actor_id);
    WHEN 'ui_delivery_batches' THEN
      PERFORM app.issue_business_number(NEW.id, 'BATCH', NEW.received_at, NEW.project_id, NEW.owner_id);
    WHEN 'ui_execution_facts' THEN
      PERFORM app.issue_business_number(NEW.id, 'SUB', NEW.received_at, NEW.project_id, NEW.owner_id);
    WHEN 'ui_result_descriptors' THEN
      PERFORM app.issue_business_number(NEW.id, 'SUB', NEW.created_at, NEW.project_id, NEW.owner_id);
    WHEN 'ui_delivery_seals' THEN
      PERFORM app.issue_business_number(NEW.id, 'SUB', NEW.created_at, NEW.project_id, NEW.owner_id);
    WHEN 'run_evidence' THEN
      PERFORM app.issue_business_number(NEW.id, 'FILE', NEW.created_at, NEW.project_id, NULL);
    WHEN 'file_resources' THEN
      PERFORM app.issue_business_number(NEW.id, 'FILE', NEW.created_at, NEW.project_id, CASE WHEN NEW.owner_scope='personal' THEN NEW.owner_user_id END);
    WHEN 'problem_candidates' THEN
      PERFORM app.issue_business_number(NEW.id, 'PROB', NEW.created_at, NEW.project_id, NULL);
    WHEN 'issues' THEN
      PERFORM app.issue_business_number(NEW.id, 'BUG', NEW.created_at, NEW.project_id, NULL, NEW.project_id, NEW.number);
    WHEN 'retest_preparations' THEN
      PERFORM app.issue_business_number(NEW.id, 'RT', NEW.created_at, NEW.project_id, NULL);
    WHEN 'retest_preparation_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NEW.project_id, NULL, NEW.preparation_id, NEW.revision_no);
    WHEN 'retest_groups' THEN
      PERFORM app.issue_business_number(NEW.id, 'G', NEW.created_at, NEW.project_id, NULL, NEW.preparation_id);
    WHEN 'issue_verifications' THEN
      PERFORM app.issue_business_number(NEW.id, 'RT', NEW.created_at, NEW.project_id, NULL);
    WHEN 'ai_conversations' THEN
      PERFORM app.issue_business_number(NEW.id, 'CHAT', NEW.created_at, NULL, NEW.owner_id);
    WHEN 'ai_messages' THEN
      PERFORM app.issue_business_number(NEW.id, 'MSG', NEW.created_at, NULL, (SELECT owner_id FROM app.ai_conversations WHERE id=NEW.conversation_id));
    WHEN 'ai_tasks' THEN
      PERFORM app.issue_business_number(NEW.id, 'TASK', NEW.created_at, NULL, NEW.owner_id);
    WHEN 'auxiliary_tasks' THEN
      PERFORM app.issue_business_number(NEW.id, 'TASK', NEW.created_at, NULL, NEW.owner_id);
    WHEN 'business_confirmations' THEN
      PERFORM app.issue_business_number(NEW.id, 'ACT', NEW.created_at, NEW.project_id, NEW.owner_id);
    WHEN 'agent_schedules' THEN
      PERFORM app.issue_business_number(NEW.id, 'SCH', NEW.created_at, NULL, NEW.owner_id);
    WHEN 'agent_schedule_occurrences' THEN
      PERFORM app.issue_business_number(NEW.id, 'JOB', NEW.created_at, NULL, NEW.owner_id);
    WHEN 'agent_workspace_entries' THEN
      PERFORM app.issue_business_number(NEW.id, 'FILE', NEW.created_at, NULL, NEW.owner_id);
    WHEN 'agent_memories' THEN
      PERFORM app.issue_business_number(NEW.id, 'MEM', NEW.updated_at, NULL, NEW.owner_id);
    WHEN 'knowledge_spaces' THEN
      PERFORM app.issue_business_number(NEW.id, 'KB', NEW.created_at, NEW.project_id, NULL);
    WHEN 'knowledge_entries' THEN
      PERFORM app.issue_business_number(NEW.id, 'KB', NEW.created_at, NEW.project_id, NULL);
    WHEN 'knowledge_revisions' THEN
      PERFORM app.issue_business_number(NEW.id, 'R', NEW.created_at, NEW.project_id, NULL, NEW.entry_id, NEW.revision_no);
    WHEN 'model_services' THEN
      PERFORM app.issue_business_number(NEW.id, 'SVC', NEW.created_at, NULL, NULL);
    WHEN 'model_entries' THEN
      PERFORM app.issue_business_number(NEW.id, 'MODEL', NEW.created_at, NULL, NULL);
    WHEN 'external_mcp_services' THEN
      PERFORM app.issue_business_number(NEW.id, 'MCP', NEW.updated_at, NULL, NULL);
    WHEN 'external_mcp_connections' THEN
      PERFORM app.issue_business_number(NEW.id, 'MCP', NEW.updated_at, NULL, NEW.user_id);
    WHEN 'external_mcp_catalogs' THEN
      PERFORM app.issue_business_number(NEW.id, 'CAT', NEW.observed_at, NULL, (SELECT user_id FROM app.external_mcp_connections WHERE id=NEW.connection_id));
    WHEN 'external_mcp_invocations' THEN
      PERFORM app.issue_business_number(NEW.id, 'CALL', NEW.created_at, NEW.project_id, NEW.actor_id);
    WHEN 'commands' THEN
      PERFORM app.issue_business_number(NEW.id, 'SUB', NEW.created_at, NEW.project_id, NEW.actor_id);
    WHEN 'notifications' THEN
      PERFORM app.issue_business_number(NEW.id, 'NOTE', NEW.created_at, NULL, NEW.recipient_id);
    WHEN 'personal_keys' THEN
      PERFORM app.issue_business_number(NEW.id, 'KEY', NEW.created_at, NULL, NEW.user_id);
    WHEN 'product_backups' THEN
      PERFORM app.issue_business_number(NEW.id, 'BACKUP', NEW.created_at, NULL, NEW.requested_by);
    WHEN 'product_restore_checks' THEN
      PERFORM app.issue_business_number(NEW.id, 'CHECK', NEW.created_at, NULL, NULL);
    WHEN 'asset_directories' THEN
      PERFORM app.number_members(NEW.content->'modules', 'MOD', NEW.project_id, (SELECT requirement_id FROM app.requirement_versions WHERE id=NEW.requirement_version_id), NULL);
  END CASE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER assign_number AFTER INSERT ON app.users FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.projects FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.requirements FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.requirement_versions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.test_assets FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.asset_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.coverage_checkpoints FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.review_opinions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.optimization_notes FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.approval_snapshots FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.asset_context_approvals FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.test_configurations FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.test_configuration_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.api_catalog_nodes FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.api_interface_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.api_shared_scripts FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.api_shared_script_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.api_debug_drafts FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.test_plans FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.plan_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.api_schedules FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.schedule_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.api_execution_requests FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.schedule_occurrences FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.audit_events FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.runs FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.run_items FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.api_step_attempts FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.results FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.result_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.result_assessments FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.reports FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.report_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.result_submissions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.ui_delivery_batches FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.ui_execution_facts FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.ui_result_descriptors FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.ui_delivery_seals FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.run_evidence FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.file_resources FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.problem_candidates FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.issues FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.retest_preparations FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.retest_preparation_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.retest_groups FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.issue_verifications FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.ai_conversations FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.ai_messages FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.ai_tasks FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.auxiliary_tasks FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.business_confirmations FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.agent_schedules FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.agent_schedule_occurrences FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.agent_workspace_entries FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.agent_memories FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.knowledge_spaces FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.knowledge_entries FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.knowledge_revisions FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.model_services FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.model_entries FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.external_mcp_services FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.external_mcp_connections FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.external_mcp_catalogs FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.external_mcp_invocations FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.commands FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.notifications FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.personal_keys FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.product_backups FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT ON app.product_restore_checks FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();
CREATE TRIGGER assign_number AFTER INSERT OR UPDATE OF content ON app.asset_directories FOR EACH ROW EXECUTE FUNCTION app.number_inserted_object();

DO $$
BEGIN
  PERFORM app.issue_business_number(s.id, 'USR', s.created_at, NULL, NULL)
    FROM app.users s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'PRJ', s.created_at, s.id, NULL)
    FROM app.projects s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'REQ', s.created_at, s.project_id, NULL)
    FROM app.requirements s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'V', s.created_at, s.project_id, NULL, s.requirement_id, s.version_no)
    FROM app.requirement_versions s ORDER BY s.created_at,s.id;
  PERFORM app.number_members(s.materials, 'MAT', s.project_id, s.requirement_id, s.created_at)
    FROM app.requirement_versions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, CASE WHEN s.target_type='set' THEN 'SET' WHEN s.target_type='scenario' THEN 'SCN' WHEN s.kind='UI' THEN 'UI' ELSE 'API' END, s.created_at, s.project_id, NULL, CASE WHEN s.kind='UI' AND s.target_type IN ('case','scenario') THEN (SELECT requirement_id FROM app.requirement_versions WHERE id=s.requirement_version_id) END)
    FROM app.test_assets s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, s.project_id, NULL, s.asset_id, s.revision_no)
    FROM app.asset_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'AC', s.created_at, s.project_id, NULL, (SELECT requirement_id FROM app.requirement_versions WHERE id=s.requirement_version_id))
    FROM app.coverage_checkpoints s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'REVW', s.created_at, s.project_id, NULL)
    FROM app.review_opinions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'REVW', s.created_at, s.project_id, NULL)
    FROM app.optimization_notes s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'APR', s.approved_at, s.project_id, NULL)
    FROM app.approval_snapshots s ORDER BY s.approved_at,s.id;
  PERFORM app.issue_business_number(s.id, 'APR', s.approved_at, s.project_id, NULL)
    FROM app.asset_context_approvals s ORDER BY s.approved_at,s.id;
  PERFORM app.issue_business_number(s.id, CASE s.kind WHEN 'environment' THEN 'ENV' WHEN 'purpose' THEN 'PUR' WHEN 'account' THEN 'ACC' WHEN 'authProfile' THEN 'AUTH' WHEN 'binding' THEN 'BIND' WHEN 'databaseConnection' THEN 'DB' END, s.created_at, s.project_id, NULL)
    FROM app.test_configurations s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, s.project_id, NULL, s.configuration_id, s.revision_no)
    FROM app.test_configuration_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'ENDP', s.created_at, s.project_id, NULL)
    FROM app.api_catalog_nodes s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, s.project_id, NULL, s.node_id, s.revision_number)
    FROM app.api_interface_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SCR', s.created_at, s.project_id, NULL)
    FROM app.api_shared_scripts s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, s.project_id, NULL, s.script_id, s.revision_number)
    FROM app.api_shared_script_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'DBG', s.created_at, s.project_id, NULL)
    FROM app.api_debug_drafts s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'PLAN', s.created_at, s.project_id, NULL)
    FROM app.test_plans s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, s.project_id, NULL, s.plan_id, s.revision_no)
    FROM app.plan_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SCH', s.created_at, s.project_id, NULL)
    FROM app.api_schedules s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, s.project_id, NULL, s.schedule_id, s.revision_no)
    FROM app.schedule_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'JOB', s.created_at, s.project_id, NULL)
    FROM app.api_execution_requests s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'JOB', s.created_at, s.project_id, NULL)
    FROM app.schedule_occurrences s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'RUN', s.created_at, s.project_id, NULL)
    FROM app.runs s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.run_snapshot_id,'ARC',s.created_at,s.project_id,NULL)
    FROM app.runs s WHERE s.source='uiArchive' ORDER BY s.created_at,s.id;
  PERFORM app.number_audit_request(s.request_id,s.created_at,s.actor_id,s.id)
    FROM app.audit_events s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'ITEM', NULL, s.project_id, NULL, s.run_id, s.ordinal)
    FROM app.run_items s ORDER BY s.run_id,s.ordinal;
  PERFORM app.issue_business_number(s.id, 'STEP', s.created_at, s.project_id, NULL)
    FROM app.api_step_attempts s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'RES', s.created_at, s.project_id, NULL)
    FROM app.results s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, NULL, NULL, s.result_id, s.revision_no)
    FROM app.result_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'REVW', s.created_at, NULL, s.actor_id)
    FROM app.result_assessments s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'RPT', s.created_at, s.project_id, NULL)
    FROM app.reports s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, NULL, NULL, s.report_id, s.revision_no)
    FROM app.report_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SUB', s.received_at, NULL, s.actor_id)
    FROM app.result_submissions s ORDER BY s.received_at,s.id;
  PERFORM app.issue_business_number(s.id, 'BATCH', s.received_at, s.project_id, s.owner_id)
    FROM app.ui_delivery_batches s ORDER BY s.received_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SUB', s.received_at, s.project_id, s.owner_id)
    FROM app.ui_execution_facts s ORDER BY s.received_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SUB', s.created_at, s.project_id, s.owner_id)
    FROM app.ui_result_descriptors s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SUB', s.created_at, s.project_id, s.owner_id)
    FROM app.ui_delivery_seals s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'FILE', s.created_at, s.project_id, NULL)
    FROM app.run_evidence s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'FILE', s.created_at, s.project_id, CASE WHEN s.owner_scope='personal' THEN s.owner_user_id END)
    FROM app.file_resources s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'PROB', s.created_at, s.project_id, NULL)
    FROM app.problem_candidates s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'BUG', s.created_at, s.project_id, NULL, s.project_id, s.number)
    FROM app.issues s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'RT', s.created_at, s.project_id, NULL)
    FROM app.retest_preparations s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, s.project_id, NULL, s.preparation_id, s.revision_no)
    FROM app.retest_preparation_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'G', s.created_at, s.project_id, NULL, s.preparation_id)
    FROM app.retest_groups s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'RT', s.created_at, s.project_id, NULL)
    FROM app.issue_verifications s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'CHAT', s.created_at, NULL, s.owner_id)
    FROM app.ai_conversations s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'MSG', s.created_at, NULL, (SELECT owner_id FROM app.ai_conversations WHERE id=s.conversation_id))
    FROM app.ai_messages s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'TASK', s.created_at, NULL, s.owner_id)
    FROM app.ai_tasks s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'TASK', s.created_at, NULL, s.owner_id)
    FROM app.auxiliary_tasks s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'ACT', s.created_at, s.project_id, s.owner_id)
    FROM app.business_confirmations s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SCH', s.created_at, NULL, s.owner_id)
    FROM app.agent_schedules s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'JOB', s.created_at, NULL, s.owner_id)
    FROM app.agent_schedule_occurrences s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'FILE', s.created_at, NULL, s.owner_id)
    FROM app.agent_workspace_entries s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'MEM', s.updated_at, NULL, s.owner_id)
    FROM app.agent_memories s ORDER BY s.updated_at,s.id;
  PERFORM app.issue_business_number(s.id, 'KB', s.created_at, s.project_id, NULL)
    FROM app.knowledge_spaces s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'KB', s.created_at, s.project_id, NULL)
    FROM app.knowledge_entries s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'R', s.created_at, s.project_id, NULL, s.entry_id, s.revision_no)
    FROM app.knowledge_revisions s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SVC', s.created_at, NULL, NULL)
    FROM app.model_services s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'MODEL', s.created_at, NULL, NULL)
    FROM app.model_entries s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'MCP', s.updated_at, NULL, NULL)
    FROM app.external_mcp_services s ORDER BY s.updated_at,s.id;
  PERFORM app.issue_business_number(s.id, 'MCP', s.updated_at, NULL, s.user_id)
    FROM app.external_mcp_connections s ORDER BY s.updated_at,s.id;
  PERFORM app.issue_business_number(s.id, 'CAT', s.observed_at, NULL, (SELECT user_id FROM app.external_mcp_connections WHERE id=s.connection_id))
    FROM app.external_mcp_catalogs s ORDER BY s.observed_at,s.id;
  PERFORM app.issue_business_number(s.id, 'CALL', s.created_at, s.project_id, s.actor_id)
    FROM app.external_mcp_invocations s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'SUB', s.created_at, s.project_id, s.actor_id)
    FROM app.commands s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'NOTE', s.created_at, NULL, s.recipient_id)
    FROM app.notifications s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'KEY', s.created_at, NULL, s.user_id)
    FROM app.personal_keys s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'BACKUP', s.created_at, NULL, s.requested_by)
    FROM app.product_backups s ORDER BY s.created_at,s.id;
  PERFORM app.issue_business_number(s.id, 'CHECK', s.created_at, NULL, NULL)
    FROM app.product_restore_checks s ORDER BY s.created_at,s.id;
  PERFORM app.number_members(s.content->'modules', 'MOD', s.project_id, (SELECT requirement_id FROM app.requirement_versions WHERE id=s.requirement_version_id), NULL)
    FROM app.asset_directories s JOIN app.requirement_versions v ON v.id=s.requirement_version_id ORDER BY v.created_at,s.requirement_version_id,s.kind;
END;
$$;

-- Preserve the actual revision on which a human added evidence. Historical
-- links without this information remain explicitly unassigned.
ALTER TABLE app.result_evidence_links ADD COLUMN added_revision_id uuid REFERENCES app.result_revisions(id);
