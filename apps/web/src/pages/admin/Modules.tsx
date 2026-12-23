/**
 * Configuração → Módulos e liberação: catálogo de módulos, regras por equipe ou pessoa, ações sensíveis, matriz e prévia de acesso.
 * Quem decide o acesso é o servidor; aqui só se configura e se consulta. Cada aba busca os próprios dados ao abrir.
 */
import { useSearchParams } from 'react-router-dom';
import type { BusinessModule } from '@isp/domain';
import { ErrorState, LoadingRows, Tabs } from '../../components/ui/primitives';
import { Actions } from './modules/Actions';
import { Catalog } from './modules/Catalog';
import { Detail, OWN_SETTINGS, type SectionKey } from './modules/Detail';
import { Matrix } from './modules/Matrix';
import { Preview } from './modules/Preview';
import { Rules } from './modules/Rules';
import { LeaveGuard, useLeave, useModules } from './modules/shared';

const TABS = [{ key: 'catalogo', label: 'Catálogo de módulos' }, { key: 'regras', label: 'Liberações e bloqueios' }, { key: 'acoes', label: 'Ações sensíveis' }, { key: 'matriz', label: 'Matriz de acesso' }, { key: 'previa', label: 'Prévia de acesso' }] as const;
type TabKey = (typeof TABS)[number]['key'];
const SECTIONS: readonly SectionKey[] = ['disponibilidade', 'funcionalidades', 'regras', 'dependencias', 'historico', 'config'];

export function AdminModules() { return <LeaveGuard><Center /></LeaveGuard>; }
function Center() {
  const [sp, setSp] = useSearchParams(), leave = useLeave(), q = useModules(), items = q.data?.items ?? [];
  // `?cfg=contratos` é o endereço antigo da configuração do módulo e continua valendo
  const cfg = OWN_SETTINGS.find((m) => m === sp.get('cfg')), tab = TABS.find((t) => t.key === sp.get('aba'))?.key ?? 'catalogo', open = tab === 'catalogo' ? items.find((m) => m.key === (cfg ?? sp.get('modulo'))) : undefined;
  const asked = cfg ? 'config' : SECTIONS.find((x) => x === sp.get('secao')) ?? 'disponibilidade', section = asked === 'config' && open && !OWN_SETTINGS.includes(open.key) ? 'disponibilidade' : asked;
  const go = (p: Record<string, string>) => setSp(new URLSearchParams(p)), openModule = (m: BusinessModule, s?: string) => go({ modulo: m, ...(s ? { secao: s } : {}) });
  return <div className="space-y-4"><Tabs<TabKey> label="Módulos e liberação" tabs={[...TABS]} value={tab} onChange={(k) => leave(() => go(k === 'catalogo' ? {} : { aba: k }))} />
    {tab === 'acoes' ? <Actions /> : tab === 'matriz' ? <Matrix /> : q.isPending ? <div className="card"><LoadingRows rows={8} /></div> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : tab === 'regras' ? <Rules items={items} /> : tab === 'previa' ? <Preview items={items} /> : open ? <Detail key={open.key} m={open} items={items} section={section} onSection={(s) => go({ modulo: open.key, ...(s === 'disponibilidade' ? {} : { secao: s }) })} onBack={() => go({})} /> : <Catalog items={items} onOpen={openModule} />}
  </div>;
}
