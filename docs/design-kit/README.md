# BKT Design System — 2.0.0

Este kit leva o **visual** do RevOps para outro front-end sem mexer no back-end dele.
A versão didática (para gestores e para quem aprova) está no Playbook **"Guia de Design RevOps"**, na Central de Playbooks.

| Arquivo | Para quê |
|---|---|
| `tokens.css` | Todas as cores, sombras e raios, em variáveis CSS, com tema claro e escuro. **Funciona em qualquer stack.** |
| `tailwind-preset.js` | Preset do Tailwind 3 que liga as classes (`bg-primary`, `text-muted`…) às variáveis. |
| `base.css` | Fonte, foco, `.card`, `.field-input`, `.num`, regras de "nada estoura o card", impressão e tema escuro. |
| `vitrine.html` | Catálogo offline navegável com seis telas, claro/escuro e dados fictícios. |
| `vitrine.src.html` + `build-vitrine.mjs` | Fonte da vitrine e o script que a gera (`node docs/design-kit/build-vitrine.mjs`). |

`tokens.css` e `tailwind-preset.js` são cópias fiéis de `apps/web/src/styles/tokens.css` e `apps/web/tailwind.config.js`.
Um teste (`apps/web/test/designKit.test.ts`) falha se alguém mudar o RevOps e esquecer de atualizar o kit.

---

## 1. Regra de ouro: só a camada visual muda

Trocar o visual **não pode** mudar nada do que o front manda ou espera do back. Antes e depois, a aba **Rede (Network)** do navegador tem de mostrar as mesmas chamadas.

**Pode mudar:** classes CSS, estrutura de `div`s, componentes de apresentação, ícones, textos de tela, fontes.

**Não pode mudar:**

- URL, método (GET/POST…) e cabeçalhos das chamadas à API;
- nomes de campos enviados e lidos (JSON e `name` dos inputs, se o form é serializado por `name`);
- formato dos valores enviados: formatar **só na exibição** (ex.: dinheiro e datas mostrados em pt-BR, mas enviados como a API já espera);
- validações e regras de negócio (ficam onde estão hoje);
- autenticação, cookies, rotas do front (URLs das telas) e `id`/`data-testid` usados por testes automatizados.

**Como garantir na prática**

1. Separe **dados** de **apresentação**: o componente que chama a API continua igual e só passa os dados para o componente visual novo.
2. Migre **uma tela por vez**, num branch, com o tema novo atrás de uma chave (`<html data-skin="revops">` ou variável de ambiente), para poder voltar por meio da versão anterior; a reversão precisa ser testada, não é garantida apenas pelo atributo.
3. Para cada tela: rode os testes existentes, compare a aba Rede antes/depois (mesmas requisições e corpos) e faça o fluxo principal (criar, editar, salvar, erro).

---

## 2. Instalação (Tailwind 3)

```bash
npm i -D tailwindcss@3 postcss autoprefixer
npm i @fontsource/work-sans @fontsource/orbitron
```

Copie `tokens.css`, `base.css` e `tailwind-preset.js` para o projeto (ex.: `src/styles/revops/`).

```js
// tailwind.config.js (ESM)
import revops from './src/styles/revops/tailwind-preset.js';
export default { presets: [revops], content: ['./index.html', './src/**/*.{ts,tsx,vue,html}'] };
```

```css
/* CSS de entrada do app */
@import '@fontsource/work-sans/400.css';
@import '@fontsource/work-sans/500.css';
@import '@fontsource/work-sans/600.css';
@import '@fontsource/work-sans/700.css';
@import '@fontsource/orbitron/700.css';
@import '@fontsource/orbitron/800.css';
@import './revops/tokens.css';
@import './revops/base.css';
```

No layout, a área de conteúdo leva a classe `rv-main` (ativa as regras de "nada estoura o card").

**Sem Tailwind?** Importe `skin.css` + `portable.css` e envolva a tela em `<div data-bkt-ui data-theme="light">`. Use as classes `rv-*` mostradas na vitrine. `interactions.js` oferece diálogos e abas opt-in, sem rede. Utilize `tokens.css` apenas quando o novo sistema adotar os tokens globalmente.

**Atenção:** o preset altera globalmente a escala tipográfica e os raios. Em uma aplicação existente, prefira a skin portátil escopada ou um branch de migração com stylesheet separado. Apenas remover um atributo não reverte componentes cuja estrutura foi alterada.

---

## 3. Tokens

Use sempre o **nome do token**, nunca o hexadecimal. Assim o tema escuro funciona sozinho.

| Token / classe | Claro | Escuro | Uso |
|---|---|---|---|
| `bg` | #F2F4F6 | #14171B | fundo da página |
| `surface` | #FFFFFF | #1E2228 | cards, modais, inputs |
| `surface-2` | #F6F7F9 | #262B32 | cabeçalho de tabela, hover, áreas internas |
| `line` / `line-strong` | #E1E5EA / #C9CFD6 | #343A42 / #4A515A | bordas |
| `ink` | #2D3339 | #ECEFF2 | títulos, valores, texto forte |
| `text` | #3A424A | #D3D8DE | texto corrido |
| `muted` | #5F6B76 | #A0A9B3 | texto secundário (contraste AA) |
| `faint` | #65717D | #868F99 | legendas pequenas, placeholder |
| `primary` / `-hover` / `-soft` | #2F5986 / #25486E / #E8EEF5 | #4D8DCD / #639ED9 / #213246 | botões, links, aba ativa |
| `navy` / `navy-2` / `navy-active` | #2D3339 / #23282D / #2F5986 | #101317 / #0B0D10 / #2F5986 | menu lateral |
| `lime` | #4FBBFF | #4FBBFF | destaque sobre fundo escuro (menu, ícone do cabeçalho) |
| `success` / `-soft` | #16A34A / #E3F6E9 | #34C76E / #163424 | ganho, ativo, ok |
| `warning` / `-soft` | #EA7A12 / #FFF0DE | #F5973A / #3A2814 | atenção, vence logo |
| `danger` / `-soft` | #D23434 / #FEE6E6 | #F46262 / #3E1C1E | erro, atraso, excluir |
| `sky`, `purple`, `yellow` | #3885D3, #677680, #F5B400 | ajustados | tons auxiliares de chips e gráficos |
| `focus` | #3885D3 | #60A5EB | contorno de foco do teclado |

Sombras: `shadow-card` (cards) e `shadow-overlay` (modal, menu suspenso, popover).
Gráficos de caixa: `--chart-in` (azul) e `--chart-out` (laranja): par seguro para daltonismo.

**Tema escuro:** `<html data-theme="dark">`. O RevOps guarda a escolha da pessoa (Claro, Escuro, Automático) em `localStorage` e aplica o atributo antes da primeira pintura, num `<script>` no `index.html`, para não piscar.

**Marca própria da Zenith (se quiserem):** troque só `--primary`, `--primary-hover`, `--primary-soft`, `--navy-active` e `--lime` (nos dois temas) e o logo. Não mexa nos semânticos (`success`, `warning`, `danger`): eles carregam significado.

---

## 4. Tipografia e números

| Classe | Tamanho / linha | Uso |
|---|---|---|
| `text-2xs` | 11 / 16 px | rótulo mínimo, "vs. mês anterior" |
| `text-xs` | 12 / 17 px | chips, cabeçalho de tabela (MAIÚSCULAS + `tracking-wide`) |
| `text-sm` | 13 / 20 px | tabelas, rótulos de campo, textos de apoio |
| `text-base` | 14 / 22 px | **padrão do corpo** |
| `text-md` | 16 / 24 px | título de seção (`font-bold text-ink`), abas |
| `text-lg` | 18 / 24 px | título de modal |
| `text-xl` | 24 / 30 px | valor de KPI (`font-extrabold`) |
| `text-2xl` | 36 / 42 px | número de destaque (TV, painel) |

- Fonte: **Work Sans** (400, 500, 600, 700) em tudo.
- **Orbitron** (`font-display`) só no título da página (`h1`) e na marca. Nunca em texto corrido, tabela ou botão.
- Todo número, valor ou data que se compara em coluna leva `.num` (algarismos de largura fixa).
- Dinheiro em pt-BR (`R$ 1.234,56`); compacto em KPI (`R$ 1,24 mi`); data `dd/mm/aaaa`. Formate na tela; envie para a API no formato que ela já usa.

---

## 5. Forma, espaço e grade

- **Cantos retos em tudo** (raio 0). Só avatar, foto e o ícone redondo do KPI usam `rounded-circle`.
- Bordas finas `border-line`; cards com `shadow-card`; nada de sombras fortes fora de modal.
- Espaçamento: página `px-4 py-6 sm:px-6 2xl:px-8`; entre cards `gap-4`/`gap-5`; dentro do card `px-5 pb-4 pt-4`.
- Breakpoints: `sm` 640, `lg` 1024 (menu lateral aparece), `ws2` 900 (2 painéis), `ws3` 1280 (3 painéis).
- No celular nada empurra a página para os lados: tabela larga fica dentro de `overflow-x-auto` no card.

---

## 6. Componentes (receitas)

Os componentes React de referência estão em `apps/web/src/components/ui/primitives.tsx` e `overlay.tsx`. As classes abaixo são as mesmas; a `vitrine.html` mostra todos prontos.

**Botão** (base): `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60`
- tamanhos: `sm` = `h-8 px-3 text-sm`, `md` = `h-10 px-4 text-base`, `lg` = `h-12 px-6 text-md`
- `primary`: `bg-primary text-on-primary hover:bg-primary-hover border border-transparent shadow-sm`, **uma ação principal por área**
- `outline`: `bg-surface text-primary-text border border-primary/60 hover:bg-primary-soft`
- `secondary` (padrão): `bg-surface text-ink border border-line hover:border-line-strong hover:bg-surface-2`
- `ghost`: `bg-transparent text-ink border border-transparent hover:bg-surface-2`
- `danger`: `bg-danger text-on-danger border border-transparent hover:opacity-90`, só para excluir/cancelar algo
- Carregando: desabilita, `aria-busy="true"` e ícone girando no lugar do ícone.

**Chip / etiqueta**: `inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-2.5 py-1 text-xs font-semibold` +
`neutral` `bg-surface-2 text-muted` · `blue` `bg-primary-soft text-primary-text` · `sky` `bg-sky-soft text-sky-text` · `green` `bg-success-soft text-success-text` · `orange` `bg-warning-soft text-warning-text` · `purple` `bg-purple-soft text-purple-text` · `red` `bg-danger-soft text-danger-text` · `yellow` `bg-yellow-soft text-yellow-text`

**Card / Seção**: `section.card.flex.flex-col` → cabeçalho `flex items-center justify-between gap-3 px-5 pb-2 pt-4` com `h2.text-md.font-bold.text-ink` e ação à direita → corpo `flex-1 px-5 pb-4`.

**KPI**: card `flex items-center gap-3.5 p-4`; ícone `h-[52px] w-[52px] rounded-circle` no tom (`bg-primary-soft text-primary`, `bg-success-soft text-success`…); valor `num text-xl font-extrabold text-ink`; rótulo `text-sm text-muted`; variação `text-xs font-semibold` verde/vermelha + `text-2xs text-faint "vs. mês anterior"`. Sem base de comparação: escreva "sem comparação". Um ícone "?" mostra como o número é calculado.

**Cabeçalho da página**: ícone `h-12 w-12 rounded-md bg-navy text-lime`, `h1` `font-display text-[1.65rem] font-bold tracking-wide text-ink`, subtítulo `text-md text-muted` dizendo para que serve a tela, ações à direita.

**Abas**: `role="tablist"`, `flex gap-6 border-b border-line`; ativa `border-b-2 border-primary font-semibold text-primary`; inativa `border-transparent text-muted hover:text-ink`; setas ← → trocam de aba.

**Campo de formulário**: rótulo `mb-1.5 block text-sm font-semibold text-ink` (obrigatório com `*` em `text-danger`) + `.field-input`; erro: `aria-invalid="true"` e mensagem `text-xs text-danger` logo abaixo; dica em `text-xs text-muted`.

**Tabela**: dentro do card com `overflow-x-auto`; `thead` `bg-surface-2 text-xs uppercase tracking-wide text-muted`; linhas `divide-y divide-line hover:bg-surface-2`; células `px-3 py-2.5`; valores à direita com `.num`.

**Modal**: fundo `fixed inset-0 bg-ink/40`; caixa `bg-surface shadow-overlay`, larguras `max-w-md / xl / 3xl / 6xl`; cabeçalho com título `text-lg font-bold` e botão fechar; rodapé `border-t` com ações à direita. Esc e clique fora fecham, o foco fica preso dentro e volta ao botão que abriu. No celular abre de baixo.

**Estados (obrigatórios em toda tela que busca dados)**
- Carregando: barras `.skeleton` (nunca tela em branco).
- Vazio: título + o que fazer + botão de ação ("Cadastrar o primeiro cliente").
- Erro: caixa `bg-danger-soft text-danger` com a mensagem da API, o código da requisição e "Tentar novamente".
- Avisos: `Notice` azul (informação) ou laranja (atenção).

**Menu lateral**: `bg-gradient-to-b from-navy to-navy-2 text-white`, logo no topo (84 px), largura desktop 228 px, gaveta mobile 260 px, barra superior 72 px, item ativo `border-l-2 border-lime bg-navy-active font-semibold text-lime`, grupos que abrem e fecham. Some abaixo de `lg` e vira gaveta.

Ícones: **lucide-react** (traço 2 px), 16 px em botões e 20–28 px em cabeçalhos.

---

## 7. Acessibilidade e escrita (já fazem parte do visual)

- Contraste AA nos pares testados de texto e fundo. Use os tokens semânticos de texto e on-primary/on-danger; não use branco fixo sobre as cores de ação do tema escuro.
- Foco visível em tudo (`:focus-visible` azul de 2 px); nunca `outline: none` sem substituto.
- Botão só com ícone leva `aria-label`; campos têm `label` ligado ao `id`.
- Respeita "reduzir movimento" (`prefers-reduced-motion`).
- Textos em português claro, verbo no botão ("Salvar", "Enviar para aprovação"), sem jargão técnico na tela.

---

## 8. Checklist de entrega de cada tela

- [ ] Mesmas requisições na aba Rede (URL, método, corpo) antes e depois
- [ ] Testes existentes passando
- [ ] Nenhuma cor em hexadecimal nova: só tokens
- [ ] Cantos retos; Orbitron só no título
- [ ] Estados de carregando, vazio e erro
- [ ] Claro e escuro conferidos
- [ ] 390 px de largura sem rolagem lateral e sem texto saindo do card
- [ ] Navegação só por teclado funciona (Tab, Esc, setas nas abas)

## 9. Entrega v2 e caminho recomendado
1. Leia `DESIGN_SYSTEM.md` e `AGENTS.md`, além do padrão em `patterns/SCREEN_PATTERNS.md`.
2. Abra `vitrine.html` diretamente no navegador. Teste os fluxos; dados são fictícios e não persistem.
3. Para aplicação nova, copie `skin.css`, `portable.css` e (opcional) `interactions.js`. Instale as fontes Work Sans e Orbitron nos pesos oficiais ou use as da infraestrutura do seu projeto; mantenha os avisos de licença das fontes. A vitrine contém fontes embutidas do RevOps.
4. Para Tailwind 3, use o preset e as receitas. Não combine as duas abordagens indiscriminadamente. Tailwind 4 ou outras bibliotecas exigem adaptação.
5. Use os pares de contraste em `tokens.json` (mínimo 4,5:1 para texto normal). O pacote não certifica automaticamente todas as telas.
6. Aplique o kit sem importar módulos de negócio, autenticação, clientes, URLs ou dados do RevOps. Versão do kit independente da versão do playbook.
