/**
 * Playbook ABM BKT: simulações didáticas dos capítulos (seção 7 da especificação).
 * Tudo é fictício e fica na tela: não grava, não envia mensagens e não chama nada externo.
 * Movimento curto (180–400 ms), só quando a pessoa avança, e desligado com "reduzir movimento".
 */
import { useMemo, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { Check, ChevronRight, RotateCcw } from 'lucide-react';
import {
  ABM_WIDGET_LABELS, CHANNEL_GROUPS, CHANNEL_MATRIX, CLASS_INFO, PLAY_MODELS, PLAY_RESULT_LABELS, SIM_IPC_CRITERIA, SIM_ROLES, SIM_TIER_BANDS, STRATEGIC_CLASSES, TIER_INFO,
  evaluatePlay, playReturn, simIpc, type AbmWidget, type PlayResult, type SimIpcKey, type SimTier, type StrategicClass,
} from '@isp/domain';
import { Button, Input } from '../../../components/ui/primitives';

const MOVE = 'transition-all duration-300 ease-out motion-reduce:transition-none';
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

export default function AbmInteractive({ widget, title }: { widget: AbmWidget; title?: string }) {
  const body: Record<AbmWidget, ReactNode> = { funil: <Funnel />, piramide: <Pyramid />, score: <Score />, stakeholders: <Roles />, canais: <Channels />, plays: <Plays />, canvas: <Canvas />, orcamento: <Budget /> };
  return (
    <section aria-label={title || ABM_WIDGET_LABELS[widget]} className="border border-line bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-navy px-4 py-2.5 text-white">
        <h3 className="font-display text-sm font-bold uppercase tracking-wide">{title || ABM_WIDGET_LABELS[widget]}</h3>
        <span className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Simulação · dados fictícios</span>
      </header>
      <div className="p-4">{body[widget]}</div>
    </section>
  );
}

function Seg<T extends string | number>({ label, value, options, onChange }: { label: string; value: T | null; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
  return <div role="radiogroup" aria-label={label} className="flex flex-wrap">{options.map((o) => (
    <button key={String(o.v)} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)}
      className={clsx('min-h-9 border px-3 text-sm font-semibold -ml-px first:ml-0', MOVE, value === o.v ? 'z-10 border-primary bg-primary text-white' : 'border-line bg-surface text-ink hover:bg-surface-2')}>{o.l}</button>
  ))}</div>;
}
const Note = ({ children }: { children: ReactNode }) => <p className="mt-3 border-l-2 border-primary bg-primary-soft px-3 py-2 text-xs text-primary-text">{children}</p>;

// ------------------------------------------------------------------ 1. ABM na BKT
function Funnel() {
  const [mode, setMode] = useState<'leads' | 'abm'>('leads'), [step, setStep] = useState(0);
  const teams = ['Marketing', 'Comercial', 'Pré-Vendas e Produto', 'Sucesso do Cliente'];
  return <div>
    <Seg label="Modelo" value={mode} onChange={(v) => { setMode(v); setStep(0); }} options={[{ v: 'leads', l: 'Funil de leads tradicional' }, { v: 'abm', l: 'ABM: contas selecionadas' }]} />
    {mode === 'leads' ? (
      <div className="mt-4 space-y-1.5" aria-live="polite">
        {[['1.000 leads', 100], ['120 qualificados', 70], ['30 oportunidades', 45], ['5 negócios', 22]].map(([l, w]) => <div key={l} className="mx-auto bg-surface-2 py-2 text-center text-sm font-semibold text-ink" style={{ width: `${w}%` }}>{l}</div>)}
        <Note>No funil, a unidade é o lead: volume alto, cada área trabalha numa etapa e quase tudo se perde no caminho.</Note>
      </div>
    ) : (
      <div className="mt-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {teams.map((t, i) => <div key={t} className={clsx('border px-3 py-2 text-center text-sm font-semibold', MOVE, i < step ? 'border-primary bg-primary text-white' : 'border-dashed border-line text-muted opacity-60')}>{t}</div>)}
        </div>
        <div className="mx-auto mt-3 max-w-sm border-2 border-navy px-4 py-3 text-center"><p className="font-display font-bold text-ink">Conta-alvo</p><p className="text-xs text-muted">Prefeitura fictícia · Tier 2</p></div>
        <p className="mt-3 text-sm text-text" aria-live="polite">{step === 0 ? 'Na ABM a unidade é a conta. Avance para ver as áreas entrando na mesma conta.' : step < 4 ? `${teams[step - 1]} entra com o seu papel na mesma conta.` : 'As quatro áreas coordenadas na mesma conta: é isso que gera evolução comercial.'}</p>
        <div className="mt-3 flex gap-2"><Button size="sm" variant="primary" disabled={step >= 4} onClick={() => setStep(step + 1)}>Avançar <ChevronRight size={14} aria-hidden /></Button><Button size="sm" variant="ghost" onClick={() => setStep(0)}><RotateCcw size={14} aria-hidden /> Recomeçar</Button></div>
      </div>
    )}
  </div>;
}

// ------------------------------------------------------------------ 2. Pirâmide
const SAMPLE = [
  { n: 'Prefeitura Alfa', s: 92, c: 'Reputação' }, { n: 'Indústria Beta', s: 85, c: 'Expansão' }, { n: 'Hospital Gama', s: 74, c: 'Potencial' }, { n: 'Secretaria Delta', s: 66, c: 'Potencial' },
  { n: 'Varejo Épsilon', s: 58, c: 'Aposta Estratégica' }, { n: 'Prefeitura Zeta', s: 52, c: 'Potencial' }, { n: 'Clínica Eta', s: 44, c: 'Expansão' }, { n: 'Escola Teta', s: 38, c: 'Reputação' }, { n: 'Cooperativa Iota', s: 31, c: 'Potencial' },
] as const;
const tierOf = (s: number): SimTier => (s >= SIM_TIER_BANDS.tier1From ? 1 : s >= SIM_TIER_BANDS.tier2From ? 2 : 3);
function Pyramid() {
  const [sel, setSel] = useState<string[]>([]), [built, setBuilt] = useState(false);
  const chosen = SAMPLE.filter((a) => sel.includes(a.n)).sort((a, b) => b.s - a.s);
  const flip = (n: string) => { setBuilt(false); setSel(sel.includes(n) ? sel.filter((x) => x !== n) : [...sel, n]); };
  return <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
    <fieldset><legend className="text-sm font-semibold text-ink">1. Escolha as contas-alvo do trimestre</legend>
      <ul className="mt-2 divide-y divide-line border border-line">{SAMPLE.map((a) => <li key={a.n}><label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-surface-2"><input type="checkbox" checked={sel.includes(a.n)} onChange={() => flip(a.n)} /><span className="flex-1 text-ink">{a.n}</span><span className="text-xs text-muted">{a.c}</span><span className="num w-8 text-right font-semibold">{a.s}</span></label></li>)}</ul>
      <Button className="mt-3" size="sm" variant="primary" disabled={!sel.length} onClick={() => setBuilt(true)}>2. Montar a pirâmide</Button>
    </fieldset>
    <div aria-live="polite">
      {([1, 2, 3] as SimTier[]).map((t) => {
        const row = built ? chosen.filter((a) => tierOf(a.s) === t) : [];
        return <div key={t} className="mx-auto mb-2" style={{ width: `${55 + (t - 1) * 22}%` }}>
          <div className={clsx('px-3 py-2 text-center text-white', t === 1 ? 'bg-navy' : t === 2 ? 'bg-primary' : 'bg-primary/75')}>
            <p className="text-xs font-bold uppercase tracking-wide">{TIER_INFO[t].name} · {TIER_INFO[t].mode} <span className="num">({row.length})</span></p>
            <div className="mt-1 flex flex-wrap justify-center gap-1">{row.map((a, i) => <span key={a.n} className={clsx('bg-white/15 px-1.5 py-0.5 text-[11px]', MOVE)} style={{ transitionDelay: `${i * 60}ms` }}>{a.n} · {a.s}</span>)}</div>
          </div>
        </div>;
      })}
      <Note>A pirâmide mostra só as contas escolhidas para o trimestre, já no Tier da categorização do CRM e ordenadas pelo score. As faixas aqui são de exemplo ({SIM_TIER_BANDS.tier1From}+ e {SIM_TIER_BANDS.tier2From}+); as oficiais são definidas pela gestão. Na operação, as contagens são as reais.</Note>
    </div>
  </div>;
}

// ------------------------------------------------------------------ 3. Score IPC e classe
function Score() {
  const [lv, setLv] = useState<Partial<Record<SimIpcKey, 0 | 1 | 2>>>({ tamanho: 1, potencial: 1, segmento: 2, criticidade: 2, tempo: 1, relacionamento: 1, maturidade: 1 });
  const [cls, setCls] = useState<StrategicClass>('Potencial');
  const r = simIpc(lv), pct = Math.round(((r.total - r.min) / (r.max - r.min)) * 100);
  return <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
    <div className="space-y-3">{SIM_IPC_CRITERIA.map((c) => <div key={c.key}><p className="mb-1 text-sm font-semibold text-ink">{c.label}</p><Seg label={c.label} value={lv[c.key] ?? null} onChange={(v) => setLv({ ...lv, [c.key]: v })} options={c.levels.map((l, i) => ({ v: i as 0 | 1 | 2, l: `${l} · ${c.points[i]}` }))} /></div>)}</div>
    <div>
      <div className="border border-line p-4" aria-live="polite">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Score IPC</p>
        <p className="font-display text-4xl font-bold text-ink"><span className="num">{r.total}</span><span className="text-lg text-muted"> / 110</span></p>
        <div className="mt-2 h-2 bg-surface-2"><div className={clsx('h-2 bg-primary', MOVE)} style={{ width: `${pct}%` }} /></div>
        {r.tier && <p className="mt-3 text-sm"><b className="text-ink">{TIER_INFO[r.tier].name} · {TIER_INFO[r.tier].mode}</b> <span className="text-muted">(faixa de exemplo)</span><br /><span className="text-text">{TIER_INFO[r.tier].how}</span></p>}
      </div>
      <p className="mb-1 mt-4 text-sm font-semibold text-ink">Classe estratégica (tag do CRM)</p>
      <Seg label="Classe estratégica" value={cls} onChange={setCls} options={STRATEGIC_CLASSES.map((c) => ({ v: c, l: c }))} />
      <dl className="mt-3 space-y-2 text-sm" aria-live="polite">
        <div><dt className="text-xs text-muted">Finalidade</dt><dd className="text-ink">{CLASS_INFO[cls].purpose}</dd></div>
        <div><dt className="text-xs text-muted">Ativação típica</dt><dd className="text-ink">{CLASS_INFO[cls].activation}</dd></div>
        <div><dt className="text-xs text-muted">KPI principal</dt><dd className="text-ink">{CLASS_INFO[cls].kpi}</dd></div>
      </dl>
      <Note>Mudar a classe muda a finalidade da play, não o score: ele continua {r.total}. Na operação, score e classe vêm do CRM e não são editados no ABM.</Note>
    </div>
  </div>;
}

// ------------------------------------------------------------------ 4. Stakeholders
function Roles() {
  const [k, setK] = useState<string>(SIM_ROLES[0]!.key);
  const r = SIM_ROLES.find((x) => x.key === k)!;
  return <div>
    <Seg label="Função na conta" value={k} onChange={setK} options={SIM_ROLES.map((x) => ({ v: x.key, l: x.label }))} />
    <div key={k} className="mt-4 grid gap-3 sm:grid-cols-3 motion-safe:animate-[abmIn_240ms_ease-out]" aria-live="polite">
      {[['Mensagem', `“${r.message}”`], ['Prova', r.proof], ['Canal', r.channel]].map(([h, t]) => <div key={h} className="border border-line p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted">{h}</p><p className="mt-1 text-sm text-ink">{t}</p></div>)}
    </div>
    <Note>Em B2G, só material educacional pelos canais oficiais: nunca prometer contratação nem buscar acesso privilegiado. Um contato pode ter mais de uma função.</Note>
  </div>;
}

// ------------------------------------------------------------------ 5. Canais
function Channels() {
  const [step, setStep] = useState(0), [tier, setTier] = useState<1 | 2 | 3>(1), [g, setG] = useState<string | null>(null);
  const flow = [['Post no LinkedIn', 'Canal próprio: chama atenção para o problema.'], ['Artigo técnico', 'Ativação: aprofunda e prova autoridade.'], ['Sequência da play', 'Post → artigo → convite para webinar → reunião de diagnóstico, para as contas-alvo.']];
  const tone = (p: string) => (p === 'Alta' ? 'bg-primary text-white' : p === 'Média' ? 'bg-primary-soft text-primary-text' : 'bg-surface-2 text-muted');
  return <div className="space-y-5">
    <div>
      <div className="flex flex-wrap items-stretch gap-2">{flow.map(([t, d], i) => <div key={t} className={clsx('flex-1 border p-3', MOVE, i <= step ? 'border-primary' : 'border-dashed border-line opacity-50')}><p className="font-semibold text-ink">{i + 1}. {t}</p><p className="mt-1 text-xs text-muted">{d}</p></div>)}</div>
      <div className="mt-2 flex gap-2"><Button size="sm" variant="primary" disabled={step >= 2} onClick={() => setStep(step + 1)}>Avançar <ChevronRight size={14} aria-hidden /></Button><Button size="sm" variant="ghost" onClick={() => setStep(0)}><RotateCcw size={14} aria-hidden /> Recomeçar</Button></div>
      <Note>Canal é o meio; ativação é a ação nesse meio; play é a sequência de ativações com objetivo, conta e resultado.</Note>
    </div>
    <div>
      <p className="mb-1 text-sm font-semibold text-ink">Matriz de prioridade sugerida</p>
      <Seg label="Tier" value={tier} onChange={setTier} options={[1, 2, 3].map((t) => ({ v: t as 1 | 2 | 3, l: `${TIER_INFO[t as SimTier].name} · ${TIER_INFO[t as SimTier].mode}` }))} />
      <div className="mt-2 grid gap-1.5 sm:grid-cols-5">{CHANNEL_GROUPS.map((x) => { const p = CHANNEL_MATRIX[x.key][tier - 1] ?? 'Seletiva'; return (
        <button key={x.key} type="button" aria-pressed={g === x.key} onClick={() => setG(g === x.key ? null : x.key)} className={clsx('px-3 py-2 text-left', MOVE, tone(p), g === x.key && 'ring-2 ring-navy ring-offset-1')}><span className="block text-sm font-bold">{x.label}</span><span className="text-xs">{p}</span></button>
      ); })}</div>
      {g && (() => { const x = CHANNEL_GROUPS.find((y) => y.key === g)!; return <p className="mt-2 text-sm text-text" aria-live="polite"><b className="text-ink">{x.label}:</b> {x.channels}. Finalidade: {x.purpose.toLowerCase()}.</p>; })()}
      <Note>A matriz é editável na operação e não obriga canal nenhum. Plataforma externa só com configuração e autorização.</Note>
    </div>
  </div>;
}

// ------------------------------------------------------------------ 6. Plays B2G e B2B
const PHASES = ['Tarefa', 'Entrega', 'Resposta', 'Decisão'] as const;
function Plays() {
  const [key, setKey] = useState(PLAY_MODELS[0]!.key), [at, setAt] = useState(0);
  const m = PLAY_MODELS.find((x) => x.key === key)!;
  return <div>
    <Seg label="Modelo de play" value={key} onChange={(v) => { setKey(v as string); setAt(0); }} options={PLAY_MODELS.map((x) => ({ v: x.key, l: `${x.market} · ${x.title}` }))} />
    <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
      <p><span className="text-xs text-muted">Tier e classe</span><br /><b className="text-ink">{TIER_INFO[m.tier].name} · {TIER_INFO[m.tier].mode}</b> · {m.classes.join(' ou ')}</p>
      <p className="sm:col-span-2"><span className="text-xs text-muted">Objetivo</span><br /><span className="text-ink">{m.objective}</span></p>
    </div>
    <ol className="mt-4 grid gap-2 sm:grid-cols-4">{m.steps.map((s, i) => (
      <li key={s.when} className={clsx('border p-3', MOVE, i < at ? 'border-success bg-success-soft' : i === at ? 'border-primary' : 'border-line opacity-60')}>
        <p className="text-xs font-bold uppercase tracking-wide text-muted">{s.when}</p><p className="mt-0.5 text-xs font-semibold text-primary-text">{s.who}</p><p className="mt-1 text-sm text-ink">{s.what}</p>
        <p className="mt-2 flex items-center gap-1 text-xs font-semibold">{i < at ? <><Check size={13} aria-hidden className="text-success-text" /> <span className="text-success-text">{PHASES[i]} concluída</span></> : i === at ? <span className="text-primary-text">{PHASES[i]} em andamento</span> : <span className="text-muted">A seguir</span>}</p>
      </li>
    ))}</ol>
    <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="primary" disabled={at >= 4} onClick={() => setAt(at + 1)}>Avançar etapa <ChevronRight size={14} aria-hidden /></Button><Button size="sm" variant="ghost" onClick={() => setAt(0)}><RotateCcw size={14} aria-hidden /> Recomeçar</Button></div>
    <p className="mt-3 text-sm" aria-live="polite"><b className="text-ink">Meta proposta:</b> {m.goal}{at >= 4 && ' Execução concluída: agora a play entra em avaliação do resultado.'}</p>
    <Note>{m.caution} Modelo ilustrativo: na operação, a play é criada em rascunho a partir dele somente com confirmação e permissão.</Note>
  </div>;
}

// ------------------------------------------------------------------ 7. Canvas e avaliação simulada
const RESULT_TONE: Record<PlayResult, string> = { bem_sucedida: 'bg-success-soft text-success-text', parcial: 'bg-warning-soft text-warning-text', sem_sucesso: 'bg-danger-soft text-danger-text', em_avaliacao: 'bg-surface-2 text-ink', cancelada: 'bg-surface-2 text-muted' };
function Canvas() {
  const fields = ['Conta', 'Objetivo', 'Problema', 'Stakeholders', 'Mensagem', 'Canais', 'Sequência', 'Métrica (KPI principal)', 'Dono', 'Estimativa e referência orçamentária', 'Meta e prazo', 'Evidência exigida'] as const;
  const [c, setC] = useState<Record<string, string>>({ Conta: 'Prefeitura fictícia', Objetivo: 'Mapear demandas de videomonitoramento', 'Métrica (KPI principal)': 'Demandas qualificadas', 'Meta e prazo': '2 até 31/03/2027', 'Evidência exigida': 'Registro no CRM' });
  const [e, setE] = useState({ requiredDone: 10, requiredActive: 10, engagedAccounts: 4, targetAccounts: 5, baseline: 0, target: 2, realized: 2 as number | null, evidenceValidated: true, windowOpen: false });
  const r = evaluatePlay(e), [copied, setCopied] = useState(false);
  const text = useMemo(() => ['Canvas da play (rascunho, não aprovado)', ...fields.map((f) => `${f}: ${c[f]?.trim() || '—'}`)].join('\n'), [c]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { setCopied(false); } };
  const num = (k: keyof typeof e, label: string) => <label className="text-xs text-muted">{label}<Input type="number" min={0} value={e[k] === null ? '' : String(e[k])} onChange={(x) => setE({ ...e, [k]: x.target.value === '' ? (k === 'realized' ? null : 0) : Number(x.target.value) })} /></label>;
  return <div className="grid gap-5 lg:grid-cols-2">
    <div>
      <p className="text-sm font-semibold text-ink">Canvas</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{fields.map((f) => <label key={f} className="text-xs text-muted">{f}<Input value={c[f] ?? ''} onChange={(x) => setC({ ...c, [f]: x.target.value })} /></label>)}</div>
      <Button className="mt-3" size="sm" onClick={copy}>{copied ? 'Resumo copiado' : 'Copiar resumo'}</Button>
      <Note>O canvas fica só aqui. Metas nunca são tidas como aprovadas: na operação, a play é aprovada com dono, prazo e critério mensurável validado.</Note>
    </div>
    <div>
      <p className="text-sm font-semibold text-ink">Avaliação simulada</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{num('requiredDone', 'Ações concluídas')}{num('requiredActive', 'Ações obrigatórias')}{num('engagedAccounts', 'Contas engajadas')}{num('targetAccounts', 'Contas-alvo')}{num('baseline', 'Linha de base')}{num('target', 'Meta')}{num('realized', 'Realizado (vazio = sem dado)')}</div>
      <div className="mt-2 flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={e.evidenceValidated} onChange={(x) => setE({ ...e, evidenceValidated: x.target.checked })} /> Evidência validada</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={e.windowOpen} onChange={(x) => setE({ ...e, windowOpen: x.target.checked })} /> Janela de medição aberta</label>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-px border border-line bg-line text-center" aria-live="polite">
        {[['Execução', r.executionLabel], ['Engajamento', r.engagement === null ? 'Sem base' : `${r.engagement}%`], ['Resultado', `${e.realized ?? '—'} de ${e.target}`]].map(([k, v]) => <div key={k} className="bg-surface px-2 py-3"><p className="text-xs text-muted">{k}</p><p className="num font-display text-xl font-bold text-ink">{v}</p></div>)}
      </div>
      <p className={clsx('mt-3 px-3 py-2 text-sm font-semibold', RESULT_TONE[r.result], MOVE)} aria-live="polite">{PLAY_RESULT_LABELS[r.result]}: <span className="font-normal">{r.why}</span></p>
      <Note>Concluir tarefas não é obter resultado. Tente: tire a evidência validada, abra a janela, ou deixe o realizado vazio e veja o status mudar.</Note>
    </div>
  </div>;
}

// ------------------------------------------------------------------ 8. Investimento e retorno
function Budget() {
  const [v, setV] = useState({ planned: 10_000, current: 10_000, realized: 8_000, committed: 1_000, pipeline: 120_000, revenue: 40_000 as number | null, variable: 24_000 as number | null });
  const [item, setItem] = useState('eventos');
  const r = playReturn({ plannedCents: v.planned * 100, currentCents: v.current * 100, realizedCents: v.realized * 100, committedCents: v.committed * 100, pipelineCents: v.pipeline * 100, revenueCents: v.revenue === null ? null : v.revenue * 100, variableCostsCents: v.variable === null ? null : v.variable * 100 });
  const field = (k: keyof typeof v, label: string, nullable = false) => <label className="text-xs text-muted">{label}<Input type="number" min={0} value={v[k] === null ? '' : String(v[k])} onChange={(x) => setV({ ...v, [k]: x.target.value === '' ? (nullable ? null : 0) : Number(x.target.value) })} /></label>;
  return <div className="grid gap-5 lg:grid-cols-2">
    <div>
      <label className="text-xs text-muted">Item planejado do orçamento (fictício)
        <select className="mt-1 block min-h-10 w-full border border-line bg-surface px-3 text-sm text-ink" value={item} onChange={(x) => setItem(x.target.value)}>
          <option value="eventos">Marketing · Eventos e webinars · fev/2027</option><option value="conteudo">Marketing · Produção de conteúdo · jan/2027</option><option value="midia">Marketing · Mídia paga regional · mar/2027</option>
        </select>
      </label>
      <div className="mt-2 grid grid-cols-2 gap-2">{field('planned', 'Previsto (R$)')}{field('current', 'Vigente (R$)')}{field('realized', 'Realizado (R$)')}{field('committed', 'Comprometido (R$)')}{field('pipeline', 'Pipeline influenciado (R$)')}{field('revenue', 'Receita incremental validada (R$)', true)}{field('variable', 'Custos variáveis incrementais (R$)', true)}</div>
      <Note>A play não tem orçamento próprio: ela usa um item da Gestão Orçamentária. Esta simulação não cria reserva, despesa nem lançamento.</Note>
    </div>
    <div aria-live="polite">
      <div className="grid grid-cols-2 gap-px border border-line bg-line">
        {[['Disponível', brl(r.available * 1)], ['Desvio', `${brl(r.deviation)}${r.deviation < 0 ? ' (economia aparente)' : ''}`], ['Margem atribuída', r.margin === null ? 'Em apuração' : brl(r.margin)], ['ROI financeiro', r.roiLabel]].map(([k, x]) => <div key={k} className="bg-surface px-3 py-3"><p className="text-xs text-muted">{k}</p><p className="num font-display text-lg font-bold text-ink">{x}</p></div>)}
      </div>
      <p className="mt-3 text-sm text-text">ROI = (margem atribuída − investimento realizado) ÷ investimento realizado.</p>
      <Note>Pipeline de {brl(v.pipeline * 100)} não é retorno: só a margem da receita incremental validada entra no ROI. Sem margem validada, o ROI fica “Em apuração”; com custo zero, “Não aplicável”.</Note>
    </div>
  </div>;
}
