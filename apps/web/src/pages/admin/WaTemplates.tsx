/**
 * Configurações → Modelos de WhatsApp (05/12/2026): para cada aviso com prazo, uma mensagem por nível (Operação, Liderança,
 * Gestão, Diretoria) com variáveis, e a regra de quando cada nível recebe (horas depois do aviso ou em relação ao prazo).
 * Ligar o modelo faz o WhatsApp daquele aviso sair só por aqui; e-mail e aviso no sistema não mudam.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowRight, Play, Save, Send } from 'lucide-react';
import {
  SECTORS, SECTOR_LABELS, WA_LEVELS, WA_LEVEL_HINTS, WA_LEVEL_LABELS, WA_OPENING_MAX_HOURS, WA_SEND_LEVEL_LABELS, describeWaRule, renderWa, unknownWaVars, waLevelAt, waSampleVars, waVarsOf,
  type Sector, type WaEvent, type WaLevel, type WaSendLevel, type WaTemplate, type WaVar,
} from '@isp/domain';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { Button, Chip, ChipGroup, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Select, Tabs, Textarea, type Tone } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { errMsg } from '../../features/contracts/shared';

type Item = { event: WaEvent; label: string; desc: string; hasDeadline: boolean; template: WaTemplate };
type Send = { id: string; event: WaEvent; subject: string | null; level: WaSendLevel; user: string; status: string; error: string | null; message: string | null; at: string };
const STATUS: Record<string, { label: string; tone: Tone }> = {
  enviado: { label: 'Enviado', tone: 'green' }, falhou: { label: 'Falhou', tone: 'red' }, sem_contato: { label: 'Sem WhatsApp', tone: 'orange' },
  nao_configurado: { label: 'Z-API desligada', tone: 'orange' }, reservado: { label: 'Enviando', tone: 'neutral' },
};

export function AdminWaTemplates() {
  const q = useQuery({ queryKey: ['admin', 'wa-templates'], queryFn: () => api<{ zapiReady: boolean; items: Item[] }>('/admin/wa-templates') });
  const [tab, setTab] = useState<WaEvent | 'historico'>('glpi_chamado');
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <div className="card"><LoadingRows /></div>;
  const item = q.data.items.find((i) => i.event === tab);
  return (
    <div className="space-y-4">
      <section className="card p-5">
        <h2 className="text-lg font-bold text-ink">Modelos de WhatsApp com escalonamento</h2>
        <p className="max-w-3xl text-sm text-muted">
          Para cada aviso com prazo, escreva a mensagem de cada nível e diga quando ele recebe. Operação é quem precisa agir; Liderança, Gestão e Diretoria são as pessoas com esse cargo
          (em <Link className="link" to="/settings/users">Usuários</Link>) nos setores escolhidos. Cada nível só recebe se a pendência continuar aberta, e a mesma pessoa nunca recebe o mesmo nível duas vezes.
          A rotina confere de 5 em 5 minutos.
        </p>
        {!q.data.zapiReady && <div className="mt-3"><Notice tone="warning">O WhatsApp (Z-API) não está configurado em <Link className="link" to="/settings/integrations">Integrações</Link>: os envios ficam registrados como “Z-API desligada”.</Notice></div>}
      </section>
      <Tabs label="Avisos" value={tab} onChange={setTab}
        tabs={[...q.data.items.map((i) => ({ key: i.event as WaEvent | 'historico', label: `${i.label}${i.template.enabled && i.event !== 'glpi_chamado' ? ' ●' : ''}` })), { key: 'historico', label: 'Histórico de envios' }]} />
      {tab === 'historico' ? <History /> : item?.event === 'glpi_chamado' ? <Notice>Os alertas de chamados agora seguem uma única régua de e-mail e WhatsApp em <a className="font-semibold underline" href="/dados-planejados">Dados Planejados → Configurar alertas</a>. Os modelos anteriores não disparam mais; o histórico continua disponível.</Notice> : item && <Editor key={item.event} item={item} />}
    </div>
  );
}

function Editor({ item }: { item: Item }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [t, setT] = useState<WaTemplate>(item.template);
  useEffect(() => setT(item.template), [item.template]);
  const vars = waVarsOf(item.event);
  const dirty = JSON.stringify(t) !== JSON.stringify(item.template);
  const save = useMutation({
    mutationFn: () => api<{ template: WaTemplate }>(`/admin/wa-templates/${item.event}`, { method: 'PUT', body: t }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin', 'wa-templates'] }); toast({ tone: 'success', message: 'Modelo salvo' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const setLevel = (l: WaLevel, p: Partial<WaTemplate['levels'][WaLevel]>) => setT({ ...t, levels: { ...t.levels, [l]: { ...t.levels[l], ...p } } });
  // ordem em que os níveis saem num exemplo: pendência que surge agora com prazo daqui a 24 h
  const now = Date.now();
  const order = WA_LEVELS.filter((l) => t.levels[l].enabled)
    .map((l) => ({ l, at: waLevelAt(t.levels[l], new Date(now), item.hasDeadline ? new Date(now + 24 * 3_600_000) : null)?.getTime() ?? Infinity }))
    .sort((a, b) => a.at - b.at);
  return (
    <div className="space-y-4">
      <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-bold text-ink">{item.label}</h3>
            <p className="max-w-2xl text-sm text-muted">{item.desc}</p>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-ink">
            <input type="checkbox" className="h-5 w-5" checked={t.enabled} onChange={(e) => setT({ ...t, enabled: e.target.checked })} />
            Ligado
          </label>
        </div>
        {t.enabled && <Notice>Ligado: o WhatsApp deste aviso sai só por estes modelos (o texto fixo antigo deixa de sair). E-mail e aviso no sistema continuam como estão.</Notice>}
        {!t.enabled && <Notice tone="warning">Modelo desligado: nenhuma mensagem daqui é enviada (nem a de abertura, nem os níveis). O WhatsApp deste aviso continua saindo pelo texto fixo antigo. Marque “Ligado” e salve para usar estas mensagens.</Notice>}
        <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
          <ChipGroup legend="Setores de Liderança, Gestão e Diretoria (nenhum = os setores de quem precisa agir)" options={SECTORS} labels={SECTOR_LABELS} value={t.sectors as Sector[]} onChange={(v) => setT({ ...t, sectors: v })} />
          <FormField label="Ignorar pendências antigas (dias)" htmlFor="wa-age" hint="Nível que deveria ter saído há mais que isso não sai (evita disparo em massa ao ligar).">
            <Input id="wa-age" type="number" min={1} max={90} value={t.maxAgeDays} onChange={(e) => setT({ ...t, maxAgeDays: Number(e.target.value) || 1 })} />
          </FormField>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm" aria-label="Sequência dos níveis">
          <span className="font-semibold text-ink">Sequência:</span>
          {t.opening.enabled && <Chip tone="green">Abertura · na hora</Chip>}
          {t.opening.enabled && order.length > 0 && <ArrowRight className="h-4 w-4 text-muted" aria-hidden />}
          {order.length ? order.map((o, i) => (
            <span key={o.l} className="flex items-center gap-2">
              {i > 0 && <ArrowRight className="h-4 w-4 text-muted" aria-hidden />}
              <Chip tone="blue">{WA_LEVEL_LABELS[o.l]} · {describeWaRule(t.levels[o.l])}</Chip>
            </span>
          )) : !t.opening.enabled && <span className="text-muted">nenhum nível ligado</span>}
        </div>
      </section>
      <div className="grid gap-4 xl:grid-cols-2">
        <MessageCard event={item.event} level="abertura" title="Abertura" hint={`Para a Operação (quem precisa agir), assim que a pendência surge. Sai uma vez, independente dos níveis abaixo; pendências surgidas há mais de ${WA_OPENING_MAX_HOURS} h não recebem.`}
          enabled={t.opening.enabled} message={t.opening.message} vars={vars} onChange={(p) => setT({ ...t, opening: { ...t.opening, ...p } })} />
        {WA_LEVELS.map((l) => <LevelCard key={l} event={item.event} level={l} hasDeadline={item.hasDeadline} cfg={t.levels[l]} vars={vars} onChange={(p) => setLevel(l, p)} />)}
      </div>
      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-line bg-surface/95 py-3">
        {dirty && <Button variant="ghost" onClick={() => setT(item.template)}>Descartar</Button>}
        <Button variant="primary" icon={<Save className="h-4 w-4" />} loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>Salvar modelo</Button>
      </div>
    </div>
  );
}

function LevelCard({ event, level, hasDeadline, cfg, vars, onChange }: { event: WaEvent; level: WaLevel; hasDeadline: boolean; cfg: WaTemplate['levels'][WaLevel]; vars: WaVar[]; onChange: (p: Partial<WaTemplate['levels'][WaLevel]>) => void }) {
  const id = `wa-${level}`;
  return (
    <MessageCard event={event} level={level} title={WA_LEVEL_LABELS[level]} hint={WA_LEVEL_HINTS[level]} enabled={cfg.enabled} message={cfg.message} vars={vars} onChange={onChange}>
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <FormField label="Quando recebe" htmlFor={`${id}-base`}>
          <Select id={`${id}-base`} value={cfg.base} disabled={!cfg.enabled} onChange={(e) => onChange({ base: e.target.value as 'aviso' | 'prazo', hours: e.target.value === 'aviso' ? Math.max(0, cfg.hours) : cfg.hours })}>
            <option value="aviso">Horas depois que a pendência surgiu</option>
            {hasDeadline && <option value="prazo">Horas em relação ao prazo</option>}
          </Select>
        </FormField>
        <FormField label="Horas" htmlFor={`${id}-h`} hint={cfg.base === 'prazo' ? 'Negativo = antes de vencer' : '0 = na hora'}>
          <Input id={`${id}-h`} type="number" min={cfg.base === 'prazo' ? -720 : 0} max={720} disabled={!cfg.enabled} value={cfg.hours} onChange={(e) => onChange({ hours: Math.trunc(Number(e.target.value) || 0) })} />
        </FormField>
      </div>
      <p className="text-xs font-semibold text-primary">Recebe {describeWaRule(cfg)}{cfg.base === 'aviso' && cfg.hours > 0 ? ', se ninguém resolver' : ''}.</p>
    </MessageCard>
  );
}

/** Cartão de uma mensagem (aviso de abertura ou nível): liga/desliga, texto com variáveis, prévia e teste. */
function MessageCard({ event, level, title, hint, enabled, message, vars, onChange, children }: { event: WaEvent; level: WaSendLevel; title: string; hint: string; enabled: boolean; message: string; vars: WaVar[]; onChange: (p: { enabled?: boolean; message?: string }) => void; children?: React.ReactNode }) {
  const cfg = { enabled, message };
  const toast = useToast();
  const ref = useRef<HTMLTextAreaElement>(null);
  const bad = unknownWaVars(event, cfg.message);
  const test = useMutation({
    mutationFn: () => api<{ text: string }>(`/admin/wa-templates/${event}/test`, { method: 'POST', body: { level, message: cfg.message } }),
    onSuccess: () => toast({ tone: 'success', message: 'Teste enviado para o seu WhatsApp' }),
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const insert = (key: string) => {
    const el = ref.current, tag = `{{${key}}}`;
    if (!el) return onChange({ message: cfg.message + tag });
    const a = el.selectionStart ?? cfg.message.length, b = el.selectionEnd ?? a;
    onChange({ message: cfg.message.slice(0, a) + tag + cfg.message.slice(b) });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + tag.length, a + tag.length); });
  };
  const id = `wa-${level}`;
  return (
    <section className={clsx('card space-y-3 p-4', !cfg.enabled && 'opacity-70')} aria-labelledby={`${id}-t`}>
      <header className="flex items-start justify-between gap-2">
        <div>
          <h4 id={`${id}-t`} className="font-bold text-ink">{title}</h4>
          <p className="text-xs text-muted">{hint}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5" checked={cfg.enabled} onChange={(e) => onChange({ enabled: e.target.checked })} />{level === 'abertura' ? 'Envia' : 'Recebe'}</label>
      </header>
      {children}
      <FormField label="Mensagem" htmlFor={`${id}-msg`} hint="*negrito*, _itálico_; clique numa variável para inserir onde está o cursor.">
        <Textarea id={`${id}-msg`} ref={ref} rows={6} disabled={!cfg.enabled} value={cfg.message} onChange={(e) => onChange({ message: e.target.value })} />
      </FormField>
      <div className="flex flex-wrap gap-1" aria-label="Variáveis">
        {vars.map((v) => <button key={v.key} type="button" disabled={!cfg.enabled} title={v.label} onClick={() => insert(v.key)} className="rounded-sm border border-line px-1.5 py-0.5 font-mono text-2xs text-ink hover:bg-surface-2 disabled:opacity-50">{`{{${v.key}}}`}</button>)}
      </div>
      {bad.length > 0 && <Notice tone="warning">Variável inexistente: {bad.map((b) => `{{${b}}}`).join(', ')}</Notice>}
      <div>
        <p className="mb-1 text-xs font-semibold text-muted">Prévia com valores de exemplo</p>
        <div className="whitespace-pre-wrap rounded-md bg-[#DCF8C6] p-3 text-sm text-[#111B21]">{renderWa(cfg.message, waSampleVars(event, level))}</div>
      </div>
      <div className="flex justify-end">
        <Button size="sm" icon={<Send className="h-4 w-4" />} disabled={!cfg.enabled || bad.length > 0} loading={test.isPending} onClick={() => test.mutate()}>Enviar teste para mim</Button>
      </div>
    </section>
  );
}

function History() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'wa-sends'], queryFn: () => api<{ items: Send[] }>('/admin/wa-sends') });
  const run = useMutation({
    mutationFn: () => api<{ result: Record<string, number> }>('/admin/wa-templates/run', { method: 'POST' }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['admin', 'wa-sends'] }); const n = Object.values(r.result).reduce((a, b) => a + b, 0); toast({ tone: 'success', message: n ? `${n} envio(s) feitos agora` : 'Nada a enviar agora' }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="font-bold text-ink">Últimos envios</h3>
        <Button size="sm" icon={<Play className="h-4 w-4" />} loading={run.isPending} onClick={() => run.mutate()}>Rodar agora</Button>
      </div>
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <LoadingRows /> : !q.data.items.length ? (
        <EmptyState title="Nenhum envio ainda" description="Os envios aparecem aqui quando um modelo ligado tiver pendências no tempo da regra." />
      ) : (
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-2 pr-3">Quando</th><th className="pr-3">Pendência</th><th className="pr-3">Nível</th><th className="pr-3">Para</th><th>Situação</th></tr></thead>
            <tbody>
              {q.data.items.map((x) => (
                <tr key={x.id} className="border-t border-line align-top" title={x.message ?? ''}>
                  <td className="whitespace-nowrap py-2 pr-3">{fmtDateTime(x.at)}</td>
                  <td className="pr-3">{x.subject ?? '—'}</td>
                  <td className="pr-3">{WA_SEND_LEVEL_LABELS[x.level] ?? x.level}</td>
                  <td className="pr-3">{x.user}</td>
                  <td><Chip tone={STATUS[x.status]?.tone ?? 'neutral'} title={x.error ?? undefined}>{STATUS[x.status]?.label ?? x.status}</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
