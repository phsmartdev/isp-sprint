# Instruções para agentes de IA e desenvolvedores — BKT Design System 2.0.0

Leia DESIGN_SYSTEM.md, tokens.json, README.md e patterns/SCREEN_PATTERNS.md antes de alterar qualquer interface; abra vitrine.html como referência de layout e comportamento. Nunca trate este documento como permissão para mudar backend, segurança ou regra de negócio.

## Ordem de trabalho obrigatória
1. Confirme stack atual, escopo e tipos de telas. Em projeto existente inventarie os contratos e o design atual; em novo projeto selecione um padrão de tela do guia.
2. Escolha uma integração: Tailwind 3 com preset ou HTML/CSS portátil com skin.css + portable.css. Não introduza React/Tailwind em projeto que não precisa deles. Mantenha dependências equivalentes e locais.
3. Reutilize componentes; construa novos só quando necessário, usando tokens canônicos, escala e estados definidos. Nada de degradês decorativos, shadows exagerados, raios arbitrários, fontes novas, cores improvisadas, ícones sem rótulo ou títulos redundantes.
4. Use o padrão de tela e escreva textos curtos em pt-BR. Dados fictícios apenas em mockup; dados ausentes são — e não zero. Exiba datas/dinheiro no formato local sem mudar API.
5. Para cada ação, verifique loading, sucesso, vazio, erro e disabled conforme aplicável. Ações destrutivas exigem confirmação; respeite permissões e estados de origem. Não adicione auto-envios nem chamadas externas.
6. Teste temas, breakpoints 390/768/1024/1280/1440, foco e teclado, contraste, labels, zoom, textos longos, requisições e fluxos de negócio existentes. Compare screenshot lado a lado com a vitrine, corrigindo divergências.
7. Entregue a lista de telas, componentes reaproveitados, testes executados e exceções justificadas. Se não puder verificar, diga exatamente o que ficou pendente; não declare 100% de aderência.

Se a tarefa for somente visual, não altere rotas, payloads, autenticação, regras, dados, permissões, relatórios ou integrações. Para migração, mantenha rollback real por build/branch ou CSS escopado com markup anterior preservado; não prometa reversão por uma variável se a estrutura mudou.
