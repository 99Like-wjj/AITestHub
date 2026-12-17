-- Knowledge comparison links and their individual selection receipts need an
-- owner-scoped locator too. Never replace an existing number or stored receipt.
CREATE FUNCTION app.number_knowledge_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='knowledge_comparisons' THEN
    PERFORM app.issue_business_number(NEW.id,'KB',NEW.created_at,NEW.project_id,NEW.owner_id);
  ELSE
    PERFORM app.issue_business_number(NEW.id,'SUB',NEW.created_at,
      (SELECT project_id FROM app.knowledge_comparisons WHERE id=NEW.comparison_id),
      NEW.actor_id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER assign_number AFTER INSERT ON app.knowledge_comparisons
  FOR EACH ROW EXECUTE FUNCTION app.number_knowledge_change();
CREATE TRIGGER assign_number AFTER INSERT ON app.knowledge_selections
  FOR EACH ROW EXECUTE FUNCTION app.number_knowledge_change();

DO $$
BEGIN
  PERFORM app.issue_business_number(c.id,'KB',c.created_at,c.project_id,c.owner_id)
    FROM app.knowledge_comparisons c ORDER BY c.created_at,c.id;
  PERFORM app.issue_business_number(s.id,'SUB',s.created_at,c.project_id,s.actor_id)
    FROM app.knowledge_selections s JOIN app.knowledge_comparisons c ON c.id=s.comparison_id
    ORDER BY s.created_at,s.id;
END;
$$;
