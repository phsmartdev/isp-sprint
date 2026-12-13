/**
 * Relatório mensal de medição por empenho (ADR-092), no módulo de contratos: o quadro no formato do Financeiro
 * (Nº do empenho, código, item do órgão, especificação, und, valor unitário, medição do mês e saldo, com CAPEX/OPEX),
 * download em Excel e envio por e-mail com as notas de empenho originais anexadas.
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { FileText, Mail, Paperclip, Download } from 'lucide-react';
import type { MonthlyReport } from '@isp/domain';
import { api } from '../../lib/api';
import { fmtBRL } from '../../lib/format';
import { Button, FormField, Input, Notice, Select, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from './shared';
import { useRefresh, type Commitment } from './commitmentShared';

type ReportRes = { client: string; agency: string; contract: { number: string; object: string }; nes: { id: string; number: string; documentId: string | null }[]; fileName: string; subject: string; message: string; report: MonthlyReport; financeEmails: string[]; emailHtml?: string };

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const label = (c: string) => `${MONTHS[Number(c.slice(5, 7)) - 1]}/${c.slice(0, 4)}`;
const q = (q4: number) => (q4 / 10_000).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const emails = (t: string) => t.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

/** Competências para escolher: os últimos 12 meses (o padrão é o mês anterior até o dia 10, depois o mês corrente). */
function months(today: string) {
  const out: string[] = [];
  let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  for (let i = 0; i < 12; i++) { out.push(`${y}-${String(m).padStart(2, '0')}`); m--; if (!m) { m = 12; y--; } }
  return out;
}

export function MonthlyReportModal({ contractId, today, onClose }: { contractId: string; today: string; onClose: () => void }) {
  const toast = useToast();
  const opts = months(today);
  const [competence, setCompetence] = useState(Number(today.slice(8, 10)) <= 10 ? opts[1]! : opts[0]!);
  const [all, setAll] = useState(false);
  const [rec, setRec] = useState(true);
  const [sending, setSending] = useState(false);
  const r = useQuery({ queryKey: ['monthly-report', contractId, competence, all, rec], queryFn: () => api<ReportRes>(`/contracts/${contractId}/commitment-control/monthly-report?competence=${competence}&all=${all ? 1 : 0}&recurring=${rec ? 1 : 0}`) });
  const d = r.data;
  const rep = d?.report;
  const download = async () => {
    try {
      const res = await fetch(`/api/v1/contracts/${contractId}/commitment-control/monthly-report/xlsx?competence=${competence}&all=${all ? 1 : 0}&recurring=${rec ? 1 : 0}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Não foi possível gerar a planilha.');
      const blob = await res.blob();
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = d?.fileName ?? `medicao-${competence}.xlsx`; a.click(); URL.revokeObjectURL(a.href);
    } catch (e) { toast({ tone: 'error', message: errMsg(e) }); }
  };
  const missing = d?.nes.filter((n) => !n.documentId) ?? [];
  const th = 'border border-line bg-surface-2 px-2 py-1.5 text-center text-[11px] font-bold uppercase text-ink';
  const td = 'border border-line px-2 py-1 text-xs';
  return (
    <Modal open onClose={onClose} size="xl" title="Relatório mensal de medição"
      footer={<><span className="mr-auto text-sm">{rep ? <>Mês: <b className="num">{fmtBRL(rep.totals.monthCents)}</b> · saldo <b className="num">{fmtBRL(rep.totals.saldoCents)}</b></> : null}</span><Button onClick={onClose}>Fechar</Button><Button icon={<Download className="h-4 w-4" />} disabled={!rep?.groups.length} onClick={download}>Baixar Excel</Button><Button variant="primary" icon={<Mail className="h-4 w-4" />} disabled={!rep?.groups.length} onClick={() => setSending(true)}>Enviar ao Financeiro</Button></>}>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FormField label="Competência" htmlFor="mr-c"><Select id="mr-c" className="h-9 w-44" value={competence} onChange={(e) => setCompetence(e.target.value)}>{opts.map((c) => <option key={c} value={c}>{label(c)}</option>)}</Select></FormField>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Incluir itens das NEs sem consumo no mês</label>
        <label className="flex items-center gap-2 pb-2 text-sm" title="Mensalidades: franquia mensal × preço vigente. Não entram nas oportunidades de medição."><input type="checkbox" checked={rec} onChange={(e) => setRec(e.target.checked)} />Incluir serviços recorrentes (mensalidade)</label>
        {d && <p className="ml-auto pb-2 text-xs text-muted">{d.client} · Contrato {d.contract.number} · {rep?.measurements ?? 0} medição(ões) no mês</p>}
      </div>
      {!!rep?.open.length && <div className="mb-2"><Notice tone="warning">{rep.open.length} medição(ões) do mês ainda não atestada(s) pelo órgão: {rep.open.map((m) => m.title).join('; ')}. O relatório já as considera.</Notice></div>}
      {!!missing.length && <div className="mb-2"><Notice tone="warning">Sem a nota de empenho original anexada: {missing.map((n) => n.number).join(', ')}. Anexe na aba Empenhos (“Anexar NE original”) para ela ir no e-mail.</Notice></div>}
      {r.isLoading ? <p className="py-8 text-center text-sm text-muted">Montando o relatório…</p> : !rep?.groups.length ? <p className="py-8 text-center text-sm text-muted">Nenhuma medição em {label(competence)}. Lance as medições do mês (ou feche as vendas de consumo) e volte aqui.</p> : (
        <div className="max-h-[58vh] overflow-auto">
          <table className="w-full min-w-[980px] border-collapse">
            <thead className="sticky top-0 z-10">
              <tr><th colSpan={6} className="border border-line bg-surface px-2 py-1.5 text-center text-xs font-bold text-primary underline">RELAÇÃO DE ITENS</th><th colSpan={3} className={th}>Medição Mensal {label(competence).split('/')[0]!.replace(/^./, (c) => c.toUpperCase())}</th></tr>
              <tr><th className={th}>Nº do empenho</th><th className={th}>Código do item do empenho</th><th className={th}>Item da {d!.agency}</th><th className={th}>Especificação</th><th className={th}>Und</th><th className={th}>Valor unitário</th><th className={th}>Qtd</th><th className={th}>Valor total</th><th className={th}>Saldo</th></tr>
            </thead>
            <tbody>{rep.groups.map((g) => g.rows.map((x, i) => (
              <tr key={`${g.number}-${i}`}>
                {i === 0 && <td rowSpan={g.rows.length} className={clsx(td, 'text-center font-bold text-ink', !g.commitmentId && 'text-danger')}>{g.number}</td>}
                <td className={clsx(td, 'text-center')}>{x.code}</td>
                <td className={clsx(td, 'text-center')}>{x.itemNumber}</td>
                <td className={clsx(td, 'max-w-[380px]')}>{x.description}</td>
                <td className={clsx(td, 'text-center')}>{x.unit.toUpperCase()}</td>
                <td className={clsx(td, 'num whitespace-nowrap text-right')}>{fmtBRL(Math.round(x.price4 / 100))}</td>
                <td className={clsx(td, 'num text-center', !x.qty4 && 'text-muted')}>{q(x.qty4)}</td>
                <td className={clsx(td, 'num whitespace-nowrap text-right')}>{fmtBRL(x.valueCents)}</td>
                <td className={clsx(td, 'num text-center', x.saldo4 != null && x.saldo4 < 0 && 'bg-danger/15 font-semibold text-danger')}>{x.saldo4 == null ? '—' : q(x.saldo4)}</td>
              </tr>
            )))}</tbody>
            <tfoot>{([['VALOR TOTAL', 'TOTAL', rep.totals], ['VALOR CAPEX', 'TOTAL CAPEX', rep.totals.capex], ['VALOR OPEX', 'TOTAL OPEX', rep.totals.opex]] as const).map(([a, b, t]) => (
              <tr key={a} className="bg-surface-2 font-bold"><td colSpan={6} className={clsx(td, 'text-center')}>{a}</td><td className={clsx(td, 'text-center')}>{b}</td><td className={clsx(td, 'num whitespace-nowrap text-right')}>{fmtBRL(t.monthCents)}</td><td className={clsx(td, 'num whitespace-nowrap text-right')}>{fmtBRL(t.saldoCents)}</td></tr>
            ))}</tfoot>
          </table>
          <p className="mt-2 text-xs text-muted">Saldo: o que resta em cada item da NE ao fim do mês (nos totais, em R$). CAPEX = itens de fornecimento; OPEX = serviços sob demanda e recorrentes (classificação do item no contrato).</p>
        </div>
      )}
      {sending && d && <SendModal contractId={contractId} competence={competence} all={all} rec={rec} d={d} onClose={() => setSending(false)} />}
    </Modal>
  );
}

function SendModal({ contractId, competence, all, rec, d, onClose }: { contractId: string; competence: string; all: boolean; rec: boolean; d: ReportRes; onClose: () => void }) {
  const toast = useToast();
  const [to, setTo] = useState(d.financeEmails.join(', '));
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(d.subject);
  const [attachNes, setAttachNes] = useState(true);
  // corpo do e-mail editável (mensagem + quadro do relatório), como o Financeiro vai receber
  const body = useRef<HTMLDivElement>(null);
  const model = d.emailHtml ?? '';
  useEffect(() => { if (body.current && !body.current.innerHTML) body.current.innerHTML = model; }, [model]);
  const [files, setFiles] = useState<{ filename: string; contentType: string; dataBase64: string; size: number }[]>([]);
  const fileIn = useRef<HTMLInputElement>(null);
  const addFiles = async (list: FileList | null) => {
    const out: typeof files = [];
    for (const f of Array.from(list ?? [])) {
      if (f.size > 10_000_000) { toast({ tone: 'error', message: `${f.name} passa de 10 MB.` }); continue; }
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      out.push({ filename: f.name, contentType: f.type || 'application/octet-stream', dataBase64: btoa(bin), size: f.size });
    }
    setFiles((x) => [...x, ...out].slice(0, 10));
  };
  const downloadHtml = () => {
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${subject.replace(/</g, '&lt;')}</title></head><body>${body.current?.innerHTML ?? model}</body></html>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    a.download = `${d.fileName.replace(/\.xlsx$/i, '')}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const send = useMutation({
    mutationFn: () => api<{ attachments: number; missingNes: string[] }>(`/contracts/${contractId}/commitment-control/monthly-report/send`, { method: 'POST', body: { competence, all, recurring: rec, to: emails(to), cc: emails(cc), subject, html: body.current?.innerHTML || undefined, attachNes, files: files.map(({ size: _s, ...f }) => f) } }),
    onSuccess: (x) => { toast({ tone: 'success', message: `Relatório enviado com ${x.attachments} anexo(s)${x.missingNes.length ? ` (sem a nota original: ${x.missingNes.join(', ')})` : ''}` }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  const withDoc = d.nes.filter((n) => n.documentId);
  const kb = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
  return (
    <Modal open onClose={onClose} size="lg" title={`Enviar relatório de ${label(competence)}`} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" icon={<Mail className="h-4 w-4" />} disabled={!emails(to).length} loading={send.isPending} onClick={() => send.mutate()}>Enviar</Button></>}>
      <div className="space-y-3">
        <FormField label="Para" htmlFor="mr-to" required hint={d.financeEmails.length ? 'Preenchido com o setor Financeiro; separe por vírgula' : 'Ninguém no setor Financeiro: informe os e-mails, separados por vírgula'}><Input id="mr-to" value={to} onChange={(e) => setTo(e.target.value)} /></FormField>
        <FormField label="Cópia" htmlFor="mr-cc"><Input id="mr-cc" value={cc} onChange={(e) => setCc(e.target.value)} /></FormField>
        <FormField label="Assunto" htmlFor="mr-s"><Input id="mr-s" value={subject} onChange={(e) => setSubject(e.target.value)} /></FormField>
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-ink">E-mail (editável)</span>
            <span className="text-xs text-muted">Clique no texto ou no quadro para editar; vai assim para o Financeiro.</span>
            <span className="ml-auto flex gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => { if (body.current) body.current.innerHTML = model; }}>Restaurar modelo</Button>
              <Button size="sm" variant="ghost" icon={<Download className="h-4 w-4" />} onClick={downloadHtml}>Baixar HTML</Button>
            </span>
          </div>
          <div ref={body} contentEditable suppressContentEditableWarning role="textbox" aria-multiline aria-label="Corpo do e-mail" className="max-h-[45vh] overflow-auto border border-line bg-white p-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-primary/40" />
        </div>
        <div className="border border-line bg-surface-2 p-2 text-sm">
          <p className="mb-1 flex items-center gap-1.5 font-semibold text-ink"><Paperclip className="h-4 w-4" />Anexos</p>
          <p className="flex items-center gap-1.5"><FileText className="h-4 w-4 text-muted" />{d.fileName}</p>
          <label className="mt-1 flex items-center gap-2"><input type="checkbox" checked={attachNes} onChange={(e) => setAttachNes(e.target.checked)} />Notas de empenho originais ({withDoc.length} de {d.nes.length})</label>
          {attachNes && d.nes.length > withDoc.length && <p className="mt-1 text-xs text-[#C2610C]">Sem a nota original: {d.nes.filter((n) => !n.documentId).map((n) => n.number).join(', ')}.</p>}
          {files.length > 0 && <ul className="mt-1 space-y-0.5">{files.map((f, i) => (
            <li key={`${f.filename}-${i}`} className="flex items-center gap-1.5"><FileText className="h-4 w-4 text-muted" /><span className="min-w-0 flex-1 truncate">{f.filename}</span><span className="text-xs text-muted">{kb(f.size)}</span><button type="button" className="text-xs text-[#B42318] underline" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>tirar</button></li>
          ))}</ul>}
          <input ref={fileIn} type="file" multiple className="hidden" aria-label="Anexar arquivos" onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
          <Button size="sm" variant="ghost" className="mt-1" icon={<Paperclip className="h-4 w-4" />} disabled={files.length >= 10} onClick={() => fileIn.current?.click()}>Anexar arquivos</Button>
          <p className="text-2xs text-muted">Até 10 arquivos, 10 MB cada (20 MB no total com o relatório e as NEs).</p>
        </div>
      </div>
    </Modal>
  );
}

/** Nota de empenho original no cartão da NE: anexar (PDF ou imagem), ver e trocar. */
export function NeOriginal({ c, contractId, canManage }: { c: Commitment; contractId: string; canManage: boolean }) {
  const toast = useToast();
  const refresh = useRefresh(contractId);
  const file = useRef<HTMLInputElement>(null);
  const up = useMutation({
    mutationFn: async (f: File) => {
      if (f.size > 10_000_000) throw new Error('Arquivo maior que 10 MB.');
      const mime = f.type === 'application/pdf' || /\.pdf$/i.test(f.name) ? 'application/pdf' : f.type === 'image/png' ? 'image/png' : f.type === 'image/jpeg' ? 'image/jpeg' : null;
      if (!mime) throw new Error('Envie a NE em PDF, PNG ou JPG.');
      const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Não foi possível ler o arquivo.')); r.readAsDataURL(f); });
      const doc = await api<{ id: string }>(`/contracts/${contractId}/documents`, { method: 'POST', body: { category: 'NOTA DE EMPENHO', docDate: c.issuedOn, summary: c.number, mime, data } });
      await api(`/contracts/${contractId}/commitment-control/commitments/${c.id}/document`, { method: 'PUT', body: { documentId: doc.id } });
    },
    onSuccess: () => { refresh(); toast({ tone: 'success', message: `Nota original da ${c.number} anexada` }); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <span className="inline-flex items-center gap-2 text-xs">
      {c.documentId
        ? <a className="inline-flex items-center gap-1 font-semibold text-primary hover:underline" href={`/api/v1/contracts/${contractId}/documents/${c.documentId}/download`}><FileText className="h-3.5 w-3.5" />NE original</a>
        : <span className="text-[#C2610C]">Sem a NE original</span>}
      {canManage && !c.cancelledAt && <>
        <input ref={file} type="file" accept="application/pdf,image/png,image/jpeg" className="hidden" aria-label={`Arquivo da nota ${c.number}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) up.mutate(f); }} />
        <button type="button" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline disabled:opacity-50" disabled={up.isPending} onClick={() => file.current?.click()}><Paperclip className="h-3.5 w-3.5" />{up.isPending ? 'Enviando…' : c.documentId ? 'Trocar' : 'Anexar NE original'}</button>
      </>}
    </span>
  );
}
