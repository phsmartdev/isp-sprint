-- Marketing no mesmo motor dos quadros de departamento (30/12/2026).
-- Cada cartão do Marketing (mkt_cards) passa a ter a sua tarefa (activities, board_key = 'marketing'): o quadro do
-- Marketing ganha planejamento, capacidade, 70/20/10, fura-fila, indicadores e pacto como os outros. O cartão continua
-- existindo como extensão do Marketing (orçamento, brindes, verticais, quem pediu, estúdio, SEO), sincronizado nos dois
-- sentidos por gatilhos. Nada é apagado; o histórico das Sprints quinzenais (mkt_sprints) fica como está.
-- Reverter: DROP TRIGGER mkt_cards_sync_ins ON mkt_cards; DROP TRIGGER mkt_cards_sync_upd ON mkt_cards;
--   DROP TRIGGER activities_mkt_sync_ins ON activities; DROP TRIGGER activities_mkt_sync_upd ON activities;
--   DROP FUNCTION mkt_card_to_activity(); DROP FUNCTION mkt_card_after_upd(); DROP FUNCTION activity_to_mkt_ins(); DROP FUNCTION activity_to_mkt_upd();
--   ALTER TABLE mkt_cards DROP COLUMN activity_id;  (as tarefas criadas ficam, com board_key = 'marketing')
ALTER TABLE "mkt_cards" ADD COLUMN IF NOT EXISTS "activity_id" uuid REFERENCES "activities"("id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mkt_cards_activity_uq" ON "mkt_cards" ("activity_id") WHERE "activity_id" IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mkt_status_of(col text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE col WHEN 'concluido' THEN 'concluida' WHEN 'revisao' THEN 'em_aprovacao' WHEN 'em_execucao' THEN 'em_andamento' ELSE 'a_fazer' END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mkt_category_of(alloc text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE alloc WHEN 'comercial' THEN 'comercial' WHEN 'interdepartamental' THEN 'interno' WHEN 'testes' THEN 'hipotese' ELSE NULL END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mkt_alloc_of(cat text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE cat WHEN 'comercial' THEN 'comercial' WHEN 'interno' THEN 'interdepartamental' WHEN 'hipotese' THEN 'testes' ELSE NULL END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mkt_due_at(tenant uuid, d date) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN d IS NULL THEN NULL ELSE ((d + time '18:00') AT TIME ZONE (SELECT timezone FROM tenants WHERE id = tenant)) END $$;
--> statement-breakpoint
-- cartão novo pelo quadro antigo: cria a tarefa e guarda o vínculo
CREATE OR REPLACE FUNCTION mkt_card_to_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE aid uuid;
BEGIN
  IF NEW.activity_id IS NOT NULL THEN RETURN NEW; END IF;
  INSERT INTO activities (tenant_id, type, title, notes, due_at, priority, owner_id, status, checklist, participants, board_key, capacity_category, completed_at, created_by, created_at)
  VALUES (NEW.tenant_id, 'tarefa', NEW.title, NEW.briefing, mkt_due_at(NEW.tenant_id, NEW.due_on), NEW.priority, NEW.owner_id, mkt_status_of(NEW."column"), NEW.checklist, NEW.observer_ids, 'marketing',
    mkt_category_of(NEW.allocation), CASE WHEN NEW."column" = 'concluido' THEN coalesce(NEW.completed_at, now()) END, NEW.created_by, coalesce(NEW.created_at, now()))
  RETURNING id INTO aid;
  NEW.activity_id := aid;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- mudança no cartão (quadro antigo, estúdio, cartão do Marketing) chega à tarefa
CREATE OR REPLACE FUNCTION mkt_card_after_upd() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 OR NEW.activity_id IS NULL THEN RETURN NULL; END IF;
  UPDATE activities a SET title = NEW.title, notes = NEW.briefing, due_at = mkt_due_at(NEW.tenant_id, NEW.due_on), priority = NEW.priority, owner_id = NEW.owner_id,
    participants = NEW.observer_ids, checklist = NEW.checklist, capacity_category = coalesce(mkt_category_of(NEW.allocation), a.capacity_category),
    status = CASE WHEN NEW."column" = OLD."column" THEN a.status WHEN NEW."column" = 'em_execucao' AND a.status = 'aguardando' THEN a.status ELSE mkt_status_of(NEW."column") END,
    completed_at = CASE WHEN NEW."column" = 'concluido' THEN coalesce(a.completed_at, NEW.completed_at, now()) ELSE NULL END,
    deleted_at = CASE WHEN NEW.archived_at IS NOT NULL THEN coalesce(a.deleted_at, now()) ELSE a.deleted_at END,
    updated_at = now(), row_version = a.row_version + 1
  WHERE a.id = NEW.activity_id;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- tarefa nova no quadro do Marketing: nasce o cartão (orçamento, brindes, estúdio e SEO continuam funcionando)
CREATE OR REPLACE FUNCTION activity_to_mkt_ins() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE nextcode int;
BEGIN
  IF pg_trigger_depth() > 1 OR NEW.board_key IS DISTINCT FROM 'marketing' OR NEW.parent_id IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM mkt_cards WHERE activity_id = NEW.id) THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mkt-code:' || NEW.tenant_id::text));
  SELECT coalesce(max(code), 0) + 1 INTO nextcode FROM mkt_cards WHERE tenant_id = NEW.tenant_id;
  INSERT INTO mkt_cards (tenant_id, code, title, briefing, "column", owner_id, observer_ids, due_on, priority, allocation, checklist, completed_at, created_by, activity_id)
  VALUES (NEW.tenant_id, nextcode, NEW.title, NEW.notes,
    CASE NEW.status WHEN 'concluida' THEN 'concluido' WHEN 'em_aprovacao' THEN 'revisao' WHEN 'em_andamento' THEN 'em_execucao' WHEN 'aguardando' THEN 'em_execucao' ELSE CASE WHEN NEW.planned_week IS NOT NULL THEN 'a_fazer' ELSE 'backlog' END END,
    NEW.owner_id, NEW.participants, (NEW.due_at AT TIME ZONE (SELECT timezone FROM tenants WHERE id = NEW.tenant_id))::date, NEW.priority, mkt_alloc_of(NEW.capacity_category), NEW.checklist, NEW.completed_at, NEW.created_by, NEW.id);
  RETURN NULL;
END $$;
--> statement-breakpoint
-- mudança na tarefa (quadro do departamento, gaveta da tarefa) chega ao cartão
CREATE OR REPLACE FUNCTION activity_to_mkt_upd() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NULL; END IF;
  UPDATE mkt_cards c SET title = NEW.title, briefing = NEW.notes, owner_id = NEW.owner_id, observer_ids = NEW.participants, priority = NEW.priority, checklist = NEW.checklist,
    due_on = (NEW.due_at AT TIME ZONE (SELECT timezone FROM tenants WHERE id = NEW.tenant_id))::date,
    allocation = coalesce(mkt_alloc_of(NEW.capacity_category), c.allocation),
    "column" = CASE NEW.status WHEN 'concluida' THEN 'concluido' WHEN 'em_aprovacao' THEN 'revisao' WHEN 'em_andamento' THEN 'em_execucao' WHEN 'aguardando' THEN 'em_execucao'
      ELSE CASE WHEN NEW.planned_week IS NOT NULL THEN 'a_fazer' WHEN c."column" IN ('backlog', 'a_fazer') THEN c."column" ELSE 'a_fazer' END END,
    completed_at = CASE WHEN NEW.status = 'concluida' THEN coalesce(NEW.completed_at, now()) ELSE NULL END,
    archived_at = CASE WHEN NEW.deleted_at IS NOT NULL OR NEW.status = 'cancelada' THEN coalesce(c.archived_at, now()) ELSE NULL END,
    updated_at = now(), row_version = c.row_version + 1
  WHERE c.activity_id = NEW.id;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS mkt_cards_sync_ins ON mkt_cards;
--> statement-breakpoint
CREATE TRIGGER mkt_cards_sync_ins BEFORE INSERT ON mkt_cards FOR EACH ROW EXECUTE FUNCTION mkt_card_to_activity();
--> statement-breakpoint
DROP TRIGGER IF EXISTS mkt_cards_sync_upd ON mkt_cards;
--> statement-breakpoint
CREATE TRIGGER mkt_cards_sync_upd AFTER UPDATE ON mkt_cards FOR EACH ROW EXECUTE FUNCTION mkt_card_after_upd();
--> statement-breakpoint
DROP TRIGGER IF EXISTS activities_mkt_sync_ins ON activities;
--> statement-breakpoint
CREATE TRIGGER activities_mkt_sync_ins AFTER INSERT ON activities FOR EACH ROW EXECUTE FUNCTION activity_to_mkt_ins();
--> statement-breakpoint
DROP TRIGGER IF EXISTS activities_mkt_sync_upd ON activities;
--> statement-breakpoint
CREATE TRIGGER activities_mkt_sync_upd AFTER UPDATE ON activities FOR EACH ROW WHEN (NEW.board_key = 'marketing' OR OLD.board_key = 'marketing') EXECUTE FUNCTION activity_to_mkt_upd();
--> statement-breakpoint
-- cartões existentes: cada um ganha a sua tarefa, com o histórico de datas preservado (criação e conclusão)
DO $$
DECLARE c record; aid uuid;
BEGIN
  FOR c IN SELECT * FROM mkt_cards WHERE activity_id IS NULL LOOP
    INSERT INTO activities (tenant_id, type, title, notes, due_at, priority, owner_id, status, checklist, participants, board_key, capacity_category, completed_at, created_by, created_at, deleted_at)
    VALUES (c.tenant_id, 'tarefa', c.title, c.briefing, mkt_due_at(c.tenant_id, c.due_on), c.priority, c.owner_id, mkt_status_of(c."column"), c.checklist, c.observer_ids, 'marketing',
      mkt_category_of(c.allocation), CASE WHEN c."column" = 'concluido' THEN coalesce(c.completed_at, c.updated_at) END, c.created_by, c.created_at, c.archived_at)
    RETURNING id INTO aid;
    UPDATE mkt_cards SET activity_id = aid WHERE id = c.id;
  END LOOP;
END $$;
