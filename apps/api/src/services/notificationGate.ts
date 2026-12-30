/** Portão da Central de notificações (ADR-145): todo aviso pergunta aqui antes de sair. Fica separado para não criar ciclo de importação. */
import { sql } from 'drizzle-orm';
import { notificationDefOf } from '@isp/domain';
import type { DbOrTx } from '../db/client';

export const SUPPRESSED_TEXT = 'Desligado ou fora da programação na Central de notificações.';

/** Envios de teste e itens obrigatórios nunca são barrados. */
export function isMandatoryKey(key: string) {
  if (/_teste$/.test(key)) return true;
  return !!notificationDefOf(key)?.mandatory;
}

/** true = pode sair. Quando barra, a contagem do dia sobe (estatística "barradas"). */
export async function notificationAllowed(db: DbOrTx, tenantId: string, key: string): Promise<boolean> {
  if (isMandatoryKey(key)) return true;
  try {
    const r = await db.execute(sql`select isp_notification_gate(${tenantId}::uuid, ${key}) as ok`);
    const row = (r.rows as { ok: boolean }[])[0];
    return row?.ok !== false;
  } catch {
    return true; // banco sem a migração ainda: não deixa de avisar
  }
}
