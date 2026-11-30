/**
 * Seções do Painel que vieram das antigas abas Relatórios e Comunicações (30/11/2026):
 * contratos que vencem no mês, atalho para os indicadores e o título da área de comunicações.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, TrendingUp } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { fmtBRL, fmtDate } from '../../lib/format';
import { FormField, Input, LoadingRows } from '../../components/ui/primitives';
import { CommApprovals } from './CommApprovals';
import { KIND_LABEL, type ContractRow } from './shared';

export function ExpiringMonthReport() {
  const next = (() => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1)).toISOString().slice(0, 7); })();
  const [month, setMonth] = useState(next);
  const q = useQuery({ queryKey: ['contracts', 'report', month], queryFn: () => api<{ items: (ContractRow & { renewal: string })[]; monthlyCents: number }>(`/contracts/reports/expiring${qs({ month })}`) });
  return (
    <section className="card p-5 print:hidden" aria-label="Contratos que vencem no mês">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-lg font-bold text-ink">Contratos que vencem no mês</h2><p className="text-sm text-muted">Relatório mensal: por padrão, o mês seguinte.</p></div>
        <div className="flex items-end gap-2">
          <FormField label="Mês" htmlFor="rp-month"><Input id="rp-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></FormField>
          <a className="inline-flex h-10 items-center gap-2 border border-primary/60 bg-surface px-4 font-semibold text-primary hover:bg-primary-soft" href={`/api/v1/contracts/reports/expiring${qs({ month, format: 'csv' })}`} download><Download className="h-4 w-4" />Planilha (CSV)</a>
        </div>
      </div>
      {q.isLoading ? <LoadingRows rows={3} /> : !q.data?.items.length ? <p className="py-4 text-sm text-muted">Nenhum contrato vence neste mês.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="bg-surface-2 text-xs text-muted"><tr>{['Contrato', 'Cliente', 'Tipo', 'Término', 'Valor mensal', 'Responsável', 'Renovação'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>{q.data.items.map((r) => <tr key={r.id} className="border-t border-line"><td className="px-3 py-2"><Link className="font-semibold text-ink hover:underline" to={`/contracts/${r.id}`}>{r.number}</Link></td><td className="px-3 py-2">{r.clientName}</td><td className="px-3 py-2">{KIND_LABEL[r.kind]}</td><td className="num px-3 py-2">{fmtDate(r.endAt)}</td><td className="num px-3 py-2">{fmtBRL(r.monthlyCents)}</td><td className="px-3 py-2">{r.ownerName}</td><td className="px-3 py-2">{r.renewal}</td></tr>)}</tbody>
            <tfoot><tr className="border-t border-line font-semibold"><td className="px-3 py-2" colSpan={4}>{q.data.items.length} contrato(s)</td><td className="num px-3 py-2">{fmtBRL(q.data.monthlyCents)}</td><td colSpan={2} /></tr></tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

export function IndicatorsShortcut() {
  return (
    <section className="card flex flex-wrap items-center justify-between gap-3 p-5 print:hidden" aria-label="Indicadores contratuais">
      <div><h2 className="font-bold text-ink">Indicadores contratuais</h2><p className="text-sm text-muted">Taxa de renovação, receita em risco, reajustes, garantias e tempo de implantação, com filtros, ficam em Inteligência → Contratos.</p></div>
      <Link to="/intelligence?v=contratos" className="inline-flex h-10 items-center gap-2 bg-primary px-4 font-semibold text-white hover:bg-primary-hover"><TrendingUp className="h-4 w-4" />Abrir indicadores</Link>
    </section>
  );
}

export function CommunicationsSection() {
  return (
    <div className="space-y-3 print:hidden" aria-label="Comunicações">
      <h2 className="text-lg font-bold text-ink">Comunicações</h2>
      <CommApprovals />
    </div>
  );
}
