import { useQuery } from '@tanstack/react-query';
import { netMarginTargetForSector, usesScopedBaskets, globalInputFromSections, type EconInput, type EconItem, type EconSettings } from '@isp/domain';
import { api } from '../../lib/api';
import type { Opportunity } from '../../lib/types';
import { ErrorState, LoadingRows, Notice } from '../../components/ui/primitives';
import { DealProducts } from './DealProducts';
import { ProductsTab } from './OpportunityItems';
export function IntegratedProducts({ opp }: { opp: Opportunity }) {
  const q = useQuery({ queryKey: ['economics', opp.id], queryFn: () => api<{ input: EconInput | null; items: EconItem[]; settings?: EconSettings | null; publicSector: boolean; financeHidden: boolean }>('/opportunities/' + opp.id + '/economics') });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <LoadingRows rows={5} />;
  if (usesScopedBaskets(opp)) return <DealProducts opp={opp} />;
  if (q.data.financeHidden) return <ProductsTab opp={opp} />;
  const input = q.data.input;
  if (input?.sections?.length && (netMarginTargetForSector(q.data.settings, q.data.publicSector) == null || !globalInputFromSections(input, q.data.items))) return <div className="space-y-4"><Notice tone="info">Os detalhes por seção desta negociação foram preservados.</Notice><ProductsTab opp={opp} /></div>;
  return <DealProducts opp={opp} />;
}
