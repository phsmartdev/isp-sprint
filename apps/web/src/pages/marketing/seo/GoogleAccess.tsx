import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { Button, Input } from '../../../components/ui/primitives';
import { Modal } from '../../../components/ui/overlay';
import { useCopy } from '../studio/AccessLinks';
import { Filter, SEO_API, SEO_KEY, type Site } from './parts';

const LINK = /(https:\/\/[^\s,]+)/;
const Failure = ({ text }: { text: string }) => <p role="alert" className="break-words text-sm text-danger-text">{text.split(LINK).map((x, i) => (i % 2 ? <a key={i} href={x} target="_blank" rel="noopener noreferrer" className="font-semibold underline">{x}</a> : x))}</p>;
/** A conta do RevOps vira dona do site no Google com um código na página inicial, sem DNS e sem convite. */
export function GoogleAccess({ site, onClose }: { site: Site; onClose: () => void }) {
  const qc = useQueryClient(), copy = useCopy(), base = `${SEO_API}/dominios/${site.id}/google`, code = useMutation({ mutationFn: () => api<{ code: string; tag: string; both: string }>(`${base}/codigo`, { method: 'POST', body: {} }) }), confirm = useMutation({ mutationFn: () => api<{ property: string }>(`${base}/confirmar`, { method: 'POST', body: {} }), onSuccess: () => void qc.invalidateQueries({ queryKey: SEO_KEY }) });
  return <Modal open onClose={onClose} title="Liberar o Search Console" footer={<Button onClick={onClose}>{confirm.isSuccess ? 'Concluir' : 'Fechar'}</Button>}>{confirm.isSuccess ? <p role="status" className="text-sm text-text"><b className="text-ink">Acesso liberado.</b> A coleta já está na fila. Os primeiros números aparecem em alguns minutos.</p>
    : <ol className="space-y-5 text-sm text-text"><li className="space-y-2"><h3 className="font-bold text-ink">1. Gere o código</h3><p>O Google cria um código só para a conta do RevOps em {site.host}.</p>{code.isError && <Failure text={code.error.message} />}{code.data ? <><Filter label="Código"><div className="flex gap-2"><Input readOnly aria-label="Código" value={code.data.both} onFocus={(e) => e.target.select()} /><Button onClick={() => void copy(code.data!.both)}>Copiar</Button></div></Filter><details><summary className="cursor-pointer font-semibold text-primary-text">Ver a marcação completa</summary><div className="mt-2 flex gap-2"><Input readOnly aria-label="Marcação completa" value={code.data.tag} onFocus={(e) => e.target.select()} /><Button onClick={() => void copy(code.data!.tag)}>Copiar</Button></div></details></> : <Button variant="primary" loading={code.isPending} onClick={() => code.mutate()}>Gerar código</Button>}</li>
      <li className="space-y-1"><h3 className="font-bold text-ink">2. Cole no WordPress</h3><p>Em Configurações → BKT RevOps Forms, no campo Código do Google (plugin 1.7). Salve e limpe o cache do site.</p><p className="text-xs text-muted">Não apague outro código do Google que já esteja no site: os dois convivem.</p></li>
      <li className="space-y-2"><h3 className="font-bold text-ink">3. Confirme</h3>{confirm.isError && <Failure text={confirm.error.message} />}<Button variant={code.data ? 'primary' : 'secondary'} loading={confirm.isPending} onClick={() => confirm.mutate()}>Conferir e liberar</Button></li></ol>}</Modal>;
}
