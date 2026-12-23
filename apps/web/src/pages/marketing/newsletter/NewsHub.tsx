import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Plus, Settings } from 'lucide-react';
import { NEWS_AUDIENCES } from '@isp/domain';
import { api } from '../../../lib/api';
import { Button, Input, Select } from '../../../components/ui/primitives';
import { ConfirmDialog, Modal } from '../../../components/ui/overlay';
import { Filter, Pick } from '../seo/parts';
import { useCopy } from '../studio/AccessLinks';
import { Composer } from './Composer';
import { IssuesTab } from './Issues';
import { PeopleTab } from './People';
import { NEWS_API, NEWS_KEY, type Issue, type Ready } from './parts';
import { ResultsTab, useResults } from './Results';

type Tab = 'resultado' | 'edicoes' | 'inscritos';
const day = (n: number) => { const d = new Date(Date.now() - n * 86400_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export function NewsHub({ canEdit, canSend }: { canEdit: boolean; canSend: boolean }) {
  const [params, setParams] = useSearchParams(), qc = useQueryClient(), issue = params.get('edicao'), raw = params.get('news') as Tab | null, tab: Tab = raw && ['edicoes', 'inscritos'].includes(raw) && (raw !== 'inscritos' || canEdit) ? raw : 'resultado', go = (v: { news?: Tab; edicao?: string | null }) => setParams((old) => { const p = new URLSearchParams(old); p.set('tab', 'metrics'); p.set('channel', 'newsletter'); if (v.news) p.set('news', v.news); if (v.edicao) p.set('edicao', v.edicao); else p.delete('edicao'); return p; });
  const [days, setDays] = useState<'30' | '90' | '365'>('30'), [audience, setAudience] = useState(''), [dialog, setDialog] = useState<'novo' | 'importar' | null>(null), [config, setConfig] = useState(false), from = day(Number(days) - 1), to = day(0), results = useResults(from, to, audience);
  const create = useMutation({ mutationFn: () => api<Issue>(`${NEWS_API}/edicoes`, { method: 'POST', body: {} }), onSuccess: (x) => { void qc.invalidateQueries({ queryKey: [...NEWS_KEY, 'edicoes'] }); go({ news: 'edicoes', edicao: x.id }); } });
  if (issue) return <Composer key={issue} id={issue} canEdit={canEdit} canSend={canSend} best={results.data?.best ?? null} onBack={() => go({ news: 'edicoes' })} />;
  return <div className="space-y-3">
    <div className="card flex flex-wrap items-center justify-between gap-3 p-3"><Pick label="Newsletter" items={([['resultado', 'Resultado'], ['edicoes', 'Edições'], ['inscritos', 'Inscritos']] as [Tab, string][]).filter(([k]) => k !== 'inscritos' || canEdit)} value={tab} onChange={(v) => go({ news: v })} />
      <div className="flex flex-wrap items-center gap-2">{tab === 'resultado' && <><Pick label="Período" items={[['30', '30 dias'], ['90', '90 dias'], ['365', '1 ano']] as const} value={days} onChange={setDays} /><Select aria-label="Público" className="!h-8 !w-44 !py-0 !text-xs" value={audience} onChange={(e) => setAudience(e.target.value)}><option value="">Todos os públicos</option>{Object.entries(NEWS_AUDIENCES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</Select></>}{tab === 'inscritos' && <>{canSend && <Button size="sm" onClick={() => setDialog('importar')}>Importar lista</Button>}<Button size="sm" onClick={() => setDialog('novo')}>Adicionar pessoa</Button></>}{canEdit && <><Button size="sm" icon={<Settings size={15} />} onClick={() => setConfig(true)}>Configurar</Button><Button size="sm" variant="primary" icon={<Plus size={15} />} loading={create.isPending} onClick={() => create.mutate()}>Montar edição</Button></>}</div></div>
    {create.isError && <p role="alert" className="card p-3 text-sm text-danger-text">{create.error.message}</p>}
    {tab === 'resultado' ? <ResultsTab q={results} from={from} to={to} canEdit={canEdit} /> : tab === 'edicoes' ? <IssuesTab canEdit={canEdit} onOpen={(id) => go({ news: 'edicoes', edicao: id })} /> : <PeopleTab canImport={canSend} dialog={dialog} onDialog={setDialog} />}
    {config && <Config canSend={canSend} onClose={() => setConfig(false)} />}
  </div>;
}
type Cfg = { dailyLimit: number; confirm: boolean; autoTasks: boolean; joinUrl: string; siteUrl: string | null; ready: Ready };
function Config({ canSend, onClose }: { canSend: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: [...NEWS_KEY, 'config'], queryFn: () => api<Cfg>(`${NEWS_API}/config`), retry: false, gcTime: 0 });
  return <Modal open onClose={onClose} title="Configurar newsletter" size="lg">{q.isError ? <p role="alert" className="text-sm text-danger-text">{q.error.message}</p> : q.data ? <ConfigForm key={q.dataUpdatedAt} c={q.data} canSend={canSend} onClose={onClose} /> : <div className="skeleton h-60" />}</Modal>;
}
function Address({ label, hint, url }: { label: string; hint: string; url: string }) { const copy = useCopy(); return <div><Filter label={label}><div className="flex gap-2"><Input readOnly aria-label={label} value={url} onFocus={(e) => e.target.select()} /><Button onClick={() => void copy(url)}>Copiar</Button></div></Filter><p className="mt-1 text-xs text-muted">{hint}</p></div>; }
function ConfigForm({ c, canSend, onClose }: { c: Cfg; canSend: boolean; onClose: () => void }) {
  const qc = useQueryClient(), [f, setF] = useState({ dailyLimit: String(c.dailyLimit), confirm: c.confirm, autoTasks: c.autoTasks }), [ask, setAsk] = useState(false), save = useMutation({ mutationFn: (rotate: boolean) => api(`${NEWS_API}/config`, { method: 'PUT', body: { ...f, dailyLimit: Number(f.dailyLimit), rotate } }), onSuccess: (_, rotate) => { setAsk(false); void qc.invalidateQueries({ queryKey: NEWS_KEY }); if (!rotate) onClose(); } });
  const Check = ({ k, title, text }: { k: 'confirm' | 'autoTasks'; title: string; text: string }) => <label className="flex items-start gap-2.5 text-sm text-text"><input type="checkbox" className="mt-1" disabled={!canSend} checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /><span><b className="block text-ink">{title}</b>{text}</span></label>;
  return <div className="space-y-5">{!c.ready.address && <p role="alert" className="bg-warning-soft p-3 text-sm text-ink">O RevOps está com um endereço interno. Configure o endereço público no servidor: sem ele, ninguém de fora se inscreve nem recebe a newsletter.</p>}{!c.ready.smtp && <p role="alert" className="bg-warning-soft p-3 text-sm text-ink">Cadastre o SMTP de Marketing em Configurações → E-mail e alertas.</p>}
    <Address label="Página de inscrição" hint="Use na Bio, em eventos e nas assinaturas de e-mail." url={c.joinUrl} />{c.siteUrl && <Address label="Endereço para o site" hint="Cole no plugin BKT RevOps Forms do WordPress. É secreto: fica só no servidor do site." url={c.siteUrl} />}
    <Check k="confirm" title="Confirmar por e-mail" text="Quem se inscreve confirma antes de entrar. Protege a reputação do domínio." /><Check k="autoTasks" title="Criar tarefa quando a conta esquenta" text="O responsável pela conta recebe a tarefa sozinho, no máximo uma a cada 30 dias por conta." />
    <Filter label="Limite de e-mails em 24 horas"><Input type="number" min={50} max={20000} disabled={!canSend} value={f.dailyLimit} onChange={(e) => setF({ ...f, dailyLimit: e.target.value })} /></Filter><p className="!mt-1 text-xs text-muted">Uma conta do Google Workspace envia até 2.000 por dia. Deixe folga para os outros e-mails da mesma conta.</p>
    {save.isError && <p role="alert" className="text-sm text-danger-text">{save.error.message}</p>}{canSend && <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-4"><Button onClick={() => setAsk(true)}>Trocar endereços</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(false)}>Salvar</Button></div>}
    {ask && <ConfirmDialog open tone="danger" title="Trocar endereços" confirmLabel="Trocar" onCancel={() => setAsk(false)} onConfirm={() => save.mutate(true)}>A página de inscrição e o endereço do site atuais param de funcionar. Depois, atualize os dois onde estão em uso.</ConfirmDialog>}</div>;
}
