/**
 * Mapeamento simples (padrão): uma linha por campo da origem, em português, com exemplos reais, e um seletor
 * "Vai para no BKT RevOps". Quem escolhe aprova — não há segunda etapa de aprovação. Dá para criar um campo
 * personalizado novo na hora, traduzir valores de listas e responder o que falta (campos obrigatórios) sem sair da tela.
 * O modo avançado (MappingEditor) continua disponível para composições, condições e transformações.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, ListTree, Search, Sparkles, Wand2 } from 'lucide-react';
import {
  DEFAULT_POLICY, FIELD_TYPE_LABELS, REF_TABLE_KEY, TARGET_ENTITIES, targetFieldHelp, TARGET_ENTITY_LABELS, enumMismatch, friendlySourceLabel, quickFieldMapping, suggestMappings,
  type EntityMapping, type EquivalenceTable, type FieldMapping, type ImportConfig, type TargetEntity, type TargetField,
} from '@isp/domain';
import { api } from '../../lib/api';
import { Button, Chip, FormField, Input, LoadingRows, Notice, Select } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/overlay';
import { errMsg } from '../contracts/shared';
import { TablesEditor } from './MappingEditor';
import { useImportSchema, type DiscoveredField } from './shared';

const uid = () => Math.random().toString(36).slice(2, 9);
const NEW = '__novo__';
const SOURCE_ENTITY_LABELS: Record<string, string> = { organizations: 'Empresas', deals: 'Negociações', contacts: 'Contatos', tasks: 'Tarefas', activities: 'Anotações' };
const CUSTOM_TYPES: [string, string][] = [['texto', 'Texto'], ['texto_longo', 'Texto longo'], ['numero', 'Número'], ['moeda', 'Dinheiro (R$)'], ['data', 'Data'], ['sim_nao', 'Sim ou não']];
const typeFor = (d: DiscoveredField | undefined) => (d?.type === 'numero' ? 'numero' : d?.type === 'data' ? 'data' : d?.type === 'booleano' ? 'sim_nao' : (d?.samples[0]?.length ?? 0) > 120 ? 'texto_longo' : 'texto');
/** a correspondência "simples" de um campo: uma origem só, direta ou por tabela */
const isSimple = (f: FieldMapping) => (f.kind === 'direta' || f.kind === 'equivalencia') && f.sources.length === 1;

export function SimpleMapping({ config, onChange, connectorId, readOnly = false }: { config: ImportConfig; onChange: (c: ImportConfig) => void; connectorId: string | null; readOnly?: boolean }) {
  const schema = useImportSchema();
  const qc = useQueryClient();
  const toast = useToast();
  const disc = useQuery({ queryKey: ['import', 'discover', connectorId], enabled: !!connectorId, queryFn: () => api<{ entities: { key: string; label: string; suggestedTarget: string | null }[]; fields: Record<string, DiscoveredField[]> }>(`/admin/import/connectors/${connectorId}/discover`), staleTime: 300_000, retry: false });
  const suggest = useMutation({
    mutationFn: () => api<ImportConfig>('/admin/import/templates/suggest', { method: 'POST', body: { connectorId } }),
    // sugestões sem empate ou dúvida já entram aprovadas; as duvidosas ficam marcadas para a pessoa olhar
    onSuccess: (c) => onChange({ ...c, tables: [...config.tables.filter((t) => !c.tables.some((x) => x.key === t.key)), ...c.tables], entities: c.entities.map((e) => ({ ...e, fields: e.fields.map((f) => ({ ...f, approved: (f.confidence ?? 0) >= 0.8 && !/empate|também sugerido/.test(f.reason ?? '') })) })) }),
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });
  // configuração vazia: já busca as sugestões (a pessoa não precisa saber que existe o botão)
  useEffect(() => { if (!readOnly && connectorId && !config.entities.length && !suggest.isPending && !suggest.isSuccess) suggest.mutate(); }, [connectorId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [showEmpty, setShowEmpty] = useState(false);
  const [creating, setCreating] = useState<{ path: string; label: string; type: string } | null>(null);
  const [translating, setTranslating] = useState<{ field: FieldMapping; tf: TargetField } | null>(null);
  const [exploring, setExploring] = useState<string | null>(null);

  const em = config.entities[tab];
  const sch = schema.data?.schema;
  const targets: TargetField[] = em && sch ? sch[em.target] : [];
  const discovered = em ? disc.data?.fields[em.source] ?? [] : [];
  const setEm = (x: EntityMapping) => onChange({ ...config, entities: config.entities.map((e, i) => (i === tab ? x : e)) });
  const usedBy = useMemo(() => new Map((em?.fields ?? []).filter(isSimple).map((f) => [f.target, f.sources[0]!])), [em]);

  const createField = useMutation({
    mutationFn: (x: { path: string; label: string; type: string }) => api<{ key: string; schema: Record<TargetEntity, TargetField[]> }>('/admin/import/custom-field', { method: 'POST', body: { entity: em!.target, label: x.label, type: x.type } }).then((r) => ({ ...r, path: x.path })),
    onSuccess: (r) => {
      qc.setQueryData(['import', 'schema'], (old: unknown) => (old && typeof old === 'object' ? { ...(old as object), schema: r.schema } : old));
      void qc.invalidateQueries({ queryKey: ['import', 'schema'] });
      const tf = r.schema[em!.target].find((f) => f.key === r.key);
      if (tf) choose(r.path, tf);
      setCreating(null);
      toast({ tone: 'success', message: `Campo “${tf?.label ?? r.key}” criado no BKT RevOps e ligado` });
    },
    onError: (e) => toast({ tone: 'error', message: errMsg(e) }),
  });

  if (schema.isLoading || (suggest.isPending && !config.entities.length)) return <div className="space-y-2"><p className="text-sm text-muted">Lendo os campos da origem e sugerindo as ligações…</p><LoadingRows rows={6} /></div>;
  // dados da origem que ainda não estão no mapeamento (ex.: uma aba de planilha): a pessoa diz o que eles são
  const loose = (disc.data?.entities ?? []).filter((e) => !config.entities.some((x) => x.source === e.key));
  const addEntity = (source: string, target: TargetEntity) => {
    const found = disc.data?.fields[source] ?? [];
    const fields: FieldMapping[] = sch ? suggestMappings(found as Parameters<typeof suggestMappings>[0], sch[target]).map((x) => ({ id: uid(), target: x.target, kind: 'direta' as const, sources: [x.source], transforms: [], approved: !x.ambiguous, confidence: x.confidence, reason: x.reason }))
      .map((f) => { const tf = sch[target].find((y) => y.key === f.target); return tf ? { ...quickFieldMapping(tf, f.sources[0]!, found.find((d) => d.path === f.sources[0])?.samples[0], config.tables, f.id), approved: f.approved, confidence: f.confidence, reason: f.reason } : f; }) : [];
    // etapa/origem/filial sugeridas precisam da tabela de tradução (nasce vazia, a pessoa carrega os valores)
    let tables = config.tables;
    const out = fields.map((f) => {
      const tf = sch?.[target].find((y) => y.key === f.target);
      const rk = tf?.type === 'ref' && (tf.ref === 'etapa' || tf.ref === 'origem' || tf.ref === 'filial') ? tf.ref : null;
      if (!rk) return f;
      const key = REF_TABLE_KEY[rk]!;
      if (!tables.some((x) => x.key === key)) tables = [...tables, { key, label: `${tf!.label}: valores da origem`, refKind: rk, rows: [], fallback: { kind: 'revisar' } }];
      return { ...f, kind: 'equivalencia' as const, table: key, transforms: [] };
    });
    onChange({ ...config, tables, entities: [...config.entities, { source, target, enabled: true, fields: out, legacy: 'preservar', policy: DEFAULT_POLICY, filter: [] }] });
    setTab(config.entities.length);
  };
  const looseBox = !!loose.length && !readOnly && (
    <div className="rounded-md border border-primary/30 bg-primary-soft p-3 text-sm">
      <p className="mb-2 font-semibold text-ink">Dados da origem que ainda não entram na importação</p>
      <ul className="space-y-1.5">{loose.map((e) => <LooseRow key={e.key} label={SOURCE_ENTITY_LABELS[e.key] ?? e.label ?? e.key} count={disc.data?.fields[e.key]?.length ?? 0} suggested={(e.suggestedTarget as TargetEntity | null) ?? guessTarget(e.key)} onAdd={(tg) => addEntity(e.key, tg)} />)}</ul>
    </div>
  );
  if (!config.entities.length) return (
    <div className="space-y-3">
      {looseBox || <Notice>Nenhum dado da origem encontrado ainda. {connectorId && !readOnly && <Button size="sm" className="ml-2" icon={<Sparkles className="h-4 w-4" />} loading={suggest.isPending} onClick={() => suggest.mutate()}>Ler a origem e sugerir</Button>}</Notice>}
      {disc.isLoading && <LoadingRows rows={3} />}
    </div>
  );

  /** Liga um campo da origem a um campo do RevOps (substitui o que estava ligado a qualquer um dos dois). */
  function choose(path: string, tf: TargetField | null) {
    const sample = discovered.find((d) => d.path === path)?.samples[0];
    const keep = em!.fields.filter((f) => !(isSimple(f) && f.sources[0] === path) && (!tf || f.target !== tf.key));
    // etapa, origem e filial precisam de tradução: sem tabela ainda, ela nasce vazia (a pessoa carrega os valores e escolhe)
    const refKind = tf?.type === 'ref' && (tf.ref === 'etapa' || tf.ref === 'origem' || tf.ref === 'filial') ? tf.ref : null;
    const tkey = refKind ? REF_TABLE_KEY[refKind] ?? `ref_${refKind}` : null;
    const tables = refKind && tkey && !config.tables.some((x) => x.key === tkey)
      ? [...config.tables, { key: tkey, label: `${tf!.label}: valores da origem`, refKind, rows: [], fallback: { kind: 'revisar' as const } } as EquivalenceTable]
      : config.tables;
    const fields = tf ? [...keep, quickFieldMapping(tf, path, sample, tables, uid())] : keep;
    onChange({ ...config, tables, entities: config.entities.map((e, i) => (i === tab ? { ...em!, fields } : e)) });
  }
  const onPick = (path: string, value: string) => {
    if (value === NEW) { const d = discovered.find((x) => x.path === path); setCreating({ path, label: friendlySourceLabel(path).replace(/ \(campo personalizado\)$/, '').slice(0, 60), type: typeFor(d) }); return; }
    choose(path, value ? targets.find((t) => t.key === value) ?? null : null);
  };

  const s = q.trim().toLowerCase();
  const rows = discovered
    .filter((d) => d.type !== 'objeto')
    .filter((d) => showEmpty || d.filled > 0 || em!.fields.some((f) => f.sources.includes(d.path)))
    .filter((d) => !s || `${friendlySourceLabel(d.path)} ${d.path} ${d.samples.join(' ')}`.toLowerCase().includes(s));
  const mappedOf = (path: string) => em!.fields.find((f) => isSimple(f) && f.sources[0] === path) ?? null;
  // obrigatórios sem nada ligado
  const missing = targets.filter((t) => t.required && !em!.fields.some((f) => f.target === t.key));
  // regras que não são "um campo → um campo" (condições, valores fixos, composições): ficam listadas à parte
  const rules = em!.fields.filter((f) => !isSimple(f) || !discovered.some((d) => d.path === f.sources[0]));
  const doubtful = em!.fields.filter((f) => !f.approved);
  // tabelas de tradução usadas e ainda incompletas
  const usedTables = config.tables.filter((t) => config.entities.some((e) => e.enabled && e.fields.some((f) => f.table === t.key)));
  const incomplete = usedTables.filter((t) => t.rows.some((r) => !r.to));
  const fixed = targets.filter((t) => !t.key.startsWith('custom.'));
  const custom = targets.filter((t) => t.key.startsWith('custom.'));
  const optLabel = (t: TargetField, self: string) => { const o = usedBy.get(t.key); const other = o && o !== self ? o : null; return `${t.label}${t.required ? ' *' : ''}${other ? ` — já recebe “${friendlySourceLabel(other)}”` : ''}`; };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="O que importar">
        {config.entities.map((e, i) => {
          const n = e.fields.length;
          return (
            <button key={i} type="button" role="tab" aria-selected={tab === i} onClick={() => setTab(i)} className={clsx('rounded-md border px-3 py-2 text-left text-sm', tab === i ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:bg-surface-2', !e.enabled && 'opacity-60')}>
              <b className="block text-ink">{SOURCE_ENTITY_LABELS[e.source] ?? e.source} → {TARGET_ENTITY_LABELS[e.target]}</b>
              <span className="text-xs text-muted">{e.enabled ? `${n} campo(s) ligado(s)` : 'não importar'}{e.fields.some((f) => !f.approved) ? ' · a conferir' : ''}</span>
            </button>
          );
        })}
      </div>

      {looseBox}
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface p-3">
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-primary" disabled={readOnly} checked={em!.enabled} onChange={(e) => setEm({ ...em!, enabled: e.target.checked })} />Importar {SOURCE_ENTITY_LABELS[em!.source] ?? em!.source} como {TARGET_ENTITY_LABELS[em!.target]}</label>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {!!doubtful.length && !readOnly && <Button size="sm" variant="ghost" icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => setEm({ ...em!, fields: em!.fields.map((f) => ({ ...f, approved: true })) })}>Confirmar as {doubtful.length} sugestão(ões) a conferir</Button>}
          {connectorId && !readOnly && <Button size="sm" variant="ghost" icon={<Wand2 className="h-4 w-4" />} loading={suggest.isPending} onClick={() => { if (window.confirm('Refazer as sugestões? As ligações feitas à mão serão substituídas.')) suggest.mutate(); }}>Sugerir de novo</Button>}
        </span>
      </div>

      {em!.enabled && !!missing.length && (
        <div className="rounded-md border border-[#F5C26B] bg-[#FFF8E6] p-3 text-sm">
          <p className="mb-2 flex items-center gap-1.5 font-semibold text-[#8A5A00]"><AlertTriangle className="h-4 w-4" aria-hidden />Falta dizer de onde vem: {missing.map((m) => m.label).join(', ')}</p>
          <ul className="space-y-1.5">{missing.map((m) => (
            <li key={m.key} className="flex flex-wrap items-center gap-2">
              <b className="w-48">{m.label}</b>
              {m.values ? <>
                <span className="text-muted">usar sempre</span>
                <Select aria-label={`Valor fixo para ${m.label}`} className="h-8 w-56 text-xs" disabled={readOnly} value="" onChange={(e) => e.target.value && setEm({ ...em!, fields: [...em!.fields, { id: uid(), target: m.key, kind: 'constante', sources: [], value: e.target.value, transforms: [], approved: true, reason: 'Valor fixo escolhido no mapeamento simples' }] })}><option value="">escolha um valor…</option>{m.values.map((v) => <option key={v} value={v}>{v}</option>)}</Select>
                <span className="text-muted">ou ligue um campo na lista abaixo</span>
              </> : <span className="text-muted">ligue um campo da lista abaixo{m.hint ? ` (${m.hint})` : ''}</span>}
            </li>
          ))}</ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1 md:max-w-sm"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" aria-hidden /><Input aria-label="Buscar campo da origem" className="h-9 pl-8" placeholder="Buscar campo ou exemplo…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-primary" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} />Mostrar campos sem dado</label>
        {disc.isError && <span className="text-xs text-danger">Não consegui ler a origem: {errMsg(disc.error)}</span>}
        <span className="ml-auto text-xs text-muted">Campo não ligado {em!.legacy === 'preservar' ? 'fica guardado como histórico da origem' : 'não é guardado'}.</span>
      </div>

      {disc.isLoading ? <LoadingRows rows={8} /> : (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-muted"><tr><th className="px-3 py-2 font-medium">Campo na origem</th><th className="px-3 py-2 font-medium">Exemplos reais</th><th className="w-20 px-3 py-2 text-right font-medium">Preenchido</th><th className="w-[340px] px-3 py-2 font-medium">Vai para no BKT RevOps</th></tr></thead>
            <tbody>{rows.map((d) => {
              const m = mappedOf(d.path);
              const tf = m ? targets.find((t) => t.key === m.target) : undefined;
              const mismatch = tf && m?.kind === 'direta' ? enumMismatch(tf, d.samples) : [];
              return (
                <tr key={d.path} className={clsx('border-t border-line align-top', m && (m.approved ? 'bg-[#F3FBF5]' : 'bg-[#FFFBEB]'))}>
                  <td className="px-3 py-2"><b className="text-ink">{friendlySourceLabel(d.path)}</b>{friendlySourceLabel(d.path) !== d.path && <span className="block break-all text-[11px] text-muted">{d.path}</span>}</td>
                  <td className="max-w-[280px] px-3 py-2 text-xs text-text">{d.samples.length ? d.samples.map((x, i) => <span key={i} className="block truncate" title={x}>{x}</span>) : <span className="text-muted">—</span>}</td>
                  <td className="num px-3 py-2 text-right text-xs text-muted">{d.total ? `${Math.round((d.filled / d.total) * 100)}%` : '—'}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <Select aria-label={`Destino de ${friendlySourceLabel(d.path)}`} className="h-9 min-w-0 flex-1 text-sm" disabled={readOnly} value={m?.target ?? ''} onChange={(e) => onPick(d.path, e.target.value)}>
                        <option value="">— Não importar —</option>
                        <optgroup label={`Campos de ${TARGET_ENTITY_LABELS[em!.target]}`}>{fixed.map((t) => <option key={t.key} value={t.key} title={targetFieldHelp(em!.target, t)}>{optLabel(t, d.path)}</option>)}</optgroup>
                        {!!custom.length && <optgroup label="Campos personalizados">{custom.map((t) => <option key={t.key} value={t.key} title={targetFieldHelp(em!.target, t)}>{optLabel(t, d.path)}</option>)}</optgroup>}
                        {(em!.target === 'conta' || em!.target === 'oportunidade') && <option value={NEW}>+ Criar campo novo no BKT RevOps…</option>}
                      </Select>
                      <Button size="sm" variant="ghost" className="h-9 shrink-0 px-2" icon={<ListTree className="h-4 w-4" />} aria-label={`Ver todos os campos do RevOps para ${friendlySourceLabel(d.path)}`} title="Ver todos os campos do RevOps, com o que é cada um" onClick={() => setExploring(d.path)}>Todos</Button>
                    </div>
                    {tf && <span className="mt-1 block text-xs text-muted">{targetFieldHelp(em!.target, tf)}</span>}
                    {m && !m.approved && <span className="mt-1 flex items-center gap-2 text-xs text-[#8A5A00]">Sugestão a conferir{m.reason ? `: ${m.reason}` : ''}<button type="button" className="font-semibold text-primary hover:underline" onClick={() => setEm({ ...em!, fields: em!.fields.map((f) => (f.id === m.id ? { ...f, approved: true } : f)) })}>Está certo</button></span>}
                    {m?.kind === 'equivalencia' && <span className="mt-1 block text-xs text-muted">Traduz pela tabela “{config.tables.find((t) => t.key === m.table)?.label ?? m.table}” (abaixo)</span>}
                    {!!mismatch.length && tf && <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8A5A00]">Valores diferentes dos do RevOps ({mismatch.slice(0, 3).join(', ')}{mismatch.length > 3 ? '…' : ''})<button type="button" className="font-semibold text-primary hover:underline" onClick={() => setTranslating({ field: m!, tf })}>Traduzir valores</button></span>}
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
          {!rows.length && <p className="p-4 text-sm text-muted">Nenhum campo{s ? ' com esse termo' : ''}.</p>}
        </div>
      )}

      {!!rules.length && (
        <section className="rounded-md border border-line bg-surface p-3 text-sm" aria-label="Regras automáticas">
          <p className="mb-1 font-semibold text-ink">Regras automáticas desta entidade</p>
          <ul className="space-y-1">{rules.map((f) => {
            const t = targets.find((x) => x.key === f.target);
            const how = f.kind === 'constante' ? `sempre “${f.value}”` : f.kind === 'condicional' ? `por condição${f.reason ? ` (${f.reason})` : ''}` : f.kind === 'composicao' ? `junta ${f.sources.map(friendlySourceLabel).join(' + ')}` : `vem de “${friendlySourceLabel(f.sources[0] ?? '')}”`;
            return <li key={f.id} className="flex flex-wrap items-center gap-2"><Chip tone={f.approved ? 'green' : 'yellow'}>{t?.label ?? f.target}</Chip><span className="text-text">{how}</span>{!readOnly && <button type="button" className="ml-auto text-xs font-semibold text-danger hover:underline" onClick={() => setEm({ ...em!, fields: em!.fields.filter((x) => x.id !== f.id) })}>Tirar</button>}</li>;
          })}</ul>
          <p className="mt-1 text-xs text-muted">Condições e junções de campos se ajustam no modo avançado.</p>
        </section>
      )}

      {!!usedTables.length && (
        <section className="space-y-2" aria-label="Traduções">
          <p className="text-sm text-text"><b>Traduções de valores.</b> Alguns campos (etapa, origem, listas) precisam saber a que corresponde cada valor da origem: clique em “Carregar valores da coluna” e escolha o correspondente no BKT RevOps.</p>
          {!!incomplete.length && <Notice tone="warning">Falta traduzir {incomplete.reduce((a, t) => a + t.rows.filter((r) => !r.to).length, 0)} valor(es): sem tradução, o registro vai para revisão.</Notice>}
          <TablesEditor tables={usedTables} readOnly={readOnly} refs={schema.data!.refs as never} connectorId={connectorId} config={config}
            set={(ts) => onChange({ ...config, tables: [...config.tables.filter((t) => !usedTables.some((u) => u.key === t.key)), ...ts] })} />
        </section>
      )}

      {creating && (
        <Modal open onClose={() => setCreating(null)} title="Criar campo novo no BKT RevOps"
          footer={<><Button onClick={() => setCreating(null)}>Cancelar</Button><Button variant="primary" disabled={creating.label.trim().length < 2} loading={createField.isPending} onClick={() => createField.mutate(creating)}>Criar e ligar</Button></>}>
          <p className="mb-3 text-sm text-muted">O campo entra {em!.target === 'conta' ? 'na ficha das contas' : 'nas oportunidades de todas as jornadas ativas'} e já recebe “{friendlySourceLabel(creating.path)}”.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Nome do campo" htmlFor="nf-l"><Input id="nf-l" value={creating.label} onChange={(e) => setCreating({ ...creating, label: e.target.value })} /></FormField>
            <FormField label="Tipo" htmlFor="nf-t"><Select id="nf-t" value={creating.type} onChange={(e) => setCreating({ ...creating, type: e.target.value })}>{CUSTOM_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></FormField>
          </div>
        </Modal>
      )}
      {exploring && sch && (
        <FieldExplorer path={exploring} sample={discovered.find((x) => x.path === exploring)?.samples ?? []} schema={sch} current={em!.target} config={config} readOnly={readOnly}
          linked={mappedOf(exploring)?.target ?? null} usedBy={usedBy}
          onPick={(tf) => { choose(exploring, tf); setExploring(null); }}
          onCreate={(em!.target === 'conta' || em!.target === 'oportunidade') ? () => { const p = exploring; setExploring(null); onPick(p, NEW); } : null}
          onGoTab={(i) => { setExploring(null); setTab(i); }} onClose={() => setExploring(null)} />
      )}
      {translating && <TranslateValues config={config} onChange={onChange} em={em!} setEm={setEm} field={translating.field} tf={translating.tf} connectorId={connectorId} onClose={() => setTranslating(null)} />}
    </div>
  );
}

/** Tradução de valores de uma lista: cada valor distinto da origem → uma opção do BKT RevOps (vira tabela de equivalência). */
function TranslateValues({ config, onChange, em, field, tf, connectorId, onClose }: { config: ImportConfig; onChange: (c: ImportConfig) => void; em: EntityMapping; setEm: (x: EntityMapping) => void; field: FieldMapping; tf: TargetField; connectorId: string | null; onClose: () => void }) {
  const key = `val_${em.target}_${tf.key.replace(/\W/g, '_')}`;
  const existing = config.tables.find((t) => t.key === key);
  const vals = useQuery({ queryKey: ['import', 'values', connectorId, em.source, field.sources[0]], enabled: !!connectorId, queryFn: () => api<{ items: { value: string; count: number }[] }>(`/admin/import/connectors/${connectorId}/values?entity=${encodeURIComponent(em.source)}&paths=${encodeURIComponent(field.sources[0]!)}`) });
  const [map, setMap] = useState<Record<string, string>>(() => Object.fromEntries((existing?.rows ?? []).map((r) => [r.from, r.to ?? ''])));
  const items = vals.data?.items ?? [];
  const save = () => {
    const table: EquivalenceTable = { key, label: `${tf.label}: valores da origem`, refKind: 'valor', rows: items.map((i) => ({ from: i.value, to: map[i.value] || (tf.values?.find((v) => v.toLowerCase() === i.value.trim().toLowerCase()) ?? null), label: `${i.count} registro(s)` })), fallback: { kind: 'revisar' } };
    onChange({ ...config, tables: [...config.tables.filter((t) => t.key !== key), table], entities: config.entities.map((e) => (e === em ? { ...e, fields: e.fields.map((f) => (f.id === field.id ? { ...f, kind: 'equivalencia', table: key, transforms: [{ op: 'trim' }], approved: true } : f)) } : e)) });
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={`Traduzir valores para “${tf.label}”`} size="lg" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!items.length} onClick={save}>Salvar tradução</Button></>}>
      <p className="mb-3 text-sm text-muted">Para cada valor que aparece na origem, escolha a opção correspondente no BKT RevOps. Sem escolha, o registro vai para revisão.</p>
      {vals.isLoading ? <LoadingRows rows={4} /> : vals.isError ? <p className="text-sm text-danger">{errMsg(vals.error)}</p> : (
        <table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr><th className="py-1">Na origem</th><th className="py-1">No BKT RevOps</th></tr></thead>
          <tbody>{items.map((i) => {
            const auto = tf.values?.find((v) => v.toLowerCase() === i.value.trim().toLowerCase());
            return <tr key={i.value} className="border-t border-line"><td className="py-1.5 pr-3">{i.value || <span className="text-muted">(vazio)</span>} <span className="text-xs text-muted">· {i.count}</span></td><td className="py-1.5"><Select aria-label={`Tradução de ${i.value}`} className="h-8 text-xs" value={map[i.value] ?? auto ?? ''} onChange={(e) => setMap({ ...map, [i.value]: e.target.value })}><option value="">— mandar para revisão —</option>{tf.values!.map((v) => <option key={v} value={v}>{v}</option>)}</Select></td></tr>;
          })}</tbody>
        </table>
      )}
    </Modal>
  );
}

/** palpite pelo nome da aba/entidade (a pessoa confirma) */
function guessTarget(k: string): TargetEntity | null {
  const n = k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /deal|negoc|oportun|venda/.test(n) ? 'oportunidade' : /organiz|empresa|conta|cliente/.test(n) ? 'conta' : /contact|contato|pessoa/.test(n) ? 'pessoa' : /task|tarefa/.test(n) ? 'tarefa' : /activit|anotac|nota/.test(n) ? 'anotacao' : null;
}

function LooseRow({ label, count, suggested, onAdd }: { label: string; count: number; suggested: TargetEntity | null; onAdd: (t: TargetEntity) => void }) {
  const [tg, setTg] = useState<TargetEntity | ''>(suggested ?? '');
  return (
    <li className="flex flex-wrap items-center gap-2">
      <b className="min-w-40">{label}</b><span className="text-xs text-muted">{count} campo(s)</span>
      <span className="text-muted">importar como</span>
      <Select aria-label={`Importar ${label} como`} className="h-8 w-56 text-xs" value={tg} onChange={(e) => setTg(e.target.value as TargetEntity)}><option value="">escolha…</option>{TARGET_ENTITIES.map((x) => <option key={x} value={x}>{TARGET_ENTITY_LABELS[x]}</option>)}</Select>
      <Button size="sm" variant="primary" disabled={!tg} onClick={() => tg && onAdd(tg)}>Incluir</Button>
    </li>
  );
}

/**
 * Todos os campos do RevOps que recebem importação, de todas as entidades, com o que é cada um, o formato e as opções.
 * Os da entidade da aba atual ligam direto; os das outras entidades mostram em que aba se ligam.
 */
function FieldExplorer({ path, sample, schema, current, config, readOnly, linked, usedBy, onPick, onCreate, onGoTab, onClose }: {
  path: string; sample: string[]; schema: Record<TargetEntity, TargetField[]>; current: TargetEntity; config: ImportConfig; readOnly: boolean; linked: string | null;
  usedBy: Map<string, string>; onPick: (tf: TargetField | null) => void; onCreate: (() => void) | null; onGoTab: (i: number) => void; onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const s = q.trim().toLowerCase();
  const order = [current, ...TARGET_ENTITIES.filter((x) => x !== current)];
  const match = (ent: TargetEntity, f: TargetField) => !s || `${f.label} ${targetFieldHelp(ent, f)} ${f.values?.join(' ') ?? ''}`.toLowerCase().includes(s);
  const total = order.reduce((n, e) => n + schema[e].length, 0);
  return (
    <Modal open onClose={onClose} size="lg" title={`Todos os campos do BKT RevOps · para “${friendlySourceLabel(path)}”`}
      footer={<>{linked && !readOnly && <Button variant="ghost" onClick={() => onPick(null)}>Não importar este campo</Button>}<Button onClick={onClose}>Fechar</Button></>}>
      <div className="space-y-3">
        {!!sample.length && <p className="text-sm text-muted">Exemplos na origem: <span className="text-text">{sample.slice(0, 3).join(' · ')}</span></p>}
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" aria-hidden /><Input aria-label="Buscar campo do RevOps" className="h-9 pl-8" placeholder={`Buscar entre os ${total} campos (nome ou para que serve)…`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
        {order.map((ent) => {
          const list = schema[ent].filter((f) => match(ent, f));
          if (!list.length) return null;
          const here = ent === current;
          const tabIdx = config.entities.findIndex((e) => e.target === ent);
          return (
            <section key={ent} aria-label={TARGET_ENTITY_LABELS[ent]}>
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold text-ink">{TARGET_ENTITY_LABELS[ent]}</h4>
                {here ? <Chip tone="green">esta aba: liga direto</Chip> : <span className="text-xs text-muted">{tabIdx >= 0 ? 'liga-se na aba que importa para cá' : 'nenhuma aba importa para cá ainda'}</span>}
                {!here && tabIdx >= 0 && <button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={() => onGoTab(tabIdx)}>Ir para a aba</button>}
              </div>
              <ul className="divide-y divide-line rounded-md border border-line">
                {list.map((f) => {
                  const other = here ? usedBy.get(f.key) : undefined;
                  const isLinked = here && linked === f.key;
                  return (
                    <li key={f.key} className={clsx('flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-sm', isLinked && 'bg-[#F3FBF5]')}>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-1.5"><b className="text-ink">{f.label}</b>{f.required && <Chip tone="yellow">obrigatório</Chip>}<span className="text-xs text-muted">· {FIELD_TYPE_LABELS[f.type]}</span></p>
                        <p className="text-xs text-text">{targetFieldHelp(ent, f) || '—'}</p>
                        {!!f.values?.length && <p className="text-xs text-muted">Opções: {f.values.join(', ')}</p>}
                        {other && other !== path && <p className="text-xs text-[#8A5A00]">Já recebe “{friendlySourceLabel(other)}”: ligar aqui troca.</p>}
                      </div>
                      {here && !readOnly && (isLinked ? <Chip tone="green">ligado</Chip> : <Button size="sm" variant="secondary" onClick={() => onPick(f)}>Ligar aqui</Button>)}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        {onCreate && !readOnly && <p className="text-sm text-muted">Não achou? <button type="button" className="font-semibold text-primary hover:underline" onClick={onCreate}>Criar um campo novo em {TARGET_ENTITY_LABELS[current]}</button></p>}
      </div>
    </Modal>
  );
}
