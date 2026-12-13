/**
 * Módulo "API e IA" (ADR-094): documentação viva da ferramenta, gerada das próprias rotas e ferramentas —
 * como conectar a IA (Claude, ChatGPT) pelo MCP, o catálogo de ferramentas da IA, o fluxo de importar documentos
 * com a IA (ela lê, o RevOps confere) e a API REST completa (OpenAPI), com busca.
 */
import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Bot, Copy, FileSearch, Plug, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../auth/AuthProvider';
import { fmtDate } from '../lib/format';
import { Button, Chip, LoadingRows } from '../components/ui/primitives';

/** API REST: o guia de integração que já existe na Wiki (referência gerada do OpenAPI das rotas). */
const RestGuide = lazy(() => import('./playbooks/ApiDocs').then((m) => ({ default: m.ApiDocsPage })));
import { useToast } from '../components/ui/overlay';
import { PageHeader } from '../components/layout/PageHeader';

type JsonSchema = { type?: string | string[]; description?: string; enum?: unknown[]; format?: string; properties?: Record<string, JsonSchema>; required?: string[]; items?: JsonSchema; anyOf?: JsonSchema[]; oneOf?: JsonSchema[]; minimum?: number; maximum?: number; maxLength?: number; nullable?: boolean; default?: unknown };
type ToolDoc = { name: string; title: string; description: string; kind: 'leitura' | 'escrita' | 'conferencia'; inputSchema: JsonSchema };

const TABS = [['conectar', 'Conectar a IA'], ['ferramentas', 'Ferramentas da IA'], ['importar', 'Importar documentos'], ['rest', 'API REST'], ['beka', 'Béka']] as const;
const BekaAdmin = lazy(() => import('../features/beka/BekaAdmin').then((m) => ({ default: m.BekaAdmin })));
type Tab = (typeof TABS)[number][0];

const KIND = { leitura: { label: 'Leitura', tone: 'green' }, conferencia: { label: 'Prepara para conferência', tone: 'blue' }, escrita: { label: 'Grava', tone: 'yellow' } } as const;

function typeOf(s: JsonSchema): string {
  if (s.enum) return s.enum.map(String).join(' | ');
  if (s.anyOf || s.oneOf) return (s.anyOf ?? s.oneOf)!.map(typeOf).join(' ou ');
  const t = Array.isArray(s.type) ? s.type.join(' | ') : s.type ?? 'objeto';
  if (t === 'array') return `lista de ${s.items ? typeOf(s.items) : 'itens'}`;
  return `${t}${s.format ? ` (${s.format})` : ''}`;
}

/** Campos de um JSON Schema em tabela (aninha objetos e listas de objetos um nível por vez). */
function Fields({ schema, depth = 0 }: { schema: JsonSchema; depth?: number }) {
  const props = schema.properties ?? schema.items?.properties;
  const req = schema.properties ? schema.required ?? [] : schema.items?.required ?? [];
  if (!props) return <p className="text-xs text-muted">{typeOf(schema)}</p>;
  const table = (
    <table className={clsx('w-full text-xs', depth > 0 ? 'mt-1 border-l-2 border-line' : 'min-w-[560px]')}>
      <tbody>{Object.entries(props).map(([k, v]) => {
        const nested = v.properties || v.items?.properties;
        return (
          <tr key={k} className="border-t border-line align-top">
            <td className="w-48 break-all py-1 pl-2 pr-2 font-mono text-ink">{k}{req.includes(k) && <span className="text-danger" title="obrigatório"> *</span>}</td>
            <td className="py-1 pr-2 text-muted">{nested ? (v.type === 'array' ? 'lista de objetos' : 'objeto') : typeOf(v)}</td>
            <td className="py-1 pr-2 text-text">{v.description}{nested && depth < 2 ? <Fields schema={v} depth={depth + 1} /> : null}</td>
          </tr>
        );
      })}</tbody>
    </table>
  );
  // no celular a tabela de campos rola dentro do quadro em vez de passar da borda
  return depth > 0 ? table : <div className="overflow-x-auto">{table}</div>;
}

function CopyBox({ text, label }: { text: string; label: string }) {
  const toast = useToast();
  return (
    <div className="relative">
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap border border-line bg-surface-2 p-3 pr-24 text-xs text-ink">{text}</pre>
      <Button size="sm" variant="ghost" className="absolute right-2 top-2" icon={<Copy className="h-4 w-4" />} onClick={() => { void navigator.clipboard?.writeText(text); toast({ tone: 'success', message: `${label} copiado` }); }}>Copiar</Button>
    </div>
  );
}

export function ApiAiPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('aba') as Tab | null) ?? 'conectar');
  const tools = useQuery({ queryKey: ['mcp-tools'], queryFn: () => api<{ server: string; myGrant: { scope: string; clients: string[]; expiresAt: string | null } | null; tools: ToolDoc[] }>('/mcp/tools'), staleTime: 300_000 });
  const isAdmin = can('configuracoes');
  const server = tools.data?.server ?? `${window.location.origin}/api/mcp`;
  return (
    <div className="space-y-4">
      <PageHeader icon={<Plug className="h-9 w-9" strokeWidth={2.2} />} title="API e IA" subtitle="Conecte o Claude ou o ChatGPT à ferramenta e consulte a documentação da API — gerada das próprias rotas, sempre atualizada." />
      <div className="flex flex-wrap gap-1 border-b border-line" role="tablist">
        {TABS.filter(([k]) => k !== 'beka' || can('configuracoes', 'total')).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={clsx('px-4 py-2 text-sm font-semibold', tab === k ? 'border-b-2 border-primary text-ink' : 'text-muted hover:text-ink')} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'conectar' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card space-y-3 p-5">
            <h2 className="flex items-center gap-2 font-bold text-ink"><Plug className="h-5 w-5" />Endereço do servidor MCP</h2>
            <CopyBox text={server} label="Endereço" />
            <p className="text-sm text-text">A IA entra em seu nome, com o seu perfil: só vê e faz o que você pode fazer na ferramenta. O acesso é liberado pelo administrador, por pessoa, e pode ser retirado a qualquer momento.</p>
            <div className="border border-line p-3 text-sm">
              <p className="font-semibold text-ink">Sua liberação</p>
              {tools.data?.myGrant ? <p className="mt-1 text-text"><Chip tone="green">Liberada</Chip> {tools.data.myGrant.scope === 'escrita' ? 'leitura e escrita' : 'somente leitura'} · {tools.data.myGrant.clients.join(', ')}{tools.data.myGrant.expiresAt ? ` · até ${fmtDate(tools.data.myGrant.expiresAt)}` : ''}</p> : <p className="mt-1 text-[#C2610C]">Você ainda não tem liberação. Peça ao administrador{isAdmin ? <> — ou libere em <Link className="link" to="/settings/ia">Configuração → IA</Link></> : null}.</p>}
            </div>
          </section>
          <section className="card space-y-3 p-5">
            <h2 className="flex items-center gap-2 font-bold text-ink"><Bot className="h-5 w-5" />Como conectar</h2>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-text">
              <li><b>Claude</b> (claude.ai ou app): Configurações → Conectores → <i>Adicionar conector personalizado</i> → cole o endereço acima → <i>Conectar</i>.</li>
              <li><b>ChatGPT</b>: Configurações → Conectores (modo desenvolvedor) → <i>Criar</i> → cole o endereço → autenticação OAuth.</li>
              <li>Abre a tela do RevOps pedindo para autorizar: confira quem pede e o que poderá fazer e clique em <i>Autorizar</i>.</li>
              <li>Pronto: peça à IA, por exemplo, “liste os contratos da SEED que vencem em 60 dias” ou “importe os itens deste edital no contrato 107/2025”.</li>
            </ol>
            <p className="flex items-start gap-2 text-xs text-muted"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />Tokens de 1 hora, renovados com rotação; só o resumo (hash) fica guardado. Configurações, administração e senhas ficam fora do alcance da IA. Toda ação que grava fica na auditoria como feita pela IA.</p>
          </section>
        </div>
      )}
      {tab === 'ferramentas' && (
        <section className="space-y-3">
          <p className="text-sm text-muted">O que a IA consegue fazer na ferramenta. <b>Leitura</b> só consulta; <b>Prepara para conferência</b> manda dados que você confere e confirma na tela antes de gravar; <b>Grava</b> exige liberação de escrita.</p>
          {(tools.data?.tools ?? []).map((t) => (
            <details key={t.name} className="card p-4">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2"><b className="text-ink">{t.title}</b><code className="text-xs text-muted">{t.name}</code><Chip tone={KIND[t.kind].tone}>{KIND[t.kind].label}</Chip></summary>
              <p className="mt-2 text-sm text-text">{t.description}</p>
              <div className="mt-2"><Fields schema={t.inputSchema} /></div>
            </details>
          ))}
        </section>
      )}
      {tab === 'importar' && <ImportGuide />}
      {tab === 'rest' && <Suspense fallback={<LoadingRows rows={6} />}><RestGuide /></Suspense>}
      {tab === 'beka' && can('configuracoes', 'total') && <Suspense fallback={<LoadingRows rows={6} />}><BekaAdmin /></Suspense>}
    </div>
  );
}

function ImportGuide() {
  const itens = `Leia o documento anexo (edital/termo de referência/ARP) e importe os itens no contrato <número do contrato> do RevOps.
- Use a ferramenta itens_do_contrato para ver o que já existe.
- Depois use preparar_itens_contrato com TODOS os itens da tabela: nº do item, item da ARP (se houver), especificação completa (sem resumir), unidade, quantidade, valor unitário em reais, tipo (venda, consumo ou recorrente) e a página de origem.
- Não invente valores: o que estiver ilegível fica de fora e vai em "observacao".
- Confira se quantidade × valor unitário bate com o total de cada linha e com o total geral.
- No fim, me mostre o link "conferir".`;
  const nes = `Leia as notas de empenho anexas e prepare a importação no contrato <número do contrato> do RevOps.
- Use preparar_notas_empenho com uma linha por item de cada NE: numero_ne, codigo_item, item (do órgão), especificação, unidade, valor unitário, quantidade, saldo (se houver), data de emissão e a página.
- Não invente valores; dúvidas vão em "observacao".
- No fim, me mostre o link "conferir".`;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
      <section className="card space-y-3 p-5 lg:col-span-2">
        <h2 className="flex items-center gap-2 font-bold text-ink"><FileSearch className="h-5 w-5" />Importar documentos com a IA</h2>
        <ol className="grid gap-3 text-sm sm:grid-cols-4">
          {[['1. Envie', 'Anexe o PDF ou a imagem no Claude ou no ChatGPT, na sua conta. O RevOps não recebe o arquivo.'], ['2. A IA lê', 'Ela extrai a tabela (inclusive digitalizada) e manda os itens estruturados ao RevOps, com a página de origem.'], ['3. Confira', 'O link abre a conferência no contrato: itens repetidos desmarcados, totais, campos editáveis, observações da IA.'], ['4. Confirme', 'Só aí os itens entram no contrato (nova versão) e no Controle de Empenhos. Dá para descartar.']].map(([a, b]) => (
            <li key={a} className="border border-line p-3"><b className="text-ink">{a}</b><p className="mt-1 text-text">{b}</p></li>
          ))}
        </ol>
        <p className="text-xs text-muted">O documento fica na sua conta da IA. Para guardar o original como evidência, anexe-o em Documentos do contrato (ou como NE original, no cartão da nota).</p>
      </section>
      <section className="card space-y-2 p-5"><h3 className="font-semibold text-ink">Pedido para itens do contrato</h3><CopyBox text={itens} label="Pedido" /></section>
      <section className="card space-y-2 p-5"><h3 className="font-semibold text-ink">Pedido para notas de empenho</h3><CopyBox text={nes} label="Pedido" /></section>
    </div>
  );
}
