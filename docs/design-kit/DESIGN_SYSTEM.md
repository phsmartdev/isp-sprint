# BKT Design System v2.0.0 — contrato visual

## Fonte da verdade
A identidade é BKT, não um tema genérico. `tokens.css` contém valores canônicos; `tokens.json` fornece os mesmos valores em formato legível por máquinas; `skin.css` é a versão escopada. A vitrine exibe exemplos funcionais, não regras de negócio. Se encontrar conflito, use os tokens e valide a implementação; não invente cores. As classes do kit portátil são rv-*; componentes React de referência do RevOps não são uma dependência obrigatória.

## Regras obrigatórias
- Azul primário #2F5986, grafite #2D3339, superfícies neutras; no escuro primary #4D8DCD. Use o par on-primary/primary e on-danger/danger; no escuro o texto sobre esses preenchimentos é grafite profundo. Links, chips e mensagens usam os tokens *-text sobre as respectivas superfícies. Nunca codifique cor literal em novos componentes, salvo representações intencionais de dados e ativos de marca.
- Work Sans 400–700; Orbitron 700–800 apenas título de página e marca. Não use Orbitron em dados, números ou botões. Escala em tokens.json. Algarismos tabulares em valores, contagens e datas comparáveis.
- Retos (raio zero) em botões, cards, campos, tabelas e diálogos; círculo apenas em fotos/avatares e ícones de KPI. Sombra card sutil; overlay forte somente para sobreposição.
- Base de 4 px; página px 16/24/32, vertical 24; card 16–24; gap 16. Menu 228 desktop, 260 mobile; topo 72, logotipo 84. 1 painel até 899, 2 de 900 a 1279, 3 a partir de 1280 **quando o conteúdo exigir**. Sidebar desktop desde 1024. Não encolha texto para esconder problemas de layout; scroll de tabela fica na região da tabela.
- Ícones lineares Lucide, traço 2, 16 px em ação, 20–28 px no título. Use ícone isolado apenas com nome acessível. Não copie logotipo BKT para marca não autorizada.

## Componentes
| Componente | Contrato |
|---|---|
| Botão | 32/40/48 px; normal/hover/focus/disabled/loading; primary único por área; secondary para cancelar, outline para ação de destaque, ghost para ação discreta, danger só para operação destrutiva confirmada |
| Campo | altura 40, textarea mín 80; label associado, requerido explícito, hint e erro por aria-describedby, aria-invalid, disabled/read-only; não alterar serialização |
| Card | borda line, superfície, heading Work Sans 16/24, ação à direita, min-width:0 |
| KPI | ícone redondo 52, valor 24/30, rótulo 13, tendência com unidade/base; sem dados = —; sem período anterior = sem comparação |
| Chip | estado por nome e tom; não depender só de cor; padronizar mapa por módulo |
| Tabela | cabeçalho 12 uppercase; células 13 px com padding 10×12; valores alinhados à direita; ordenação aria-sort, filtros e paginação; scroll no contêiner |
| Abas | borda inferior, active primary-text, teclado esquerda/direita/Home/End, roving tabindex e painel rotulado; não duplicar cabeçalho em área embutida |
| Modal/gaveta | foco inicial e retorno ao gatilho, teclado preso enquanto aberto, Esc fecha só o superior, rodapé ações à direita, confirmação/motivo quando requerido pelo domínio |
| Toast | feedback transitório não modal, role=status; erro acionável, sem segredos nem stack trace |
| Estados | skeleton substitui conteúdo, vazio indica próxima ação, erro indica retry e código quando disponível |
| Gráfico | azul entrada, laranja saída; legenda visível e alternativa textual/tabela real; não use só cores para interpretar |

## Interação e contratos
A aparência é independente do backend. Preserve rotas, requests, nomes e formato de campos, validação, autenticação, permissões, efeitos de negócio e identificadores dos testes. Nunca contorne autorização com hiding do botão; API continua responsável. Em ferramenta nova, adapte regras ao sistema, não copie dados ou lógica do RevOps. Formate pt-BR apenas na apresentação; não converta o payload por conveniência.

## Temas e qualidade
Teste 390, 768, 1024, 1280 e 1440 px; claro/escuro, zoom 200%, teclado, texto longo, dados ausentes, rede lenta, retorno de foco e redução de movimento. Evite regressão de contraste; todos pares em tokens.json são testados com 4,5:1. Compare captura com padrão em mesma dimensão e tema; variações justificadas. Não alegue conformidade geral WCAG sem testes abrangentes.

## Distribuição
Instale o pacote versionado e registre a versão no projeto. Não use arquivos de main sem versão para criar novos projetos. Use o guia no Playbook para governança e o zip para implementação. O kit não carrega scripts externos, credenciais ou endpoints de negócio. Fontes incorporadas são as fontes utilizadas no RevOps; mantenha as licenças em redistribuições. Consulte CHANGELOG a cada atualização. Para migração, preserve uma versão anterior reversível e valide sua restauração.
