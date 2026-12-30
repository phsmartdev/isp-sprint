-- Central de notificações (ADR-145): ligar/desligar, pausar e programar cada aviso; notificações personalizadas; contagem do que foi barrado.
CREATE TABLE IF NOT EXISTS "notification_rules" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "key" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "paused_until" timestamptz,
  "weekdays" smallint[],
  "updated_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("tenant_id", "key")
);

CREATE TABLE IF NOT EXISTS "notification_suppressions" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "key" text NOT NULL,
  "day" date NOT NULL,
  "count" integer NOT NULL DEFAULT 0,
  PRIMARY KEY ("tenant_id", "key", "day")
);

CREATE TABLE IF NOT EXISTS "notification_custom" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "name" text NOT NULL,
  "title" text NOT NULL,
  "body" text,
  "link" text NOT NULL DEFAULT '/',
  "channels" text[] NOT NULL DEFAULT ARRAY['interna']::text[],
  "everyone" boolean NOT NULL DEFAULT false,
  "user_ids" uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  "sectors" text[] NOT NULL DEFAULT ARRAY[]::text[],
  "schedule" jsonb NOT NULL,
  "active" boolean NOT NULL DEFAULT true,
  "next_run_at" timestamptz,
  "last_run_at" timestamptz,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "notification_custom_channels_ck" CHECK ("channels" <@ ARRAY['interna','email','whatsapp']::text[] AND cardinality("channels") > 0)
);
CREATE INDEX IF NOT EXISTS "notification_custom_due_idx" ON "notification_custom" ("next_run_at") WHERE "active";

CREATE TABLE IF NOT EXISTS "notification_custom_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "custom_id" uuid NOT NULL REFERENCES "notification_custom"("id") ON DELETE CASCADE,
  "ran_at" timestamptz NOT NULL DEFAULT now(),
  "manual" boolean NOT NULL DEFAULT false,
  "recipients" integer NOT NULL DEFAULT 0,
  "result" jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS "notification_custom_runs_idx" ON "notification_custom_runs" ("custom_id", "ran_at");

-- Pode mandar agora? Regra exata vence a de família (prefixo com *). Barrado = conta no dia.
CREATE OR REPLACE FUNCTION isp_notification_gate(p_tenant uuid, p_key text) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE r record; tz text; blocked boolean := false;
BEGIN
  SELECT * INTO r FROM notification_rules nr
   WHERE nr.tenant_id = p_tenant AND (nr.key = p_key OR (right(nr.key, 1) = '*' AND p_key LIKE replace(nr.key, '*', '%')))
   ORDER BY (nr.key = p_key) DESC, length(nr.key) DESC LIMIT 1;
  IF NOT FOUND THEN RETURN true; END IF;
  IF NOT r.enabled THEN blocked := true;
  ELSIF r.paused_until IS NOT NULL AND r.paused_until > now() THEN blocked := true;
  ELSIF r.weekdays IS NOT NULL THEN
    SELECT coalesce(t.timezone, 'America/Sao_Paulo') INTO tz FROM tenants t WHERE t.id = p_tenant;
    IF NOT (extract(dow FROM now() AT TIME ZONE coalesce(tz, 'America/Sao_Paulo'))::smallint = ANY (r.weekdays)) THEN blocked := true; END IF;
  END IF;
  IF blocked THEN
    INSERT INTO notification_suppressions (tenant_id, key, day, count) VALUES (p_tenant, p_key, (now() AT TIME ZONE 'America/Sao_Paulo')::date, 1)
      ON CONFLICT (tenant_id, key, day) DO UPDATE SET count = notification_suppressions.count + 1;
  END IF;
  RETURN NOT blocked;
END $$;

CREATE OR REPLACE FUNCTION isp_user_notifications_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT isp_notification_gate(NEW.tenant_id, NEW.module || '.' || NEW.event) THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS user_notifications_gate ON user_notifications;
CREATE TRIGGER user_notifications_gate BEFORE INSERT ON user_notifications FOR EACH ROW EXECUTE FUNCTION isp_user_notifications_gate();
