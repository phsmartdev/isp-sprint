import { useInRoom } from '../../lib/room';
import { useAuth } from '../../auth/AuthProvider';
import { Tabs } from './studio/shared';

export type DigitalTab = 'overview' | 'metrics' | 'content' | 'competitors' | 'seo' | 'reputation' | 'bio';
/** As abas de Inteligência Digital em um lugar só: a mesma ordem em todas as telas. */
export function DigitalTabs({ active, onPick }: { active: DigitalTab; onPick?: Partial<Record<DigitalTab, () => void>> }) {
  const inRoom = useInRoom();
  const { feature } = useAuth(), studio = feature('marketing.studio');
  const items: [DigitalTab, string, string, boolean][] = [['overview', 'Visão geral', '/marketing/digital', true], ['metrics', 'Canais', '/marketing/studio?tab=metrics', studio], ['content', 'Conteúdos', '/marketing/digital?tab=content', true], ['competitors', 'Concorrentes', '/marketing/studio?tab=competitors', studio], ['seo', 'SEO', '/marketing/digital/seo', feature('marketing.seo')], ['reputation', 'Reputação Digital', '/marketing/digital/reputacao', true], ['bio', 'Link na Bio', '/marketing/studio?tab=bio', studio]];
  if (inRoom) return null;
  return <Tabs className="border-b border-line" items={items.filter((i) => i[3]).map(([k, label, to]) => ({ label, active: k === active, ...(onPick?.[k] ? { onClick: onPick[k] } : { to }) }))} />;
}
