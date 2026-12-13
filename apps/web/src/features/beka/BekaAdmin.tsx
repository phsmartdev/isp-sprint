/**
 * API e IA → Béka (ADR-099): provedores (OpenAI e Anthropic), modelos e preços, roteamento e limites, consumo
 * do mês e Biblioteca de Skills. Só para quem tem Configurações · Total. Detalhes em painéis laterais e modais.
 */
import { useMemo, useState } from 'react';
import { FitText } from '../../components/ui/FitText';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Download, FileText, FlaskConical, PackagePlus, Plus, Upload } from 'lucide-react';
import { AI_ACTIVITIES, AI_PROVIDER_LABELS, COMPATIBILITY, SKILL_STATUS, type AiProvider } from '@isp/domain';
import { api, ApiError } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { Drawer, Modal, useToast } from '../../components/ui/overlay';
import { Button, Chip, EmptyState, ErrorState, FormField, Input, LoadingRows, Notice, Select, Textarea, type Tone } from '../../components/ui/primitives';

type Overview = {
  providers: { provider: AiProvider; enabled: boolean; configured: boolean }[];
  models: { id: string; provider: AiProvider; model_id: string; label: string; tier: string; active: boolean; input_per_m: string | null; output_per_m: string | null; cache_read_per_m: string | null; valid_from: string | null }[];
  settings: { enabled: boolean; usdBrl: number | null; routes: { activity: string; provider: AiProvider; modelId: string; fallbackProvider?: AiProvider | null; fallbackModelId?: string | null }[]; budget: Record<string, unknown> };
  usage: { calls: number; cache: number; blocked: number; errors: number; tokensIn: number; tokensOut: number; costBrlCents: number; cacheRate: number; byProvider: Row[]; byModel: Row[]; bySkill: Row[] };
  tools: readonly (readonly [string, string, string])[];
};
type Row = { key: string | null; calls: number; costBrlCents: number; tokens: number };
type SkillRow = { id: string; name: string; display_name: string; category: string; status: string; origin: string; version: number | null; latest_version: number | null; compatibility: string | null; description: string | null; calls: number | null; last_used: string | null; cost_brl_cents: number | null; tokens: number | null };

const brl = (c: number | null | undefined) => (c == null ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR');
const label = (l: readonly (readonly [string, string, ...unknown[]])[], k: string | null | undefined) => l.find((x) => x[0] === k)?.[1] ?? k ?? '—';
const STATUS_TONE: Record<string, Tone> = { ativa: 'green', aprovada: 'blue', em_teste: 'purple', aguardando_revisao: 'yellow', em_configuracao: 'yellow', importada: 'neutral', inativa: 'neutral', incompativel: 'red', arquivada: 'neutral' };
const COMPAT_TONE: Record<string, Tone> = { compativel: 'green', restricoes: 'blue', requer_configuracao: 'yellow', requer_revisao: 'orange', incompativel: 'red' };
const fileB64 = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^;]*;base64,/, '')); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
const errMsg = (e: unknown) => (e instanceof ApiError ? e.problem.detail ?? e.message : (e as Error).message);

function Section({ title, hint, children, actions }: { title: string; hint?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="card p-4">
      <div className="mb-3 flex flex-wrap items-start gap-2"><div className="min-w-0 flex-1"><h2 className="font-bold text-ink">{title}</h2>{hint && <p className="text-sm text-muted">{hint}</p>}</div>{actions}</div>
      {children}
    </section>
  );
}

export function BekaAdmin() {
  const q = useQuery({ queryKey: ['ai-overview'], queryFn: () => api<Overview>('/ai/overview') });
  if (q.isLoading) return <LoadingRows rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div className="space-y-4">
      <Notice tone="info">A Béka atua só em oportunidades com Tipo de venda <b>Licitação</b>. Aqui o administrador configura os motores (GPT e Claude), os limites de gasto e as competências (Skills). A analista não escolhe modelo nem Skill.</Notice>
      <Providers d={d} />
      <Models d={d} />
      <Routing d={d} />
      <Usage d={d} />
      <SkillLibrary />
    </div>
  );
}

function Providers({ d }: { d: Overview }) {
  const qc = useQueryClient(); const toast = useToast();
  const [key, setKey] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: ({ p, enabled }: { p: AiProvider; enabled: boolean }) => api(`/admin/integrations/${p}`, { method: 'PUT', body: { enabled, config: {}, secrets: key[p] ? { apiKey: key[p] } : {} } }),
    onSuccess: () => { setKey({}); qc.invalidateQueries({ queryKey: ['ai-overview'] }); toast({ tone: 'success', message: 'Provedor salvo.' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const test = useMutation({ mutationFn: (p: AiProvider) => api<{ ok: boolean; message: string }>(`/ai/providers/${p}/test`, { method: 'POST' }), onSuccess: (r) => toast({ tone: r.ok ? 'success' : 'error', message: r.message }) });
  return (
    <Section title="Provedores" hint="As chaves ficam cifradas no servidor e nunca voltam para a tela.">
      <div className="grid gap-3 md:grid-cols-2">
        {d.providers.map((p) => (
          <div key={p.provider} className="border border-line p-3">
            <div className="mb-2 flex items-center gap-2"><b className="text-ink">{AI_PROVIDER_LABELS[p.provider]}</b><Chip tone={p.enabled && p.configured ? 'green' : 'neutral'}>{p.enabled && p.configured ? 'Ligado' : p.configured ? 'Desligado' : 'Sem chave'}</Chip></div>
            <FormField label={p.configured ? 'Trocar a chave (deixe vazio para manter)' : 'Chave da API'} htmlFor={`k-${p.provider}`}><Input id={`k-${p.provider}`} type="password" autoComplete="off" value={key[p.provider] ?? ''} onChange={(e) => setKey({ ...key, [p.provider]: e.target.value })} /></FormField>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="primary" loading={save.isPending} disabled={!p.configured && !key[p.provider]} onClick={() => save.mutate({ p: p.provider, enabled: true })}>Salvar e ligar</Button>
              {p.enabled && <Button size="sm" onClick={() => save.mutate({ p: p.provider, enabled: false })}>Desligar</Button>}
              <Button size="sm" variant="ghost" loading={test.isPending && test.variables === p.provider} disabled={!p.configured} onClick={() => test.mutate(p.provider)}>Testar conexão</Button>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Models({ d }: { d: Overview }) {
  const qc = useQueryClient(); const toast = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ provider: 'openai' as AiProvider, modelId: '', label: '', tier: 'economico', inputPerM: '', outputPerM: '', cacheReadPerM: '' });
  const [price, setPrice] = useState<{ id: string; inputPerM: string; outputPerM: string; cacheReadPerM: string } | null>(null);
  const inv = () => qc.invalidateQueries({ queryKey: ['ai-overview'] });
  const add = useMutation({
    mutationFn: () => api('/ai/models', { method: 'POST', body: { provider: f.provider, modelId: f.modelId, label: f.label || f.modelId, tier: f.tier, price: f.inputPerM && f.outputPerM ? { inputPerM: f.inputPerM, outputPerM: f.outputPerM, cacheReadPerM: f.cacheReadPerM || null } : null } }),
    onSuccess: () => { setOpen(false); inv(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const patch = useMutation({ mutationFn: (a: { id: string; active: boolean }) => api(`/ai/models/${a.id}`, { method: 'PATCH', body: { active: a.active } }), onSuccess: inv });
  const newPrice = useMutation({ mutationFn: () => api(`/ai/models/${price!.id}/prices`, { method: 'POST', body: { inputPerM: price!.inputPerM, outputPerM: price!.outputPerM, cacheReadPerM: price!.cacheReadPerM || null } }), onSuccess: () => { setPrice(null); inv(); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  return (
    <Section title="Modelos e preços" hint="Use o nome exato do modelo na API do provedor. Preço em US$ por 1 milhão de tokens, conforme a página de preços do provedor; cada mudança fica no histórico." actions={<Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>Cadastrar modelo</Button>}>
      {!d.models.length ? <p className="text-sm text-muted">Nenhum modelo cadastrado. Sem modelo ativo a Béka não faz chamadas de IA.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="py-1 pr-3">Modelo</th><th className="pr-3">Provedor</th><th className="pr-3">Classe</th><th className="pr-3">Entrada</th><th className="pr-3">Saída</th><th className="pr-3">Cache</th><th className="pr-3">Preço desde</th><th /></tr></thead>
          <tbody>{d.models.map((m) => (
            <tr key={m.id} className={clsx('border-t border-line', !m.active && 'opacity-60')}>
              <td className="py-1.5 pr-3"><b>{m.label}</b><div className="text-xs text-muted">{m.model_id}</div></td>
              <td className="pr-3">{AI_PROVIDER_LABELS[m.provider]}</td><td className="pr-3">{m.tier === 'avancado' ? 'Avançado' : 'Econômico'}</td>
              <td className="pr-3">{m.input_per_m ? `US$ ${m.input_per_m}` : <span className="text-danger">sem preço</span>}</td><td className="pr-3">{m.output_per_m ? `US$ ${m.output_per_m}` : '—'}</td><td className="pr-3">{m.cache_read_per_m ? `US$ ${m.cache_read_per_m}` : '—'}</td>
              <td className="pr-3 text-xs">{m.valid_from ? fmtDateTime(m.valid_from) : '—'}</td>
              <td className="whitespace-nowrap text-right"><Button size="sm" variant="ghost" onClick={() => setPrice({ id: m.id, inputPerM: m.input_per_m ?? '', outputPerM: m.output_per_m ?? '', cacheReadPerM: m.cache_read_per_m ?? '' })}>Novo preço</Button><Button size="sm" variant="ghost" onClick={() => patch.mutate({ id: m.id, active: !m.active })}>{m.active ? 'Desativar' : 'Ativar'}</Button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Cadastrar modelo" footer={<><Button onClick={() => setOpen(false)}>Cancelar</Button><Button variant="primary" loading={add.isPending} disabled={!f.modelId.trim()} onClick={() => add.mutate()}>Cadastrar</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Provedor" htmlFor="m-p"><Select id="m-p" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value as AiProvider })}><option value="openai">OpenAI (GPT)</option><option value="anthropic">Anthropic (Claude)</option></Select></FormField>
          <FormField label="Classe" htmlFor="m-t"><Select id="m-t" value={f.tier} onChange={(e) => setF({ ...f, tier: e.target.value })}><option value="economico">Econômico (extração, resumos)</option><option value="avancado">Avançado (interpretação complexa)</option></Select></FormField>
          <FormField label="Nome do modelo na API" htmlFor="m-id"><Input id="m-id" value={f.modelId} onChange={(e) => setF({ ...f, modelId: e.target.value })} /></FormField>
          <FormField label="Nome de exibição" htmlFor="m-l"><Input id="m-l" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></FormField>
          <FormField label="Entrada (US$/1M tokens)" htmlFor="m-i"><Input id="m-i" inputMode="decimal" value={f.inputPerM} onChange={(e) => setF({ ...f, inputPerM: e.target.value.replace(',', '.') })} /></FormField>
          <FormField label="Saída (US$/1M tokens)" htmlFor="m-o"><Input id="m-o" inputMode="decimal" value={f.outputPerM} onChange={(e) => setF({ ...f, outputPerM: e.target.value.replace(',', '.') })} /></FormField>
          <FormField label="Leitura de cache (opcional)" htmlFor="m-c"><Input id="m-c" inputMode="decimal" value={f.cacheReadPerM} onChange={(e) => setF({ ...f, cacheReadPerM: e.target.value.replace(',', '.') })} /></FormField>
        </div>
      </Modal>
      <Modal open={!!price} onClose={() => setPrice(null)} title="Novo preço" footer={<><Button onClick={() => setPrice(null)}>Cancelar</Button><Button variant="primary" loading={newPrice.isPending} onClick={() => newPrice.mutate()}>Salvar (vale a partir de agora)</Button></>}>
        {price && <div className="grid gap-3 sm:grid-cols-3">
          {(['inputPerM', 'outputPerM', 'cacheReadPerM'] as const).map((k) => <FormField key={k} label={k === 'inputPerM' ? 'Entrada' : k === 'outputPerM' ? 'Saída' : 'Cache'} htmlFor={`p-${k}`}><Input id={`p-${k}`} inputMode="decimal" value={price[k]} onChange={(e) => setPrice({ ...price, [k]: e.target.value.replace(',', '.') })} /></FormField>)}
        </div>}
      </Modal>
    </Section>
  );
}

function Routing({ d }: { d: Overview }) {
  const qc = useQueryClient(); const toast = useToast();
  const b = d.settings.budget as Record<string, number | null | Record<string, number | null>>;
  const reais = (c: unknown) => (typeof c === 'number' ? String(c / 100) : '');
  const [f, setF] = useState({
    enabled: d.settings.enabled, usdBrl: d.settings.usdBrl ? String(d.settings.usdBrl) : '', monthly: reais(b.monthlyBrlCents), perOpp: reais(b.perOpportunityBrlCents), perRun: reais(b.perRunBrlCents),
    perRunTokens: b.perRunTokens ? String(b.perRunTokens) : '', alertPct: b.alertPct ? String(b.alertPct) : '80',
    openai: reais((b.perProviderBrlCents as Record<string, number | null> | undefined)?.openai), anthropic: reais((b.perProviderBrlCents as Record<string, number | null> | undefined)?.anthropic),
  });
  const [routes, setRoutes] = useState(d.settings.routes);
  const cents = (v: string) => (v.trim() ? Math.round(Number(v.replace(',', '.')) * 100) : null);
  const save = useMutation({
    mutationFn: () => api('/ai/settings', { method: 'PUT', body: { enabled: f.enabled, usdBrl: f.usdBrl ? Number(f.usdBrl.replace(',', '.')) : null, routes, budget: { monthlyBrlCents: cents(f.monthly), perOpportunityBrlCents: cents(f.perOpp), perRunBrlCents: cents(f.perRun), perRunTokens: f.perRunTokens ? Number(f.perRunTokens) : null, alertPct: f.alertPct ? Number(f.alertPct) : null, perProviderBrlCents: { openai: cents(f.openai), anthropic: cents(f.anthropic) } } } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ai-overview'] }); toast({ tone: 'success', message: 'Configuração salva.' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const active = d.models.filter((m) => m.active);
  const setRoute = (activity: string, v: string, fb: boolean) => {
    const [provider, modelId] = v ? v.split('|') as [AiProvider, string] : [null, null];
    const cur = routes.find((r) => r.activity === activity);
    const others = routes.filter((r) => r.activity !== activity);
    if (!fb) setRoutes(provider ? [...others, { activity, provider, modelId: modelId!, fallbackProvider: cur?.fallbackProvider ?? null, fallbackModelId: cur?.fallbackModelId ?? null }] : others);
    else if (cur) setRoutes([...others, { ...cur, fallbackProvider: provider, fallbackModelId: modelId }]);
  };
  return (
    <Section title="Roteamento e limites" hint="Sem regra, o padrão é: GPT econômico para extração e resumos; Claude avançado para cláusulas, comparações e avaliações técnicas. Atingido um limite, só as chamadas de IA param; o resto da Béka continua.">
      <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> IA ligada (desligada, nenhuma chamada é feita)</label>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <FormField label="Câmbio US$ → R$" htmlFor="r-fx" hint="Para calcular o custo em reais"><Input id="r-fx" inputMode="decimal" value={f.usdBrl} onChange={(e) => setF({ ...f, usdBrl: e.target.value })} /></FormField>
        <FormField label="Orçamento mensal (R$)" htmlFor="r-m"><Input id="r-m" inputMode="decimal" value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} /></FormField>
        <FormField label="Alerta em (%)" htmlFor="r-a"><Input id="r-a" inputMode="numeric" value={f.alertPct} onChange={(e) => setF({ ...f, alertPct: e.target.value })} /></FormField>
        <FormField label="Por oportunidade (R$)" htmlFor="r-o"><Input id="r-o" inputMode="decimal" value={f.perOpp} onChange={(e) => setF({ ...f, perOpp: e.target.value })} /></FormField>
        <FormField label="Por execução (R$)" htmlFor="r-e"><Input id="r-e" inputMode="decimal" value={f.perRun} onChange={(e) => setF({ ...f, perRun: e.target.value })} /></FormField>
        <FormField label="Tokens por execução" htmlFor="r-t"><Input id="r-t" inputMode="numeric" value={f.perRunTokens} onChange={(e) => setF({ ...f, perRunTokens: e.target.value })} /></FormField>
        <FormField label="Limite OpenAI no mês (R$)" htmlFor="r-po"><Input id="r-po" inputMode="decimal" value={f.openai} onChange={(e) => setF({ ...f, openai: e.target.value })} /></FormField>
        <FormField label="Limite Anthropic no mês (R$)" htmlFor="r-pa"><Input id="r-pa" inputMode="decimal" value={f.anthropic} onChange={(e) => setF({ ...f, anthropic: e.target.value })} /></FormField>
      </div>
      {active.length > 0 && (
        <div className="mt-4 overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="py-1 pr-3">Atividade</th><th className="pr-3">Modelo preferido</th><th>Fallback</th></tr></thead>
          <tbody>{AI_ACTIVITIES.map(([k, l]) => { const r = routes.find((x) => x.activity === k); return (
            <tr key={k} className="border-t border-line"><td className="py-1.5 pr-3">{l}</td>
              <td className="pr-3"><Select aria-label={`Modelo para ${l}`} value={r ? `${r.provider}|${r.modelId}` : ''} onChange={(e) => setRoute(k, e.target.value, false)}><option value="">Padrão automático</option>{active.map((m) => <option key={m.id} value={`${m.provider}|${m.model_id}`}>{m.label}</option>)}</Select></td>
              <td><Select aria-label={`Fallback para ${l}`} disabled={!r} value={r?.fallbackProvider ? `${r.fallbackProvider}|${r.fallbackModelId}` : ''} onChange={(e) => setRoute(k, e.target.value, true)}><option value="">Automático (outro provedor)</option>{active.map((m) => <option key={m.id} value={`${m.provider}|${m.model_id}`}>{m.label}</option>)}</Select></td></tr>
          ); })}</tbody>
        </table></div>
      )}
      <div className="mt-3"><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Salvar roteamento e limites</Button></div>
    </Section>
  );
}

function Usage({ d }: { d: Overview }) {
  const u = d.usage;
  const k = (l: string, v: string) => <div className="min-w-0 border border-line px-3 py-2"><FitText as="div" min={12} className="num text-lg font-bold text-ink">{v}</FitText><div lang="pt-BR" className="hyphens-auto break-words text-xs text-muted">{l}</div></div>;
  const table = (title: string, rows: Row[]) => rows.length ? (
    <div><h3 className="mb-1 text-xs font-bold uppercase text-muted">{title}</h3><table className="w-full text-sm"><tbody>{rows.map((r) => <tr key={r.key ?? '-'} className="border-t border-line"><td className="py-1 pr-2">{r.key ?? '—'}</td><td className="pr-2 text-right">{num(r.calls)} cham.</td><td className="pr-2 text-right">{num(r.tokens)} tok.</td><td className="text-right">{brl(r.costBrlCents)}</td></tr>)}</tbody></table></div>
  ) : null;
  return (
    <Section title="Consumo do mês" hint="Só execuções reais (testes ficam fora). Custo calculado com o preço vigente na hora de cada chamada.">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {k('custo', brl(u.costBrlCents))}{k('chamadas de IA', num(u.calls))}{k('do cache (sem custo)', num(u.cache))}{k('reaproveitamento', `${u.cacheRate}%`)}{k('tokens', num(u.tokensIn + u.tokensOut))}{k('bloqueadas por limite', num(u.blocked))}{k('falhas', num(u.errors))}
      </div>
      <div className="mt-3 grid gap-4 md:grid-cols-3">{table('Por provedor', u.byProvider)}{table('Por modelo', u.byModel)}{table('Por Skill', u.bySkill)}</div>
    </Section>
  );
}

// ------------------------------------------------------------------ Biblioteca de Skills

function SkillLibrary() {
  const q = useQuery({ queryKey: ['ai-skills'], queryFn: () => api<{ items: SkillRow[] }>('/ai/skills') });
  const [open, setOpen] = useState<string | null>(null);
  const [imp, setImp] = useState(false);
  return (
    <Section title="Biblioteca de Skills" hint="Competências da Béka no padrão aberto Agent Skills (agentskills.io). Importe um SKILL.md ou um .zip baixado de qualquer repositório: fica guardado no RevOps, sem conexão com o GitHub, e só é usado depois de revisado, aprovado e ativado." actions={<Button size="sm" variant="primary" icon={<Upload className="h-4 w-4" />} onClick={() => setImp(true)}>Importar Skill</Button>}>
      {q.isLoading ? <LoadingRows rows={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data!.items.length ? <EmptyState title="Nenhuma Skill" description="Importe a primeira." /> : (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="py-1 pr-3">Skill</th><th className="pr-3">Categoria</th><th className="pr-3">Versão</th><th className="pr-3">Origem</th><th className="pr-3">Status</th><th className="pr-3">Compatibilidade</th><th className="pr-3">Último uso</th><th className="pr-3 text-right">Execuções</th><th className="pr-3 text-right">Tokens</th><th className="text-right">Custo</th></tr></thead>
          <tbody>{q.data!.items.map((s) => (
            <tr key={s.id} className="cursor-pointer border-t border-line hover:bg-surface-2" onClick={() => setOpen(s.id)}>
              <td className="max-w-[340px] py-1.5 pr-3"><b className="text-ink">{s.display_name}</b><div className="truncate text-xs text-muted" title={s.description ?? ''}>{s.description}</div></td>
              <td className="pr-3">{s.category}</td>
              <td className="pr-3">v{s.version ?? '—'}{s.latest_version && s.version && s.latest_version > s.version ? <Chip tone="yellow" className="ml-1">v{s.latest_version} nova</Chip> : null}</td>
              <td className="pr-3">{s.origin === 'bk' ? 'BK' : 'Importada'}</td>
              <td className="pr-3"><Chip tone={STATUS_TONE[s.status]}>{label(SKILL_STATUS, s.status)}</Chip></td>
              <td className="pr-3"><Chip tone={COMPAT_TONE[s.compatibility ?? '']}>{label(COMPATIBILITY, s.compatibility)}</Chip></td>
              <td className="pr-3 text-xs">{s.last_used ? fmtDateTime(s.last_used) : '—'}</td>
              <td className="pr-3 text-right">{num(s.calls)}</td><td className="pr-3 text-right">{num(s.tokens)}</td><td className="text-right">{brl(s.cost_brl_cents)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <ImportModal open={imp} onClose={() => setImp(false)} />
      {open && <SkillDrawer id={open} onClose={() => setOpen(null)} />}
    </Section>
  );
}

type Preview = { dir: string; name: string | null; description: string | null; hash: string; action: 'nova_skill' | 'nova_versao' | 'duplicada'; files: { path: string; size: number; kind: string }[]; validation: { compatibility: string; errors: string[]; warnings: string[] } };
function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [file, setFile] = useState<{ fileName: string; data: string } | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const preview = useMutation({ mutationFn: (f: { fileName: string; data: string }) => api<{ packages: Preview[] }>('/ai/skills/import/preview', { method: 'POST', body: f }), onSuccess: (r) => setSel(r.packages.filter((p) => p.action !== 'duplicada' && p.name).map((p) => p.dir)), onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const run = useMutation({
    mutationFn: () => api<{ results: { dir: string; error?: string; duplicate?: boolean }[] }>('/ai/skills/import', { method: 'POST', body: { ...file!, select: sel } }),
    onSuccess: (r) => { const errs = r.results.filter((x) => x.error); toast({ tone: errs.length ? 'error' : 'success', message: errs.length ? errs.map((e) => `${e.dir}: ${e.error}`).join(' · ') : `${r.results.length} Skill(s) importada(s), aguardando revisão.` }); qc.invalidateQueries({ queryKey: ['ai-skills'] }); close(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const close = () => { setFile(null); setSel([]); preview.reset(); onClose(); };
  const pk = preview.data?.packages ?? [];
  return (
    <Modal open={open} onClose={close} title="Importar Skill" size="lg" footer={<><Button onClick={close}>Cancelar</Button><Button variant="primary" icon={<PackagePlus className="h-4 w-4" />} loading={run.isPending} disabled={!sel.length} onClick={() => run.mutate()}>Importar {sel.length || ''}</Button></>}>
      <p className="mb-3 text-sm text-muted">Aceita um <b>SKILL.md</b> ou um <b>.zip</b> com uma ou várias Skills (até 5 MB). A validação é feita pelo sistema, sem IA. Scripts ficam guardados e bloqueados. Nada é ativado na importação.</p>
      <label className="flex cursor-pointer items-center gap-2 border border-dashed border-line p-4 text-sm text-primary"><Upload className="h-4 w-4" />{file ? file.fileName : 'Escolher arquivo'}
        <input type="file" accept=".md,.zip" className="hidden" onChange={async (e) => { const x = e.target.files?.[0]; if (!x) return; const f = { fileName: x.name, data: await fileB64(x) }; setFile(f); preview.mutate(f); }} /></label>
      {preview.isPending && <LoadingRows rows={2} />}
      {pk.length > 0 && <ul className="mt-3 space-y-2">{pk.map((p) => (
        <li key={p.dir + p.hash} className="border border-line p-3 text-sm">
          <label className="flex items-start gap-2"><input type="checkbox" disabled={p.action === 'duplicada' || !p.name} checked={sel.includes(p.dir)} onChange={(e) => setSel(e.target.checked ? [...sel, p.dir] : sel.filter((x) => x !== p.dir))} />
            <span className="min-w-0 flex-1"><b className="text-ink">{p.name ?? p.dir}</b> <Chip tone={COMPAT_TONE[p.validation.compatibility]}>{label(COMPATIBILITY, p.validation.compatibility)}</Chip> <Chip>{p.action === 'nova_skill' ? 'Nova Skill' : p.action === 'nova_versao' ? 'Nova versão' : 'Já importada'}</Chip>
              <span className="block text-xs text-muted">{p.description}</span>
              <span className="block text-xs text-muted">{p.files.length} arquivo(s): {p.files.map((f) => f.path).join(', ')}</span>
              {p.validation.errors.map((e) => <span key={e} className="block text-xs text-danger">{e}</span>)}
              {p.validation.warnings.map((w) => <span key={w} className="block text-xs text-[#B45309]">{w}</span>)}
            </span></label>
        </li>
      ))}</ul>}
    </Modal>
  );
}

type SkillDetail = {
  skill: { id: string; name: string; displayName: string; category: string; status: string; origin: string; config: Record<string, any> };
  current: { id: string; version: number; hash: string; frontmatter: Record<string, unknown>; body: string; validation: { compatibility: string; errors: string[]; warnings: string[]; scripts: string[] }; compatibility: string; source: string; files: { path: string; size: number; kind: string }[] };
  versions: { id: string; version: number; hash: string; compatibility: string; source: string; createdAt: string }[];
  events: { id: string; action: string; fromStatus: string | null; toStatus: string | null; note: string | null; createdAt: string; actorName: string | null }[];
  runs: { id: string; mode: string; status: string; provider: string | null; modelId: string | null; inputTokens: number; outputTokens: number; costBrlCents: number | null; durationMs: number; error: string | null; createdAt: string }[];
  transitions: string[];
};
const ACTION_LABEL: Record<string, string> = { aguardando_revisao: 'Enviar para revisão', em_configuracao: 'Configurar', em_teste: 'Colocar em teste', aprovada: 'Aprovar', ativa: 'Ativar', inativa: 'Desativar', incompativel: 'Marcar incompatível', arquivada: 'Arquivar' };

function SkillDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['ai-skill', id], queryFn: () => api<SkillDetail>(`/ai/skills/${id}`) });
  const ov = useQuery({ queryKey: ['ai-overview'], queryFn: () => api<Overview>('/ai/overview') });
  const inv = () => { qc.invalidateQueries({ queryKey: ['ai-skill', id] }); qc.invalidateQueries({ queryKey: ['ai-skills'] }); };
  const status = useMutation({ mutationFn: (to: string) => api(`/ai/skills/${id}/status`, { method: 'POST', body: { to } }), onSuccess: inv, onError: (e) => toast({ tone: 'error', message: errMsg(e) }) });
  const useVer = useMutation({ mutationFn: (versionId: string) => api(`/ai/skills/${id}/use-version`, { method: 'POST', body: { versionId } }), onSuccess: () => { inv(); toast({ tone: 'success', message: 'Versão trocada. A Skill volta para revisão.' }); } });
  const [viewing, setViewing] = useState<{ path: string; text: string | null } | null>(null);
  const [tab, setTab] = useState<'instrucoes' | 'config' | 'teste' | 'historico'>('instrucoes');
  const d = q.data;
  const openFile = async (path: string) => { const r = await api<{ path: string; text: string | null }>(`/ai/skills/${id}/versions/${d!.current.id}/file?path=${encodeURIComponent(path)}`); setViewing(r); };
  return (
    <Drawer open onClose={onClose} title={d?.skill.displayName ?? 'Skill'} width="lg">
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !d ? <LoadingRows rows={6} /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={STATUS_TONE[d.skill.status]}>{label(SKILL_STATUS, d.skill.status)}</Chip><Chip tone={COMPAT_TONE[d.current.compatibility]}>{label(COMPATIBILITY, d.current.compatibility)}</Chip>
            <span className="text-xs text-muted">{d.skill.name} · v{d.current.version} · {d.skill.origin === 'bk' ? 'BK' : d.current.source} · hash {d.current.hash.slice(0, 10)}</span>
            <a className="ml-auto" href={`/api/v1/ai/skills/${id}/export`}><Button size="sm" variant="ghost" icon={<Download className="h-4 w-4" />}>Baixar .zip</Button></a>
          </div>
          <div className="flex flex-wrap gap-2">{d.transitions.map((t) => <Button key={t} size="sm" variant={t === 'ativa' || t === 'aprovada' ? 'primary' : t === 'arquivada' ? 'ghost' : 'secondary'} loading={status.isPending && status.variables === t} onClick={() => status.mutate(t)}>{ACTION_LABEL[t] ?? t}</Button>)}</div>
          {(d.current.validation.errors.length > 0 || d.current.validation.warnings.length > 0) && <Notice tone="warning">{[...d.current.validation.errors, ...d.current.validation.warnings].join(' ')}</Notice>}
          <div className="flex gap-1 border-b border-line" role="tablist">{([['instrucoes', 'Instruções e arquivos'], ['config', 'Configuração'], ['teste', 'Testar'], ['historico', 'Versões e execuções']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={clsx('px-3 py-2 text-sm font-semibold', tab === k ? 'border-b-2 border-primary text-ink' : 'text-muted')} onClick={() => setTab(k)}>{l}</button>)}</div>
          {tab === 'instrucoes' && <>
            <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap border border-line bg-surface-2 p-3 text-xs">{d.current.body}</pre>
            <ul className="text-sm">{d.current.files.map((f) => <li key={f.path} className="flex items-center gap-2 border-t border-line py-1"><FileText className="h-4 w-4 text-muted" /><button className="text-primary hover:underline" onClick={() => openFile(f.path)}>{f.path}</button><span className="text-xs text-muted">{f.kind} · {Math.max(1, Math.round(f.size / 1024))} KB</span>{f.kind === 'script' && <Chip tone="red">bloqueado</Chip>}</li>)}</ul>
            {viewing && <div><div className="mb-1 flex items-center text-xs font-bold">{viewing.path}<button className="ml-auto text-muted" onClick={() => setViewing(null)}>fechar</button></div><pre className="max-h-[300px] overflow-auto whitespace-pre-wrap border border-line p-2 text-xs">{viewing.text ?? '(arquivo binário)'}</pre></div>}
          </>}
          {tab === 'config' && <SkillConfig d={d} ov={ov.data} onSaved={inv} />}
          {tab === 'teste' && <SkillTest d={d} ov={ov.data} onDone={inv} />}
          {tab === 'historico' && <>
            <h3 className="text-sm font-bold">Versões</h3>
            <ul className="text-sm">{d.versions.map((v) => <li key={v.id} className="flex flex-wrap items-center gap-2 border-t border-line py-1"><b>v{v.version}</b><Chip tone={COMPAT_TONE[v.compatibility]}>{label(COMPATIBILITY, v.compatibility)}</Chip><span className="text-xs text-muted">{v.source} · {fmtDateTime(v.createdAt)} · {v.hash.slice(0, 10)}</span>{v.id === d.current.id ? <Chip tone="blue" className="ml-auto">em uso</Chip> : <Button size="sm" variant="ghost" className="ml-auto" loading={useVer.isPending} onClick={() => useVer.mutate(v.id)}>Usar esta versão</Button>}</li>)}</ul>
            <h3 className="text-sm font-bold">Execuções</h3>
            {!d.runs.length ? <p className="text-sm text-muted">Nenhuma execução.</p> : <table className="w-full text-xs"><tbody>{d.runs.map((r) => <tr key={r.id} className="border-t border-line"><td className="py-1 pr-2">{fmtDateTime(r.createdAt)}</td><td className="pr-2">{r.mode}</td><td className="pr-2">{r.status}</td><td className="pr-2">{r.modelId ?? '—'}</td><td className="pr-2 text-right">{num(r.inputTokens + r.outputTokens)} tok.</td><td className="pr-2 text-right">{brl(r.costBrlCents)}</td><td className="text-danger">{r.error}</td></tr>)}</tbody></table>}
            <h3 className="text-sm font-bold">Histórico</h3>
            <ul className="text-xs">{d.events.map((e) => <li key={e.id} className="border-t border-line py-1">{fmtDateTime(e.createdAt)} · {e.actorName ?? 'Sistema'} · {e.action}{e.toStatus ? ` → ${label(SKILL_STATUS, e.toStatus)}` : ''}{e.note ? ` · ${e.note}` : ''}</li>)}</ul>
          </>}
        </div>
      )}
    </Drawer>
  );
}

function SkillConfig({ d, ov, onSaved }: { d: SkillDetail; ov?: Overview; onSaved: () => void }) {
  const toast = useToast();
  const c = d.skill.config;
  const [f, setF] = useState({
    displayName: d.skill.displayName, category: d.skill.category, activity: c.activity ?? 'interpretacao_simples', auto: !!c.auto, triggers: (c.triggers ?? []).join(', '), stages: (c.stages ?? []).join(', '), priority: c.priority ?? 5,
    model: c.provider && c.modelId ? `${c.provider}|${c.modelId}` : '', fallback: c.fallbackProvider && c.fallbackModelId ? `${c.fallbackProvider}|${c.fallbackModelId}` : '',
    maxTokens: c.maxTokens ?? 2000, costLimit: c.costLimitBrlCents != null ? String(c.costLimitBrlCents / 100) : '', timeoutMs: c.timeoutMs ?? 60000, maxRetries: c.maxRetries ?? 1,
    tools: (c.tools ?? []) as string[], humanApproval: c.humanApproval ?? true, cache: c.cache ?? 'documento', dependsOn: (c.dependsOn ?? []).join(', '),
  });
  const requested = useMemo(() => { const t = d.current.frontmatter['allowed-tools']; return Array.isArray(t) ? t as string[] : typeof t === 'string' ? t.split(/[\s,]+/) : []; }, [d]);
  const split = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
  const pm = (v: string) => (v ? v.split('|') : [null, null]);
  const save = useMutation({
    mutationFn: () => api(`/ai/skills/${d.skill.id}/config`, { method: 'PUT', body: {
      displayName: f.displayName, category: f.category, activity: f.activity, auto: f.auto, triggers: split(f.triggers), stages: split(f.stages), priority: Number(f.priority),
      provider: pm(f.model)[0], modelId: pm(f.model)[1], fallbackProvider: pm(f.fallback)[0], fallbackModelId: pm(f.fallback)[1],
      maxTokens: Number(f.maxTokens), costLimitBrlCents: f.costLimit ? Math.round(Number(f.costLimit.replace(',', '.')) * 100) : null, timeoutMs: Number(f.timeoutMs), maxRetries: Number(f.maxRetries),
      tools: f.tools, humanApproval: f.humanApproval, cache: f.cache, dependsOn: split(f.dependsOn),
    } }),
    onSuccess: () => { onSaved(); toast({ tone: 'success', message: 'Configuração salva.' }); }, onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const models = ov?.models.filter((m) => m.active) ?? [];
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">A configuração fica separada dos arquivos da Skill. As ferramentas são autorizadas aqui pelo administrador: o que a Skill pede no frontmatter é só um pedido.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Nome de exibição" htmlFor="c-n"><Input id="c-n" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></FormField>
        <FormField label="Categoria" htmlFor="c-c"><Input id="c-c" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></FormField>
        <FormField label="Tipo de atividade (define o modelo)" htmlFor="c-a"><Select id="c-a" value={f.activity} onChange={(e) => setF({ ...f, activity: e.target.value })}>{AI_ACTIVITIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></FormField>
        <FormField label="Prioridade (1 a 10)" htmlFor="c-p"><Input id="c-p" type="number" min={1} max={10} value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })} /></FormField>
        <FormField label="Gatilhos (separe por vírgula)" htmlFor="c-g"><Input id="c-g" value={f.triggers} onChange={(e) => setF({ ...f, triggers: e.target.value })} /></FormField>
        <FormField label="Etapas aplicáveis" htmlFor="c-e"><Input id="c-e" value={f.stages} onChange={(e) => setF({ ...f, stages: e.target.value })} /></FormField>
        <FormField label="Modelo preferencial" htmlFor="c-m"><Select id="c-m" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}><option value="">Pelo roteamento</option>{models.map((m) => <option key={m.id} value={`${m.provider}|${m.model_id}`}>{m.label}</option>)}</Select></FormField>
        <FormField label="Modelo de fallback" htmlFor="c-f"><Select id="c-f" value={f.fallback} onChange={(e) => setF({ ...f, fallback: e.target.value })}><option value="">Pelo roteamento</option>{models.map((m) => <option key={m.id} value={`${m.provider}|${m.model_id}`}>{m.label}</option>)}</Select></FormField>
        <FormField label="Limite de tokens de resposta" htmlFor="c-t"><Input id="c-t" type="number" value={f.maxTokens} onChange={(e) => setF({ ...f, maxTokens: Number(e.target.value) })} /></FormField>
        <FormField label="Limite por execução (R$)" htmlFor="c-l"><Input id="c-l" inputMode="decimal" value={f.costLimit} onChange={(e) => setF({ ...f, costLimit: e.target.value })} /></FormField>
        <FormField label="Tempo máximo (ms)" htmlFor="c-to"><Input id="c-to" type="number" value={f.timeoutMs} onChange={(e) => setF({ ...f, timeoutMs: Number(e.target.value) })} /></FormField>
        <FormField label="Tentativas extras (0 a 3)" htmlFor="c-r"><Input id="c-r" type="number" min={0} max={3} value={f.maxRetries} onChange={(e) => setF({ ...f, maxRetries: Number(e.target.value) })} /></FormField>
        <FormField label="Cache" htmlFor="c-ca"><Select id="c-ca" value={f.cache} onChange={(e) => setF({ ...f, cache: e.target.value })}><option value="documento">Por documento (reaproveita entre oportunidades)</option><option value="oportunidade">Por oportunidade</option><option value="nenhum">Sem cache</option></Select></FormField>
        <FormField label="Depende das Skills" htmlFor="c-d"><Input id="c-d" value={f.dependsOn} onChange={(e) => setF({ ...f, dependsOn: e.target.value })} /></FormField>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.auto} onChange={(e) => setF({ ...f, auto: e.target.checked })} /> Execução automática pelos gatilhos</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.humanApproval} onChange={(e) => setF({ ...f, humanApproval: e.target.checked })} /> Resultado exige validação humana</label>
      <fieldset><legend className="mb-1 text-sm font-bold">Ferramentas autorizadas</legend>
        <div className="grid gap-1 sm:grid-cols-2">{(ov?.tools ?? []).map(([k, l, kind]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.tools.includes(k)} onChange={(e) => setF({ ...f, tools: e.target.checked ? [...f.tools, k] : f.tools.filter((x) => x !== k) })} />{l} <span className="text-xs text-muted">({kind}){requested.includes(k) ? ' · pedida pela Skill' : ''}</span></label>)}</div>
      </fieldset>
      <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Salvar configuração</Button>
    </div>
  );
}

function SkillTest({ d, ov, onDone }: { d: SkillDetail; ov?: Overview; onDone: () => void }) {
  const models = ov?.models.filter((m) => m.active) ?? [];
  const [picked, setModel] = useState('');
  const model = picked || (models[0] ? `${models[0].provider}|${models[0].model_id}` : '');
  const [input, setInput] = useState('');
  const [refs, setRefs] = useState<string[]>([]);
  const [opp, setOpp] = useState('');
  const run = useMutation({
    mutationFn: () => api<{ ok: boolean; message?: string; json?: unknown; text?: string; usage?: { input: number; output: number; cacheRead: number }; costBrlCents?: number | null; durationMs?: number; provider?: string; modelId?: string; references?: string[]; escalation?: string | null }>(`/ai/skills/${d.skill.id}/test`, { method: 'POST', body: { provider: model.split('|')[0], modelId: model.split('|')[1], input, references: refs, opportunityId: opp.trim() || null } }),
    onSettled: onDone,
  });
  const r = run.data;
  const refFiles = d.current.files.filter((f) => f.kind === 'reference');
  return (
    <div className="space-y-3">
      <Notice tone="info">Modo simulação: nada é gravado na oportunidade nem fora dela. Só o consumo do teste fica registrado (fora do custo do mês).</Notice>
      {!models.length ? <p className="text-sm text-danger">Cadastre um modelo ativo para testar.</p> : (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Modelo" htmlFor="t-m"><Select id="t-m" value={model} onChange={(e) => setModel(e.target.value)}>{models.map((m) => <option key={m.id} value={`${m.provider}|${m.model_id}`}>{m.label} ({AI_PROVIDER_LABELS[m.provider]})</option>)}</Select></FormField>
          <FormField label="Oportunidade de licitação (opcional, ID)" htmlFor="t-o"><Input id="t-o" value={opp} onChange={(e) => setOpp(e.target.value)} placeholder="Cole o ID para usar os dados do CRM" /></FormField>
        </div>
      )}
      {refFiles.length > 0 && <fieldset><legend className="text-sm font-bold">Referências a carregar</legend>{refFiles.map((f) => <label key={f.path} className="mr-3 inline-flex items-center gap-1 text-sm"><input type="checkbox" checked={refs.includes(f.path)} onChange={(e) => setRefs(e.target.checked ? [...refs, f.path] : refs.filter((x) => x !== f.path))} />{f.path}</label>)}</fieldset>}
      <FormField label="Texto de entrada (ex.: trecho do edital)" htmlFor="t-i"><Textarea id="t-i" rows={8} value={input} onChange={(e) => setInput(e.target.value)} /></FormField>
      <Button variant="primary" icon={<FlaskConical className="h-4 w-4" />} loading={run.isPending} disabled={!input.trim() || !model} onClick={() => run.mutate()}>Executar teste</Button>
      {run.isError && <p className="text-sm text-danger">{errMsg(run.error)}</p>}
      {r && (r.ok ? (
        <div className="space-y-2 border border-line p-3 text-sm">
          <div className="flex flex-wrap gap-3 text-xs text-muted"><span>{r.provider} · {r.modelId}</span><span>{num(r.usage!.input)} tokens de entrada ({num(r.usage!.cacheRead)} em cache)</span><span>{num(r.usage!.output)} de saída</span><span>{brl(r.costBrlCents)}</span><span>{r.durationMs} ms</span>{r.references?.length ? <span>Referências: {r.references.join(', ')}</span> : null}{r.escalation && <span>{r.escalation}</span>}</div>
          <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap bg-surface-2 p-2 text-xs">{r.json ? JSON.stringify(r.json, null, 2) : r.text}</pre>
          <p className="text-xs text-muted">Ações que seriam realizadas: nenhuma (simulação).</p>
        </div>
      ) : <Notice tone="warning">{r.message}</Notice>)}
    </div>
  );
}
