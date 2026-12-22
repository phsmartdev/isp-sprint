import { ExternalLink } from 'lucide-react';
import { fmtBRL } from '../../lib/format';
import { useMoneyHidden } from '../../lib/privacy';

export type AcceptedHistory = {
  items: { id: string; title: string; monthlyCents: number | null; oneTimeCents: number | null; recordedCents: number | null; suggestedMonthlyCents?: number | null; suggestedOneTimeCents?: number | null }[];
  monthlyCount: number;
  averageMonthlyCents: number | null;
};

export function AcceptedProposalHistory({ history, id }: { history: AcceptedHistory; id?: string }) {
  useMoneyHidden();
  return <section id={id} tabIndex={-1} className="card scroll-mt-4 space-y-3 p-4" aria-label="Histórico comercial do cliente">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h3 className="text-sm font-semibold text-ink">Últimas propostas aceitas pelo cliente</h3>
      <div className="text-xs text-muted">
        <div>Ticket médio mensal</div>
        <b className="num text-sm text-ink">{history.averageMonthlyCents == null ? '—' : fmtBRL(history.averageMonthlyCents) + '/mês'}</b>
        {history.monthlyCount > 0
          ? <div>{history.monthlyCount} {history.monthlyCount === 1 ? 'negociação com mensalidade registrada' : 'negociações com mensalidade registrada'}</div>
          : history.items.length > 0 && <div>Sem mensalidade de venda registrada</div>}
      </div>
    </div>
    {history.items.length ? <ul className="divide-y divide-line border-t border-line">
      {history.items.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <a href={'/opportunities/' + item.id} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 hover:underline">
          {item.title || 'Oportunidade'} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only"> (abre em outra guia)</span>
        </a>
        <span className="num flex flex-wrap gap-x-3 text-xs text-ink">
          {item.monthlyCents != null && <span>{fmtBRL(item.monthlyCents)}/mês</span>}
          {item.oneTimeCents != null && <span>{fmtBRL(item.oneTimeCents)} único</span>}
          {item.recordedCents != null && <span>{fmtBRL(item.recordedCents)} · periodicidade não registrada</span>}
          {item.monthlyCents == null && item.oneTimeCents == null && item.recordedCents == null && <span className="text-muted">Valor aceito não registrado</span>}
          {item.monthlyCents == null && item.recordedCents == null && item.suggestedMonthlyCents != null && <span className="text-muted">Sugerido {fmtBRL(item.suggestedMonthlyCents)}/mês</span>}
          {item.oneTimeCents == null && item.recordedCents == null && item.suggestedOneTimeCents != null && <span className="text-muted">Sugerido {fmtBRL(item.suggestedOneTimeCents)} único</span>}
        </span>
      </li>)}
    </ul> : <p className="text-xs text-muted">Nenhuma proposta aceita disponível no histórico deste cliente.</p>}
  </section>;
}
