/** Sem dependências de outros serviços: usado pelos envios antigos de WhatsApp para saber se o aviso passou aos modelos por nível. */
import { and, eq, sql } from 'drizzle-orm';
import type { WaEvent } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';

/** O WhatsApp deste aviso sai pelos modelos por nível? (então o envio antigo, de texto fixo, não sai) */
export async function waTemplateOn(db: DbOrTx, tenantId: string, event: WaEvent) {
  const [r] = await db.select({ on: sql<boolean>`coalesce((${s.waTemplates.config}->>'enabled')::boolean, false)` }).from(s.waTemplates)
    .where(and(eq(s.waTemplates.tenantId, tenantId), eq(s.waTemplates.event, event))).limit(1);
  return !!r?.on;
}
