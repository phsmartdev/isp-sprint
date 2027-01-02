/**
 * Aprendizado complementar (ADR-150): cursos complementares (com certificado) e livros lidos, enviados pela própria
 * pessoa e validados pela liderança. Vale o que soma às funções ou habilidades da pessoa para o negócio: a pessoa
 * explica como, e quem valida confere. Curso validado vira pontos extras se a regra aprovada der pontos por certificado;
 * livro fica registrado e validado (sem pontos na regra atual).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Award, BookOpen, FileText, GraduationCap } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { Button, Chip, EmptyState, FormField, Input, Select, Textarea } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';

type Rule = { pointsPerCertificate: number; pointsPerHourTenths: number; maxHoursCounted: number; monthlyCapPoints: number };
type Kind = 'curso' | 'livro';
type Cert = {
  id: string; userName: string; kind: Kind; title: string; institution: string; author: string | null; pages: number | null; relevance: string | null; area: string; hours: number; completedOn: string;
  fileName: string | null; status: 'pendente' | 'aprovado' | 'recusado'; decidedBy: string | null; approvedOn: string | null; decisionNote: string | null; points: number | null;
};
type Resp = { rule: Rule | null; areas: string[]; canValidate: boolean; mine: Cert[]; toValidate: Cert[] };
const n1 = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const TONE = { pendente: 'yellow', aprovado: 'green', recusado: 'red' } as const;
const LABEL = { pendente: 'Aguardando validação', aprovado: 'Validado', recusado: 'Recusado' } as const;
const fileUrl = (id: string) => `/api/v1/times/certificados/${id}/arquivo`;
const RELEVANCE_MIN = 30;

const detail = (c: Cert) => c.kind === 'livro'
  ? [c.author, c.pages ? `${c.pages} páginas` : null, `${c.hours} h de leitura`, c.area, `lido em ${fmtDate(c.completedOn)}`].filter(Boolean).join(' · ')
  : [c.institution, c.area, `${c.hours} h`, fmtDate(c.completedOn)].join(' · ');

function Title({ c }: { c: Cert }) {
  const Icon = c.kind === 'livro' ? BookOpen : GraduationCap;
  return c.fileName
    ? <a href={fileUrl(c.id)} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 font-semibold text-ink hover:text-primary"><Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />{c.title}<FileText className="h-3.5 w-3.5 text-muted" aria-label="abrir arquivo" /></a>
    : <span className="flex items-center gap-1.5 font-semibold text-ink"><Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />{c.title}</span>;
}

export function CertificatesPanel() {
  const q = useQuery({ queryKey: ['certificados'], queryFn: () => api<Resp>('/times/certificados') });
  const [open, setOpen] = useState<Kind | null>(null);
  const d = q.data;
  if (!d) return null;
  return (
    <section aria-label="Certificados de cursos" className="card space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 font-bold text-ink"><Award className="h-5 w-5 text-primary" aria-hidden />Cursos complementares e livros lidos</h2>
          <p className="text-sm text-muted">Envie o que você estudou para a liderança validar. Vale o conteúdo que soma às suas funções ou às habilidades que o negócio precisa: explique como, no envio.</p>
          <p className="mt-1 text-xs text-muted">{d.rule ? `Curso validado vale ${n1(d.rule.pointsPerCertificate)} pts + ${n1(d.rule.pointsPerHourTenths / 10)} pt por hora (até ${d.rule.maxHoursCounted} h), com teto de ${n1(d.rule.monthlyCapPoints)} pts no mês. Livro validado fica no seu histórico (sem pontos na regra atual).` : 'A regra aprovada ainda não dá pontos por certificado: a validação fica registrada no seu histórico de desenvolvimento.'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={<GraduationCap className="h-4 w-4" />} onClick={() => setOpen('curso')}>Enviar certificado</Button>
          <Button variant="outline" icon={<BookOpen className="h-4 w-4" />} onClick={() => setOpen('livro')}>Registrar livro lido</Button>
        </div>
      </div>
      {d.mine.length ? (
        <ul aria-label="Meus certificados" className="divide-y divide-line border border-line">
          {d.mine.map((c) => (
            <li key={c.id} className="space-y-1 px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <Title c={c} />
                <span className="text-muted">{detail(c)}</span>
                <Chip tone={TONE[c.status]}>{LABEL[c.status]}</Chip>
                {c.status === 'aprovado' && c.points ? <span className="num font-semibold text-[#15803D]">+{n1(c.points)} pts</span> : null}
              </div>
              {c.status === 'recusado' && c.decisionNote && <p className="text-xs text-danger">Motivo: {c.decisionNote}</p>}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">Você ainda não enviou cursos nem livros.</p>}
      {d.canValidate && <Validate items={d.toValidate} />}
      {open && <SubmitModal kind={open} rule={d.rule} areas={d.areas} onClose={() => setOpen(null)} />}
    </section>
  );
}

function SubmitModal({ kind: initial, rule, areas, onClose }: { kind: Kind; rule: Rule | null; areas: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>(initial);
  const [f, setF] = useState({ title: '', institution: '', author: '', pages: '', area: areas[0] ?? '', hours: '', completedOn: '', relevance: '' });
  const [file, setFile] = useState<File | null>(null);
  const hours = Number(f.hours) || 0;
  const pts = rule ? rule.pointsPerCertificate + (Math.min(hours, rule.maxHoursCounted) * rule.pointsPerHourTenths) / 10 : 0;
  const book = kind === 'livro';
  const relevanceOk = f.relevance.trim().length >= RELEVANCE_MIN;
  const ready = !!f.title.trim() && !!f.area && !!hours && !!f.completedOn && relevanceOk && (book ? f.author.trim().length >= 2 : f.institution.trim().length >= 2 && !!file);
  const m = useMutation({
    mutationFn: async () => {
      if (file && file.size > 3 * 1024 * 1024) throw new Error('Arquivo acima de 3 MB.');
      const data = file ? await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = rej; r.readAsDataURL(file); }) : null;
      return api('/times/certificados', { method: 'POST', body: {
        kind, title: f.title.trim(), institution: f.institution.trim(), author: book ? f.author.trim() : null, pages: book && Number(f.pages) > 0 ? Number(f.pages) : null,
        area: f.area, hours, completedOn: f.completedOn, relevance: f.relevance.trim(), fileName: file?.name ?? null, data,
      } });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['certificados'] }); toast({ tone: 'success', message: book ? 'Livro enviado para validação' : 'Certificado enviado para validação' }); onClose(); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <Modal open onClose={onClose} title={book ? 'Registrar livro lido' : 'Enviar certificado'} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={m.isPending} disabled={!ready} onClick={() => m.mutate()}>Enviar para validação</Button></>}>
      <div role="radiogroup" aria-label="O que você está enviando" className="mb-4 grid grid-cols-2 border border-line">
        {([['curso', 'Curso com certificado', GraduationCap], ['livro', 'Livro lido', BookOpen]] as const).map(([k, l, Icon]) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={clsx('flex min-h-10 items-center justify-center gap-2 text-sm font-semibold', kind === k ? 'bg-primary text-on-primary' : 'text-text hover:bg-surface-2')}><Icon className="h-4 w-4" aria-hidden />{l}</button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={book ? 'Livro' : 'Curso'} htmlFor="ce-t" required className="sm:col-span-2"><Input id="ce-t" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} /></FormField>
        {book
          ? <>
              <FormField label="Autor" htmlFor="ce-au" required><Input id="ce-au" value={f.author} maxLength={200} onChange={(e) => setF({ ...f, author: e.target.value })} /></FormField>
              <FormField label="Páginas" htmlFor="ce-pg"><Input id="ce-pg" type="number" min={1} max={5000} value={f.pages} onChange={(e) => setF({ ...f, pages: e.target.value })} /></FormField>
            </>
          : <FormField label="Instituição" htmlFor="ce-i" required><Input id="ce-i" value={f.institution} maxLength={200} onChange={(e) => setF({ ...f, institution: e.target.value })} /></FormField>}
        <FormField label="Área" htmlFor="ce-a" required hint="setores e times do seu cadastro"><Select id="ce-a" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })}>{areas.map((a) => <option key={a} value={a}>{a}</option>)}</Select></FormField>
        <FormField label={book ? 'Horas de leitura (aprox.)' : 'Carga horária (h)'} htmlFor="ce-h" required><Input id="ce-h" type="number" min={1} max={2000} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></FormField>
        <FormField label={book ? 'Terminei de ler em' : 'Concluído em'} htmlFor="ce-d" required><Input id="ce-d" type="date" value={f.completedOn} onChange={(e) => setF({ ...f, completedOn: e.target.value })} /></FormField>
        <FormField label="Como este conteúdo soma às suas funções ou habilidades para o negócio?" htmlFor="ce-r" required className="sm:col-span-2"
          hint={relevanceOk ? 'Quem valida confere se o conteúdo é da sua área e útil para o negócio.' : `Explique o que você aplica no trabalho (mínimo de ${RELEVANCE_MIN} caracteres, faltam ${RELEVANCE_MIN - f.relevance.trim().length}).`}>
          <Textarea id="ce-r" rows={3} maxLength={1500} value={f.relevance} placeholder={book ? 'Ex.: técnicas de negociação que uso nas propostas para órgãos públicos…' : 'Ex.: configuração de BGP que uso no atendimento de clientes dedicados…'} onChange={(e) => setF({ ...f, relevance: e.target.value })} />
        </FormField>
        <FormField label={book ? 'Foto da capa ou resumo (opcional, PDF, PNG ou JPG até 3 MB)' : 'Certificado (PDF, PNG ou JPG até 3 MB)'} htmlFor="ce-f" required={!book} className="sm:col-span-2"><input id="ce-f" type="file" accept="application/pdf,image/png,image/jpeg" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></FormField>
      </div>
      {!areas.length && <p className="mt-3 text-sm text-danger">Seu cadastro não tem setor nem time. Peça à administração para completar.</p>}
      <p className="mt-3 border-l-4 border-lime bg-surface-2 px-3 py-2 text-sm">
        {book ? 'Validado, o livro entra no seu histórico de desenvolvimento.' : rule ? <>Validado, este certificado vale <strong className="num">{n1(pts)} pts</strong> (respeitando o teto de {n1(rule.monthlyCapPoints)} pts no mês).</> : 'Validado, o curso entra no seu histórico de desenvolvimento. A regra aprovada ainda não dá pontos por certificado.'}
      </p>
    </Modal>
  );
}

function Validate({ items }: { items: Cert[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [refuse, setRefuse] = useState<Cert | null>(null);
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: (x: { id: string; approve: boolean; note?: string }) => api(`/times/certificados/${x.id}/decisao`, { method: 'POST', body: { approve: x.approve, note: x.note ?? null } }),
    onSuccess: (_r, x) => { void qc.invalidateQueries({ queryKey: ['certificados'] }); void qc.invalidateQueries({ queryKey: ['gamification'] }); toast({ tone: 'success', message: x.approve ? 'Validado' : 'Recusado' }); setRefuse(null); setNote(''); },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  return (
    <div className="space-y-2 border-t border-line pt-3">
      <h3 className="text-sm font-semibold text-ink">Para validar ({items.length})</h3>
      {!items.length ? <EmptyState title="Nada para validar" description="Os cursos e livros enviados pelo seu time aparecem aqui." /> : (
        <ul aria-label="Certificados para validar" className="divide-y divide-line border border-line">
          {items.map((c) => (
            <li key={c.id} aria-label={`${c.kind === 'livro' ? 'Livro' : 'Certificado'} ${c.title}`} className="space-y-1.5 px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-semibold text-ink">{c.userName}</span>
                <Title c={c} />
                <span className="text-muted">{detail(c)}</span>
                {c.points != null && <span className="num text-muted">vale {n1(c.points)} pts</span>}
                <span className="ml-auto flex gap-2"><Button size="sm" onClick={() => setRefuse(c)}>Recusar</Button><Button size="sm" variant="primary" loading={m.isPending} onClick={() => m.mutate({ id: c.id, approve: true })}>Validar</Button></span>
              </div>
              {c.relevance && <p className="border-l-2 border-primary/40 pl-2 text-xs text-text"><span className="font-semibold">Como soma à função:</span> {c.relevance}</p>}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">Confira se o conteúdo soma às funções ou às habilidades da pessoa para o negócio e se o certificado é legítimo. Ninguém valida o próprio envio.</p>
      {refuse && (
        <Modal open onClose={() => setRefuse(null)} title={refuse.kind === 'livro' ? 'Recusar livro' : 'Recusar certificado'} footer={<><Button onClick={() => setRefuse(null)}>Cancelar</Button><Button variant="danger" disabled={!note.trim()} loading={m.isPending} onClick={() => m.mutate({ id: refuse.id, approve: false, note })}>Recusar</Button></>}>
          <FormField label="Motivo" htmlFor="ce-n" required hint="a pessoa vê o motivo"><Textarea id="ce-n" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
        </Modal>
      )}
    </div>
  );
}
