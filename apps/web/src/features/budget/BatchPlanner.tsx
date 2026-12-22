import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { fmtBRL } from '../../lib/format';
import { Button, Input, Select } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/overlay';
import { errMsg, type Structure } from './shared';

type Kind = 'recorrente' | 'pontual' | 'investimento';
type GridRow = { key: string; accountId: string; what: string; justification: string; expenseType: Kind; amounts: string[] };
const fresh = (): GridRow => ({ key: crypto.randomUUID(), accountId: '', what: '', justification: '', expenseType: 'pontual', amounts: Array<string>(12).fill('') });
const months = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
export function centsFromCell(input: string): number | null {
  const raw = input.trim().replace(/^R\$\s*/, '').replace(/\s/g, '');
  if (raw === '') return 0;
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(raw)) return null;
  const n = Math.round(Number(raw.replace(/\./g,'').replace(',','.'))*100);
  return Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000_000 ? n : null;
}

export function BatchPlanner({ st, year, ccId, onClose }: { st: Structure; year: number; ccId: string; onClose: () => void }) {
  const [rows, setRows] = useState<GridRow[]>([fresh()]);
  const [requestId] = useState(() => crypto.randomUUID());
  const [pasteError, setPasteError] = useState('');
  const accounts = st.accounts.filter((a) => a.leaf && a.active);
  const toast = useToast(), qc = useQueryClient();
  const values = rows.map((r) => r.amounts.map(centsFromCell));
  const count = values.flat().filter((n) => n !== null && n > 0).length;
  const total = values.flat().reduce<number>((n,x) => n+(x??0),0);
  const ready = count>0 && count<=120 && rows.every((r,i) => r.accountId && r.what.trim().length>=3 && r.justification.trim().length>=3 && values[i]!.every((x)=>x!==null) && values[i]!.some((x)=>(x??0)>0));
  const mutation = useMutation({ mutationFn: () => api<{created:number;totalCents:number}>('/budget/central/plan-batch',{method:'POST',body:{ costCenterId:ccId,year,requestId,rows:rows.map((r,i)=>({accountId:r.accountId,what:r.what,justification:r.justification,expenseType:r.expenseType,amounts:values[i]}))}}), onSuccess: (r)=>{void qc.invalidateQueries({queryKey:['budget']});toast({tone:'success',message:`${r.created} lançamentos criados • ${fmtBRL(r.totalCents)}`});onClose();},onError:(err)=>toast({tone:'error',message:errMsg(err)}) });
  const patch=(key:string,p:Partial<GridRow>)=>setRows((old)=>old.map((r)=>r.key===key?{...r,...p}:r));
  const paste=(text:string)=>{
    setPasteError('');
    const lines=text.trimEnd().split(/\r?\n/).filter((x)=>x.trim());
    const parsed=lines.map((line)=>line.split('\t'));
    const data=parsed[0]?.[0]?.trim().toLowerCase()==='descrição'?parsed.slice(1):parsed;
    if(!data.length||data.length>25||data.some((r)=>r.length!==16)){setPasteError('Cole até 25 linhas com 16 colunas: descrição, código da conta, natureza, justificativa e janeiro a dezembro.');return;}
    const imported:GridRow[]=[];
    for(const row of data){
      const account=accounts.find((a)=>a.code===row[1]?.trim());
      const nature=row[2]?.trim().toLowerCase() as Kind;
      if(!account||!['recorrente','pontual','investimento'].includes(nature)||row.slice(4).some((x)=>centsFromCell(x)===null)){setPasteError('Conta, natureza ou valor inválido. Corrija a planilha e cole novamente.');return;}
      imported.push({key:crypto.randomUUID(),accountId:account.id,what:row[0]!,expenseType:nature,justification:row[3]!,amounts:row.slice(4)});
    }
    if(rows.some((r)=>r.what.trim()||r.amounts.some(Boolean))){setPasteError('Para importar sem substituir dados digitados, abra uma grade vazia.');return;}
    setRows(imported);
  };
  return <section className="card space-y-3 p-4" aria-label="Planejamento em grade">
    <header className="flex flex-wrap justify-between gap-2"><div><h2 className="font-bold text-ink">Planejamento em grade · {year}</h2><p className="text-xs text-muted">Até 25 linhas, 120 lançamentos. Valores em reais; nenhum lançamento é autorizado automaticamente.</p></div><Button variant="ghost" disabled={mutation.isPending} onClick={onClose}>Fechar grade</Button></header>
    <textarea aria-label="Colar planilha" placeholder="Cole do Excel: descrição | código da conta | natureza | justificativa | Jan…Dez (colunas separadas por tabulação)" className="w-full rounded border border-line bg-surface px-3 py-2 text-sm" rows={2} value="" disabled={mutation.isPending} onPaste={(event)=>{event.preventDefault();paste(event.clipboardData.getData('text/plain'));}} onChange={()=>{}} />
    <p className="text-xs text-muted">Natureza: recorrente, pontual ou investimento. Ex.: 1.500,00. A grade pode ser revisada antes de salvar.</p>{pasteError&&<p role="alert" className="text-sm text-danger">{pasteError}</p>}
    <div className="overflow-x-auto"><table className="min-w-[1800px] w-full text-sm"><thead><tr className="bg-surface-2 text-xs text-muted">{['Descrição','Conta','Natureza','Justificativa',...months,'Total',''].map((m,i)=><th key={i} className="px-2 py-2 text-left">{m}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={r.key} className="border-b border-line">
      <td className="min-w-[190px] p-1"><Input aria-label={`Descrição ${i+1}`} value={r.what} disabled={mutation.isPending} onChange={(ev)=>patch(r.key,{what:ev.target.value})}/></td><td className="min-w-[190px] p-1"><Select aria-label={`Conta ${i+1}`} value={r.accountId} disabled={mutation.isPending} onChange={(ev)=>patch(r.key,{accountId:ev.target.value})}><option value="">Selecione</option>{accounts.map((a)=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Select></td>
      <td className="min-w-[125px] p-1"><Select aria-label={`Natureza ${i+1}`} value={r.expenseType} disabled={mutation.isPending} onChange={(ev)=>patch(r.key,{expenseType:ev.target.value as Kind})}><option value="pontual">Pontual</option><option value="recorrente">Recorrente</option><option value="investimento">Investimento</option></Select></td>
      <td className="min-w-[200px] p-1"><Input aria-label={`Justificativa ${i+1}`} value={r.justification} disabled={mutation.isPending} onChange={(ev)=>patch(r.key,{justification:ev.target.value})}/></td>{r.amounts.map((v,j)=><td className="min-w-[90px] p-1" key={j}><Input aria-label={`${months[j]} linha ${i+1}`} inputMode="decimal" aria-invalid={values[i]![j]===null} disabled={mutation.isPending} value={v} onChange={(ev)=>patch(r.key,{amounts:r.amounts.map((x,k)=>k===j?ev.target.value:x)})} onPaste={(ev)=>{const pasted=ev.clipboardData.getData('text/plain').trimEnd().split('\t');if(pasted.length>1){ev.preventDefault();patch(r.key,{amounts:r.amounts.map((x,k)=>k>=j&&k<j+pasted.length?pasted[k-j]!:x)});}}}/></td>)}
      <td className="px-2 num font-semibold whitespace-nowrap">{fmtBRL(values[i]!.reduce<number>((a,x)=>a+(x??0),0))}</td><td><Button variant="ghost" disabled={mutation.isPending||rows.length===1} onClick={()=>setRows((old)=>old.filter((x)=>x.key!==r.key))}>Remover</Button></td></tr>)}</tbody></table></div>
    <div className="flex flex-wrap items-center gap-3"><Button variant="outline" disabled={mutation.isPending||rows.length>=25} onClick={()=>setRows((old)=>[...old,fresh()])}>Adicionar linha</Button><span className="text-sm text-muted">{count} lançamentos · <b className="num text-ink">{fmtBRL(total)}</b></span><Button variant="primary" disabled={!ready} loading={mutation.isPending} onClick={()=>mutation.mutate()}>Salvar planejamento em lote</Button></div>
  </section>;
}

export function DraftGrid({ccId, rows, onClose}:{ccId:string; rows:{id:string;what:string;month:string;qty:string;unitCents:number;rowVersion:number}[];onClose:()=>void}){
  const qc=useQueryClient(),toast=useToast();
  const [values,setValues]=useState<Record<string,string>>({});
  const changes=rows.filter((r)=>values[r.id]!==undefined&&centsFromCell(values[r.id]!)!==r.unitCents).map((r)=>({id:r.id,rowVersion:r.rowVersion,unitCents:centsFromCell(values[r.id]!) }));
  const ready=changes.length>0&&changes.length<=120&&changes.every((x)=>x.unitCents!==null&&x.unitCents>0);
  const mutation=useMutation({mutationFn:()=>api<{updated:number}>('/budget/central/update-drafts',{method:'POST',body:{costCenterId:ccId,items:changes}}),onSuccess:(r)=>{void qc.invalidateQueries({queryKey:['budget']});toast({tone:'success',message:`${r.updated} rascunhos atualizados`});onClose();},onError:(err)=>toast({tone:'error',message:errMsg(err)})});
  return <section className="card space-y-3"><header className="flex justify-between gap-2"><div><h2 className="font-bold text-ink">Editar valores planejados em lote</h2><p className="text-xs text-muted">Somente rascunhos editáveis; quantidades são preservadas. Valores aprovados exigem revisão.</p></div><Button variant="ghost" disabled={mutation.isPending} onClick={onClose}>Fechar</Button></header><div className="max-h-[480px] overflow-auto"><table className="w-full text-sm"><thead className="sticky top-0 bg-surface-2"><tr>{['Lançamento','Competência','Quantidade','Valor unitário vigente','Novo valor unitário'].map((l)=><th className="px-3 py-2 text-left text-xs text-muted" key={l}>{l}</th>)}</tr></thead><tbody>{rows.map((r)=><tr key={r.id} className="border-b border-line"><td className="px-3 py-2">{r.what}</td><td className="px-3 py-2">{r.month}</td><td className="px-3 py-2">{r.qty}</td><td className="px-3 py-2 num">{fmtBRL(r.unitCents)}</td><td className="px-3 py-2"><Input aria-label={`Novo valor de ${r.what} ${r.month}`} inputMode="decimal" disabled={mutation.isPending} value={values[r.id]??(r.unitCents/100).toFixed(2).replace('.',',')} onChange={(ev)=>setValues((old)=>({...old,[r.id]:ev.target.value}))}/></td></tr>)}</tbody></table></div><div className="flex items-center gap-2"><Button variant="primary" loading={mutation.isPending} disabled={!ready} onClick={()=>mutation.mutate()}>Salvar {changes.length} alterações</Button><span className="text-xs text-muted">Até 120 alterações por operação.</span></div></section>;
}
