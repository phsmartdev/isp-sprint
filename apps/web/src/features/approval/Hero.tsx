/** Tela de aprovação repaginada (ADR-151): cabeçalho, impacto financeiro em três partes, a proposta na tela e o índice das seções. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { Download, ExternalLink, FileText, Layers, Repeat, ShoppingBag } from 'lucide-react';
import { APPROVAL_LEVEL_LABELS, NEGOTIATION_TYPE_LABELS } from '@isp/domain';
import { fmtBRL, fmtDate } from '../../lib/format';
import { Chip } from '../../components/ui/primitives';
import { pct } from './Panels';
import type { Analysis } from './types';

// ------------------------------------------------------------------ cabeçalho

export function ApprovalHero({ a, status, action }: { a: Analysis; status: ReactNode; action: ReactNode }) {
  const o = a.opportunity;
  const r = a.pending ?? a.requests[0] ?? null;
  const facts: { label: string; value: ReactNode }[] = [
    { label: 'Tipo de negociação', value: r?.negotiationLabel ?? NEGOTIATION_TYPE_LABELS[a.terms.negotiationType] ?? '—' },
    { label: 'Valor proposto', value: r ? `${fmtBRL(r.proposedMonthlyCents)}/mês` : a.terms.proposedMonthlyCents != null ? `${fmtBRL(a.terms.proposedMonthlyCents)}/mês` : '—' },
    { label: 'Desconto', value: pct(a.margin.discount.bp) },
    { label: 'Alçada exigida', value: `${APPROVAL_LEVEL_LABELS[a.policy.required.level]}${a.policy.required.exceptional ? ' (excepcional)' : ''}` },
  ];
  return (
    <section className="relative mb-4 overflow-hidden bg-navy text-white" aria-labelledby="ap-h">
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)', backgroundSize: '32px 32px' }} />
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-circle bg-lime/20 blur-3xl" />
      <div className="relative flex flex-wrap items-start gap-x-6 gap-y-4 px-5 py-6 md:px-7">
        <div className="min-w-0 flex-1 basis-[420px]">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white/60">OP-{o.code} · {o.pipelineName} · responsável {o.ownerName}</p>
          <h1 id="ap-h" className="mt-1 text-2xl font-extrabold tracking-tight">Análise e aprovação</h1>
          <p className="mt-1 text-lg font-semibold"><Link to={`/opportunities/${o.id}`} className="hover:underline">{o.title}</Link></p>
          {a.executive.decisionAsked && <p className="mt-2 max-w-3xl text-md text-lime">{a.executive.decisionAsked}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">{status}{action}</div>
      </div>
      <dl className="relative grid grid-cols-2 border-t border-white/10 md:grid-cols-4">
        {facts.map((f, i) => (
          <div key={f.label} className={clsx('px-5 py-3 md:px-7', i > 0 && 'md:border-l md:border-white/10', i % 2 === 1 && 'border-l border-white/10 md:border-l')}>
            <dt className="text-2xs font-semibold uppercase tracking-wider text-white/55">{f.label}</dt>
            <dd className="num mt-0.5 text-md font-bold">{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ------------------------------------------------------------------ índice das seções

export function SectionNav({ items }: { items: { id: string; label: string }[] }) {
  return (
    <nav aria-label="Seções da análise" className="scroll-thin sticky top-0 z-10 -mx-1 mb-4 flex gap-1 overflow-x-auto border-b border-line bg-bg/95 px-1 py-2 backdrop-blur">
      {items.map((it) => (
        <a key={it.id} href={`#${it.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(it.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
          className="shrink-0 px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-surface-2 hover:text-ink">{it.label}</a>
      ))}
    </nav>
  );
}

// ------------------------------------------------------------------ impacto financeiro

export function FinancialImpact({ a }: { a: Analysis }) {
  const s = a.financialSplit;
  if (!s) return null;
  const sale = s.saleCents + s.activationCents;
  const recurringTotal = s.recurringTermCents ?? s.recurringMonthlyCents;
  const total = sale + s.consumptionCents + recurringTotal;
  const parts = [
    { key: 'venda', label: 'Incremento de venda', icon: <ShoppingBag className="h-4 w-4" />, bar: 'bg-primary', cents: sale, main: fmtBRL(sale),
      hint: sale ? [s.saleCents ? `${fmtBRL(s.saleCents)} em itens pontuais` : null, s.activationCents ? `${fmtBRL(s.activationCents)} de ativação` : null].filter(Boolean).join(' + ') : 'Sem itens pontuais nesta negociação' },
    { key: 'consumo', label: 'Consumo de contrato', icon: <Layers className="h-4 w-4" />, bar: 'bg-purple', cents: s.consumptionCents, main: fmtBRL(s.consumptionCents),
      hint: s.consumptionCents ? 'Debitado do saldo dos itens empenhados; não é venda nova' : 'Nada consumido de contrato' },
    { key: 'recorrente', label: 'Recorrente', icon: <Repeat className="h-4 w-4" />, bar: 'bg-success', cents: recurringTotal, main: `${fmtBRL(s.recurringMonthlyCents)}/mês`,
      hint: s.recurringMonthlyCents ? (s.termMonths ? `${s.termMonths} meses = ${fmtBRL(s.recurringTermCents ?? 0)} na vigência` : 'Sem prazo informado para a vigência') : 'Sem mensalidade nesta negociação' },
  ];
  return (
    <section id="sec-impacto" className="card scroll-mt-16 p-5" aria-labelledby="imp-h">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="imp-h" className="text-md font-bold text-ink">Impacto financeiro</h2>
        <p className="text-xs text-muted">Valores cadastrados nos itens da oportunidade</p>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {parts.map((p) => (
          <div key={p.key} className={clsx('relative border border-line p-4', !p.cents && 'bg-surface-2/60')}>
            <span aria-hidden className={clsx('absolute inset-y-0 left-0 w-1', p.bar, !p.cents && 'opacity-30')} />
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted">{p.icon}{p.label}</p>
            <p className={clsx('num mt-2 text-xl font-extrabold', p.cents ? 'text-ink' : 'text-faint')}>{p.main}</p>
            <p className="mt-1 text-xs text-muted">{p.hint}</p>
          </div>
        ))}
      </div>
      {total > 0 && (
        <div className="mt-4">
          <div className="flex h-2 w-full gap-0.5 overflow-hidden" role="img" aria-label={`Composição: ${parts.map((p) => `${p.label} ${Math.round((p.cents / total) * 100)}%`).join(', ')}`}>
            {parts.filter((p) => p.cents > 0).map((p) => <span key={p.key} className={clsx('h-full', p.bar)} style={{ width: `${(p.cents / total) * 100}%` }} />)}
          </div>
          <p className="mt-1.5 text-2xs text-muted">Composição no período: venda + consumo + recorrente {s.termMonths ? `em ${s.termMonths} meses` : '(1 mês)'} = <b className="num text-ink">{fmtBRL(total)}</b></p>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ a proposta na tela

const fileUrl = (a: Analysis, id: string, inline = false) => `/api/v1/opportunities/${a.opportunity.id}/approval/attachments/${id}${inline ? '?inline=1' : ''}`;

export function ProposalView({ a }: { a: Analysis }) {
  const p = a.proposal ?? null;
  const isPdf = p?.mime === 'application/pdf';
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ pages: number; busy: boolean; err: string | null }>({ pages: 0, busy: false, err: null });
  useEffect(() => {
    if (!p || !isPdf || !box.current) return;
    const el = box.current;
    let alive = true;
    setState({ pages: 0, busy: true, err: null });
    (async () => {
      const r = await fetch(fileUrl(a, p.id, true), { credentials: 'include' });
      if (!r.ok) throw new Error('Não foi possível carregar a proposta.');
      const data = new Uint8Array(await r.arrayBuffer());
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      const doc = await pdfjs.getDocument({ data }).promise;
      el.replaceChildren();
      const width = Math.min(760, el.clientWidth - 32);
      const n = Math.min(doc.numPages, 20);
      for (let i = 1; i <= n && alive; i++) {
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const ratio = window.devicePixelRatio || 1;
        const vp = page.getViewport({ scale: (width / base.width) * ratio });
        const c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        c.style.width = `${width}px`; c.style.height = `${(width / base.width) * base.height}px`;
        c.className = 'mx-auto block bg-white shadow-[0_8px_24px_rgba(15,23,42,0.14)]';
        c.setAttribute('aria-label', `Página ${i} de ${doc.numPages}`);
        c.setAttribute('role', 'img');
        el.appendChild(c);
        await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
      }
      if (alive) setState({ pages: doc.numPages, busy: false, err: null });
      await doc.destroy();
    })().catch((e: unknown) => alive && setState({ pages: 0, busy: false, err: (e as Error).message || 'Não foi possível mostrar a proposta.' }));
    return () => { alive = false; };
  }, [p?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = async () => {
    if (!p) return;
    const win = window.open('', '_blank');
    const r = await fetch(fileUrl(a, p.id, true), { credentials: 'include' });
    const url = URL.createObjectURL(await r.blob());
    if (win) win.location.href = url; else window.open(url, '_blank');
  };
  return (
    <section id="sec-proposta" className="card scroll-mt-16 overflow-hidden" aria-labelledby="prop-h">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <FileText className="h-5 w-5 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 id="prop-h" className="text-md font-bold text-ink">Proposta</h2>
          {p && <p className="truncate text-xs text-muted">{p.filename} · gerada em {fmtDate(p.createdAt)}{state.pages ? ` · ${state.pages} página(s)` : ''}</p>}
        </div>
        {p?.number && <Chip tone="blue">Nº {p.number}</Chip>}
        {p && isPdf && <button type="button" onClick={() => void open()} className="inline-flex items-center gap-1.5 px-2 py-1 text-sm font-semibold text-primary hover:underline"><ExternalLink className="h-4 w-4" />Abrir</button>}
        {p && <a href={fileUrl(a, p.id)} className="inline-flex items-center gap-1.5 px-2 py-1 text-sm font-semibold text-primary hover:underline"><Download className="h-4 w-4" />Baixar</a>}
      </div>
      {!p ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm text-muted">Nenhuma proposta anexada a esta oportunidade.</p>
          <Link to={`/opportunities/${a.opportunity.id}`} className="mt-1 inline-block text-sm font-semibold text-primary hover:underline">Gerar proposta na oportunidade</Link>
        </div>
      ) : !isPdf ? (
        <p className="px-5 py-6 text-sm text-muted">Este arquivo não tem prévia na tela. Use “Baixar” para abrir.</p>
      ) : (
        <div className="scroll-thin max-h-[760px] overflow-y-auto bg-surface-2 p-4">
          {state.busy && <p className="py-10 text-center text-sm text-muted" aria-live="polite">Carregando a proposta…</p>}
          {state.err && <p className="py-10 text-center text-sm text-danger" role="alert">{state.err}</p>}
          <div ref={box} className="space-y-4" />
        </div>
      )}
    </section>
  );
}
