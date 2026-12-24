/** Perfil Relatórios: o que este usuário mostra na TV da sala. Lista todos os relatórios; só os marcados aparecem lá. */
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useToast } from '../../components/ui/overlay';
import { BUSINESS_MODULE_LABELS, type BusinessModule, type RoomScreenBlock, ROOM_ALERTS, ROOM_ALERT_HINTS, ROOM_ALERT_LABELS, ROOM_GROUPS, ROOM_SCREENS, ROOM_SECONDS, roomScreens, type RoomConfig } from '@isp/domain';
import { Button, FormField, Input, Notice, Select } from '../../components/ui/primitives';

const TIMES = [15, 30, 45, 60, 90, 120, 180, 300, 600];
const timeLabel = (s: number) => (s < 60 ? `${s} segundos` : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} ${s === 60 ? 'minuto' : 'minutos'}`);
const LEGEND = 'mb-1 text-sm font-semibold text-ink', HINT = 'mb-2 text-xs text-muted', BOX = 'flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm', CHECK = 'mt-0.5 h-4 w-4 shrink-0 accent-primary';

export function RoomConfigFields({ userId, value: v, onChange, teams, byTeam, onByTeam }: { userId?: string; value: RoomConfig; onChange: (v: RoomConfig) => void; teams: { id: string; name: string }[]; byTeam: boolean; onByTeam: (v: boolean) => void }) {
  const set = (p: Partial<RoomConfig>) => onChange({ ...v, ...p }), toggle = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const chosen = roomScreens(v.screens), move = (i: number, d: number) => { const next = chosen.map((x) => x.key), [x] = next.splice(i, 1); next.splice(i + d, 0, x!); set({ screens: next }); };
  return <section aria-label="Tela da sala" className="space-y-4 border border-primary p-4">
    <div><h3 className="text-md font-bold text-ink">Tela da sala</h3><p className="text-sm text-muted">Este usuário só mostra na TV o que estiver marcado aqui. Não edita nada e não abre o resto do sistema.</p></div>
    <fieldset><legend className={LEGEND}>Relatórios ({chosen.length} de {ROOM_SCREENS.length})</legend>
      <div className="grid items-start gap-3 sm:grid-cols-2">{ROOM_GROUPS.map((g) => { const list = ROOM_SCREENS.filter((x) => x.group === g), all = list.every((x) => v.screens.includes(x.key)); return <div key={g} role="group" aria-label={g} className="border border-line"><div className="flex min-h-10 items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-1.5"><b className="text-sm text-ink">{g}</b><button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={() => set({ screens: all ? v.screens.filter((k) => !list.some((x) => x.key === k)) : [...new Set([...v.screens, ...list.map((x) => x.key)])] })}>{all ? 'Desmarcar todos' : 'Marcar todos'}</button></div><ul className="py-1">{list.map((x) => <li key={x.key}><label className="flex cursor-pointer items-start gap-3 px-3 py-1.5 text-sm text-ink"><input type="checkbox" className={CHECK} checked={v.screens.includes(x.key)} onChange={() => set({ screens: toggle(v.screens, x.key) })} />{x.label}</label></li>)}</ul></div>; })}</div></fieldset>
    {userId && chosen.length > 0 && <HiddenScreens userId={userId} screens={chosen.map((x) => x.key)} />}
    {!chosen.length ? <Notice tone="warning">Sem relatório marcado, a TV mostra só a mensagem de espera.</Notice> : <fieldset><legend className={LEGEND}>Ordem na TV</legend><ol className="divide-y divide-line border border-line">{chosen.map((x, i) => <li key={x.key} className="flex items-center gap-3 py-1 pl-3 pr-1 text-sm"><span className="num w-5 shrink-0 text-muted">{i + 1}</span><span className="min-w-0 flex-1 text-ink">{x.label} <span className="text-muted">{x.group}</span></span><Button size="sm" variant="ghost" aria-label={`Subir ${x.label}`} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={16} aria-hidden /></Button><Button size="sm" variant="ghost" aria-label={`Descer ${x.label}`} disabled={i === chosen.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} aria-hidden /></Button></li>)}</ol></fieldset>}
    <div className="grid gap-3 sm:grid-cols-2"><FormField label="Tempo de cada tela" htmlFor="rm-sec" hint="O relatório fica parado esse tempo. O que não cabe inteiro aparece em partes."><Select id="rm-sec" value={v.seconds} onChange={(e) => set({ seconds: Number(e.target.value) })}>{[...new Set([...TIMES, v.seconds])].filter((x) => x >= ROOM_SECONDS.min && x <= ROOM_SECONDS.max).sort((a, b) => a - b).map((x) => <option key={x} value={x}>{timeLabel(x)}</option>)}</Select></FormField>
      <FormField label="Recado fixo no rodapé" htmlFor="rm-msg" hint="Opcional. Aparece junto com os avisos."><Input id="rm-msg" maxLength={200} value={v.message ?? ''} onChange={(e) => set({ message: e.target.value || null })} /></FormField></div>
    <fieldset><legend className={LEGEND}>Avisos no rodapé</legend><div className="grid gap-px border border-line bg-line sm:grid-cols-2">{ROOM_ALERTS.map((k) => <label key={k} className={`${BOX} bg-surface`}><input type="checkbox" className={CHECK} checked={v.alerts.includes(k)} onChange={() => set({ alerts: toggle(v.alerts, k) })} /><span><span className="block font-semibold text-ink">{ROOM_ALERT_LABELS[k]}</span><span className="text-xs text-muted">{ROOM_ALERT_HINTS[k]}</span></span></label>)}</div></fieldset>
    <fieldset><legend className={LEGEND}>De quem são os números</legend><p className={HINT}>Vale para vendas, leads, atividades e contratos. Marketing, chamados e inteligência geral são sempre da empresa.</p>
      <div className="grid gap-px border border-line bg-line sm:grid-cols-2">{([[false, 'Empresa toda'], [true, 'Só dos times escolhidos']] as const).map(([k, l]) => <label key={l} className={`${BOX} bg-surface text-ink`}><input type="radio" name="rm-scope" className={CHECK} checked={byTeam === k} onChange={() => { onByTeam(k); if (!k) set({ teamIds: [] }); }} />{l}</label>)}</div>
      {byTeam && <div role="group" aria-label="Times da sala" className="mt-2 grid gap-1 sm:grid-cols-2">{teams.map((t) => <label key={t.id} className="flex cursor-pointer items-center gap-3 px-3 py-1.5 text-sm text-ink"><input type="checkbox" className="h-4 w-4 accent-primary" checked={v.teamIds.includes(t.id)} onChange={() => set({ teamIds: toggle(v.teamIds, t.id) })} />{t.name}</label>)}</div>}</fieldset>
    <label className={`${BOX} border border-line`}><input type="checkbox" className={CHECK} checked={v.showMoney} onChange={(e) => set({ showMoney: e.target.checked })} /><span><span className="block font-semibold text-ink">Mostrar valores em R$</span><span className="text-xs text-muted">Desmarcado, os valores saem ocultos. A sala vê tudo o que estiver na TV.</span></span></label>
  </section>;
}

const WHY: Record<string, string> = {
  nao_liberado: 'está liberado só para algumas pessoas, e este usuário não está entre elas',
  equipe_bloqueada: 'está bloqueado para o time deste usuário', pessoa_bloqueada: 'está bloqueado para este usuário', empresa_desligou: 'está desligado na empresa',
};
/** Relatórios marcados que não vão aparecer na TV, com o motivo. Liberar o módulo é uma ação explícita, registrada na auditoria. */
function HiddenScreens({ userId, screens }: { userId: string; screens: string[] }) {
  const qc = useQueryClient(), toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'room-status', userId, screens.join(',')], queryFn: () => api<{ hidden: { key: string; label: string; block: RoomScreenBlock }[] }>(`/admin/users/${userId}/room-status`, { method: 'POST', body: { screens } }) });
  const free = useMutation({
    mutationFn: (module: BusinessModule) => api(`/admin/modules/${module}/grants`, { method: 'POST', body: { subjectType: 'usuario', subjectId: userId, effect: 'liberar', reason: 'Relatórios na TV da sala (perfil Relatórios)', validUntil: null } }),
    onSuccess: (_r, m) => { void qc.invalidateQueries({ queryKey: ['admin'] }); toast({ tone: 'success', message: `${BUSINESS_MODULE_LABELS[m]} liberado para esta sala. A TV atualiza em até 1 minuto.` }); },
    onError: (e) => toast({ tone: 'error', message: (e as Error).message }),
  });
  const hidden = q.data?.hidden ?? [];
  if (!hidden.length) return null;
  const mods = [...new Set(hidden.flatMap((h) => (h.block.kind === 'modulo' && h.block.reason !== 'empresa_desligou' ? [h.block.module] : [])))];
  return <div role="region" aria-label="Relatórios que não aparecem na TV" className="border border-warning/40 bg-warning-soft p-3 text-sm text-warning-text">
    <p className="font-semibold">{hidden.length === 1 ? '1 relatório marcado não aparece na TV' : `${hidden.length} relatórios marcados não aparecem na TV`}</p>
    <ul className="mt-1.5 space-y-1">{hidden.map((h) => <li key={h.key}><b>{h.label}</b>: {h.block.kind === 'modulo' ? `o módulo ${BUSINESS_MODULE_LABELS[h.block.module]} ${WHY[h.block.reason] ?? 'não está liberado para este usuário'}.` : `a funcionalidade “${h.block.label}” está desligada na empresa (Configurações › Módulos).`}</li>)}</ul>
    {mods.length > 0 && <div className="mt-2.5 flex flex-wrap gap-2">{mods.map((m) => <Button key={m} size="sm" variant="secondary" loading={free.isPending && free.variables === m} onClick={() => free.mutate(m)}>Liberar {BUSINESS_MODULE_LABELS[m]} para esta sala</Button>)}</div>}
  </div>;
}

