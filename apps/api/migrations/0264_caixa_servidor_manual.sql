-- Caixa de e-mail com servidor próprio (IMAP para ler, SMTP para enviar): espelho sem depender do Google Workspace.
ALTER TABLE "mailboxes" ADD COLUMN IF NOT EXISTS "server" jsonb;
