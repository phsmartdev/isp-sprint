/**
 * Página da pesquisa (ADR-146), no estilo do site da BKT: faixa azul-marinho com a chamada, vídeo de convite opcional,
 * botão "Responder pesquisa" e o formulário.
 *
 * Isolada do sistema de propósito: não importa a camada de API, a sessão, o menu nem os componentes internos.
 * Fala só com as rotas públicas da pesquisa (sem cookie) e roda no portal externo (domínio próprio) ou no RevOps.
 *  /p/:token            convite pessoal
 *  /u/:slug/:key        link universal da conta
 *  /u/:slug             link universal sem conta (pede a empresa)
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';

type QType = 'nps' | 'csat' | 'escala' | 'sim_nao' | 'escolha' | 'multipla' | 'texto';
type Question = { key: string; type: QType; text: string; required: boolean; options?: { key: string; label: string }[] };
type Landing = { layout: 'formulario' | 'video'; headline: string; subheadline: string; buttonLabel: string; highlights: string[]; video: { provider: 'youtube' | 'vimeo'; embedUrl: string } | null };
type Survey = { title: string; intro: string; questions: Question[]; landing?: Landing; account: string | null; respondentName: string | null; expiresAt: string | null; identify: boolean; askName?: boolean };
type Problem = { status: number; title?: string; detail?: string; errors?: { path: string; message: string }[] };

const PATH = /^\/public\/(?:survey\/[A-Za-z0-9_-]{20,100}|survey-link\/[A-Za-z0-9_-]{20,100}(?:\/[A-Za-z0-9_-]{10,40})?)$/;
/** única saída de rede desta página: só as rotas públicas da pesquisa, sem cookie e sem cabeçalhos de sessão */
async function call<T>(path: string, body?: unknown): Promise<T> {
  if (!PATH.test(path)) throw { status: 404, title: 'Link indisponível' } satisfies Problem;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method: body === undefined ? 'GET' : 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw { status: 0, title: 'Sem conexão', detail: 'Verifique a internet e tente de novo.' } satisfies Problem; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw { status: res.status, ...(data as object) } as Problem;
  return data as T;
}

const DEFAULT_LANDING: Landing = { layout: 'formulario', headline: '', subheadline: '', buttonLabel: 'Responder pesquisa', highlights: [], video: null };

export function SurveyLandingPage() {
  const { token, slug, key } = useParams();
  const path = token ? `/public/survey/${token}` : slug ? `/public/survey-link/${slug}${key ? `/${key}` : ''}` : '';
  const [state, setState] = useState<{ loading: boolean; data?: Survey; error?: Problem }>({ loading: true });
  const [open, setOpen] = useState(false);
  const [thanks, setThanks] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    document.title = 'Pesquisa de satisfação · BKT';
    call<Survey>(path).then((data) => alive && setState({ loading: false, data }), (error: Problem) => alive && setState({ loading: false, error }));
    return () => { alive = false; };
  }, [path]);
  useEffect(() => { if (open) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [open]);

  if (state.loading) return <Frame><Hero grow><div className="h-40 animate-pulse bg-white/10" aria-label="Carregando" /></Hero></Frame>;
  if (state.error || !state.data) {
    const e = state.error;
    return <Frame><Hero grow><div role="alert"><Kicker>Pesquisa de satisfação</Kicker><h1 className="mt-3 font-display text-3xl font-bold text-white sm:text-4xl">{e?.status === 409 ? 'Pesquisa já respondida' : e?.title ?? 'Link indisponível'}</h1><p className="mt-3 max-w-xl text-lg text-white/80">{e?.detail ?? 'Peça um novo link a quem enviou.'}</p></div></Hero></Frame>;
  }
  const d = state.data;
  const l = d.landing ?? DEFAULT_LANDING;
  if (thanks) return <Frame><Hero grow><div role="status"><span className="inline-flex h-14 w-14 items-center justify-center bg-lime text-3xl font-bold text-navy" aria-hidden>✓</span><h1 className="mt-5 font-display text-3xl font-bold text-white sm:text-4xl">{thanks}</h1><p className="mt-3 text-lg text-white/80">Sua resposta chegou à equipe da BKT. Pode fechar esta página.</p></div></Hero></Frame>;

  const hello = d.respondentName ? `Olá, ${d.respondentName.split(' ')[0]}!` : d.account ? `Olá, equipe ${d.account}!` : null;
  const video = l.layout === 'video' && l.video;
  const showForm = !video || open;
  return (
    <Frame>
      <Hero wide={!!video} grow={!showForm}>
        <div className={video ? 'grid items-center gap-10 lg:grid-cols-[1fr_1.15fr]' : ''}>
          <div className="min-w-0">
            <Kicker>Pesquisa de satisfação</Kicker>
            {hello && <p className="mt-4 text-base font-semibold text-white/90">{hello}</p>}
            <h1 className="mt-2 text-balance font-display text-3xl font-bold leading-tight text-white sm:text-5xl">{l.headline || d.title}</h1>
            {(l.subheadline || d.intro) && <p className="mt-4 max-w-2xl text-lg leading-relaxed text-white/80">{l.subheadline || d.intro}</p>}
            {!!l.highlights.length && <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2">{l.highlights.map((h) => <li key={h} className="flex items-center gap-2 text-sm text-white/90"><span className="text-lime" aria-hidden>●</span>{h}</li>)}</ul>}
            <button type="button" onClick={() => { setOpen(true); if (!video) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
              className="mt-8 inline-flex h-14 items-center gap-3 bg-lime px-8 text-base font-bold uppercase tracking-wide text-navy transition hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lime">
              {l.buttonLabel || 'Responder pesquisa'} <span aria-hidden>→</span>
            </button>
          </div>
          {video && (
            <div className="min-w-0">
              <div className="relative aspect-video w-full overflow-hidden border border-white/15 bg-black shadow-2xl">
                <iframe src={video.embedUrl} title="Vídeo de convite da pesquisa" className="absolute inset-0 h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />
              </div>
            </div>
          )}
        </div>
      </Hero>
      <div ref={formRef} className="scroll-mt-4">
        {showForm && <SurveyForm d={d} path={path} onDone={setThanks} />}
      </div>
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-[#F3F5F9] text-ink">
      {children}
      <footer className="mt-auto bg-[#04172A]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 text-sm text-white/70 sm:px-8">
          <img src="/brand/bkt-logo-white.png" alt="BKT" className="h-7 w-auto" draggable={false} />
          <p>Tecnologia que sustenta o futuro de Sergipe.</p>
          <p className="w-full text-xs text-white/50">Usamos suas respostas só para melhorar o atendimento da sua conta.</p>
        </div>
      </footer>
    </div>
  );
}
function Hero({ children, wide, grow }: { children: ReactNode; wide?: boolean; grow?: boolean }) {
  return (
    <header className={`relative flex flex-col overflow-hidden ${grow ? 'flex-1' : ''} bg-[radial-gradient(120%_120%_at_85%_0%,#0E3A63_0%,#072039_55%,#04172A_100%)]`}>
      <img src="/brand/bkt-symbol-3d-white.png" alt="" aria-hidden draggable={false} className="pointer-events-none absolute -right-24 top-1/2 h-[150%] max-w-none -translate-y-1/2 select-none opacity-[0.08]" />
      <div className={`relative mx-auto w-full flex-1 ${wide ? 'max-w-6xl' : 'max-w-4xl'} px-5 pb-16 pt-6 sm:px-8 sm:pb-24`}>
        <img src="/brand/bkt-logo-white.png" alt="BKT" className="h-9 w-auto sm:h-11" draggable={false} />
        <div className="mt-12 sm:mt-16">{children}</div>
      </div>
      <span className="block h-1.5 bg-lime" aria-hidden />
    </header>
  );
}
const Kicker = ({ children }: { children: ReactNode }) => <p className="text-xs font-bold uppercase tracking-[0.22em] text-lime">{children}</p>;

function SurveyForm({ d, path, onDone }: { d: Survey; path: string; onDone: (thanks: string) => void }) {
  const [a, setA] = useState<Record<string, unknown>>({});
  const [who, setWho] = useState({ name: '', email: '', company: '', document: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const submit = async () => {
    setErrs({}); setSending(true);
    try {
      const respondent = d.identify ? { name: who.name, email: who.email, company: who.company, document: who.document || null } : d.askName ? { name: who.name || null, email: who.email || '' } : undefined;
      const r = await call<{ thanks: string }>(path, { answers: a, ...(respondent ? { respondent } : {}) });
      onDone(r.thanks || 'Obrigado!');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      const p = e as Problem;
      setErrs({ ...Object.fromEntries((p.errors ?? []).map((x) => [x.path.replace(/^(answers|respondent)\./, ''), x.message])), _: p.detail ?? p.title ?? 'Não foi possível enviar.' });
    } finally { setSending(false); }
  };
  const scale = (key: string, from: number, to: number, lo: string, hi: string, tone?: (n: number) => string) => (
    <div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Nota">
        {Array.from({ length: to - from + 1 }, (_, i) => from + i).map((n) => {
          const on = a[key] === n;
          return <button key={n} type="button" role="radio" aria-checked={on} onClick={() => setA({ ...a, [key]: n })} className={`h-12 min-w-12 flex-1 border text-lg font-bold tabular-nums transition sm:flex-none ${on ? `${tone ? tone(n) : 'border-[#072039] bg-[#072039] text-white'}` : 'border-line-strong bg-white text-ink hover:border-[#072039]'}`}>{n}</button>;
        })}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted"><span>{lo}</span><span>{hi}</span></div>
    </div>
  );
  const npsTone = (n: number) => (n >= 9 ? 'border-success bg-success text-white' : n >= 7 ? 'border-warning bg-warning text-navy' : 'border-danger bg-danger text-white');
  const field = (k: keyof typeof who, label: string, opts: { required?: boolean; type?: string; hint?: string; auto?: string } = {}) => (
    <label className="block">
      <span className="text-sm font-semibold text-ink">{label}{opts.required && <span className="text-danger"> *</span>}</span>
      <input type={opts.type ?? 'text'} autoComplete={opts.auto} value={who[k]} onChange={(e) => setWho({ ...who, [k]: e.target.value })} aria-invalid={!!errs[k]} className={`mt-1 h-12 w-full border bg-white px-3 text-base outline-none focus:border-[#072039] ${errs[k] ? 'border-danger' : 'border-line-strong'}`} />
      {opts.hint && <span className="mt-1 block text-xs text-muted">{opts.hint}</span>}
      {errs[k] && <span role="alert" className="mt-1 block text-sm font-semibold text-danger">{errs[k]}</span>}
    </label>
  );
  return (
    <section className="mx-auto w-full max-w-3xl px-5 py-12 sm:px-8 sm:py-16" aria-labelledby="sv-form-title">
      <h2 id="sv-form-title" className="font-display text-2xl font-bold text-[#072039] sm:text-3xl">{d.title}</h2>
      {d.account && <p className="mt-1 text-sm text-muted">Empresa: <b className="text-ink">{d.account}</b></p>}
      <form className="mt-8 space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {(d.identify || d.askName) && (
          <fieldset className="space-y-4 border border-line bg-white p-5 sm:p-6">
            <legend className="px-1 text-sm font-bold uppercase tracking-wide text-[#072039]">Quem está respondendo</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              {field('name', 'Seu nome', { required: d.identify, auto: 'name' })}
              {field('email', 'E-mail', { type: 'email', auto: 'email' })}
              {d.identify && field('company', 'Empresa', { required: true, auto: 'organization' })}
              {d.identify && field('document', 'CNPJ da empresa', { hint: 'Ajuda a identificar sua empresa. Opcional.' })}
            </div>
          </fieldset>
        )}
        {d.questions.map((q, i) => (
          <fieldset key={q.key} className={`space-y-4 border bg-white p-5 sm:p-6 ${errs[q.key] ? 'border-danger' : 'border-line'}`}>
            <legend className="sr-only">{q.text}</legend>
            <p className="text-lg font-semibold text-ink" aria-hidden><span className="mr-2 font-display text-lime-ink">{String(i + 1).padStart(2, '0')}</span>{q.text}{q.required && <span className="text-danger"> *</span>}</p>
            {q.type === 'nps' ? scale(q.key, 0, 10, 'Nada provável', 'Muito provável', npsTone)
              : q.type === 'csat' ? scale(q.key, 1, 5, 'Muito insatisfeito', 'Muito satisfeito')
              : q.type === 'escala' ? scale(q.key, 1, 5, 'Pouco', 'Muito')
              : q.type === 'sim_nao' ? <div className="flex gap-3">{[true, false].map((v) => <button key={String(v)} type="button" role="radio" aria-checked={a[q.key] === v} onClick={() => setA({ ...a, [q.key]: v })} className={`h-12 min-w-24 border px-5 font-semibold ${a[q.key] === v ? 'border-[#072039] bg-[#072039] text-white' : 'border-line-strong bg-white text-ink hover:border-[#072039]'}`}>{v ? 'Sim' : 'Não'}</button>)}</div>
              : q.type === 'escolha' ? <div className="grid gap-2 sm:grid-cols-2">{q.options?.map((o) => <label key={o.key} className={`flex cursor-pointer items-center gap-3 border px-4 py-3 ${a[q.key] === o.key ? 'border-[#072039] bg-[#072039]/5' : 'border-line hover:border-[#072039]'}`}><input type="radio" name={q.key} className="h-4 w-4 accent-[#072039]" checked={a[q.key] === o.key} onChange={() => setA({ ...a, [q.key]: o.key })} />{o.label}</label>)}</div>
              : q.type === 'multipla' ? <div className="grid gap-2 sm:grid-cols-2">{q.options?.map((o) => { const cur = (a[q.key] as string[] | undefined) ?? []; const on = cur.includes(o.key); return <label key={o.key} className={`flex cursor-pointer items-center gap-3 border px-4 py-3 ${on ? 'border-[#072039] bg-[#072039]/5' : 'border-line hover:border-[#072039]'}`}><input type="checkbox" className="h-4 w-4 accent-[#072039]" checked={on} onChange={(e) => setA({ ...a, [q.key]: e.target.checked ? [...cur, o.key] : cur.filter((x) => x !== o.key) })} />{o.label}</label>; })}</div>
              : <textarea aria-label={q.text} rows={4} maxLength={4000} value={(a[q.key] as string) ?? ''} onChange={(e) => setA({ ...a, [q.key]: e.target.value })} className="w-full border border-line-strong bg-white p-3 text-base outline-none focus:border-[#072039]" />}
            {errs[q.key] && <p role="alert" className="text-sm font-semibold text-danger">{errs[q.key]}</p>}
          </fieldset>
        ))}
        {errs._ && <p role="alert" className="border-l-4 border-danger bg-white px-4 py-3 text-sm font-semibold text-danger">{errs._}</p>}
        <div className="flex flex-wrap items-center gap-4 pt-2">
          <button type="submit" disabled={sending} className="inline-flex h-14 items-center gap-3 bg-[#072039] px-8 text-base font-bold uppercase tracking-wide text-white transition hover:bg-[#0E3A63] disabled:opacity-60">{sending ? 'Enviando…' : 'Enviar respostas'}</button>
          {d.expiresAt && <p className="text-xs text-muted">Link válido até {new Date(d.expiresAt).toLocaleDateString('pt-BR')}.</p>}
        </div>
      </form>
    </section>
  );
}
