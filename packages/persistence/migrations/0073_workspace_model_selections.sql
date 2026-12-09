ALTER TABLE app.user_workspace_preferences
  ADD COLUMN model_selection jsonb CHECK (jsonb_typeof(model_selection)='object'),
  ADD COLUMN model_version integer NOT NULL DEFAULT 0 CHECK (model_version>=0);

CREATE TABLE app.workspace_model_efforts (
  owner_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  model_service_id uuid NOT NULL REFERENCES app.model_services(id),
  model_entry_id uuid NOT NULL REFERENCES app.model_entries(id),
  effort text CHECK (length(effort) BETWEEN 1 AND 40),
  PRIMARY KEY(owner_id,model_service_id,model_entry_id)
);

CREATE TABLE app.workspace_model_choices (
  owner_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  scope_key text NOT NULL CHECK (length(scope_key) BETWEEN 12 AND 49),
  conversation_id uuid REFERENCES app.ai_conversations(id) ON DELETE CASCADE,
  selection jsonb NOT NULL CHECK (jsonb_typeof(selection)='object'),
  PRIMARY KEY(owner_id,scope_key),
  CHECK ((conversation_id IS NULL AND scope_key LIKE 'new:%')
      OR (conversation_id IS NOT NULL AND scope_key=conversation_id::text))
);

CREATE FUNCTION app.delete_private_conversation_model_choice() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM app.workspace_model_choices WHERE owner_id=NEW.owner_id AND scope_key=NEW.id::text;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_conversations_delete_model_choice
  AFTER UPDATE OF deleted_at ON app.ai_conversations
  FOR EACH ROW WHEN (NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION app.delete_private_conversation_model_choice();
