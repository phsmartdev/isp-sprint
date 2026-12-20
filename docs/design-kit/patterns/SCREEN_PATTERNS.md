# Padrões oficiais de tela
Use a vitrine navegável como exemplo sem dependências. O mesmo shell é compartilhado; cada tela possui um heading principal e uma ação principal contextual.

| Tela | Estrutura | Interação |
|---|---|---|
| Dashboard | Cabeçalho → 2 KPIs por linha no celular, até 4 no desktop → gráficos/tabela → próximos passos | período explícito, carregando/vazio/erro, tendência e fórmula |
| Lista | Cabeçalho e ação → filtros (mantidos no endereço quando apropriado) → tabela → paginação | busca, status, ordenação, seleção, abrir detalhe |
| Ficha | Breadcrumb → título e status → resumo → blocos por finalidade → suporte | 1/2/3 painéis adaptativos, abas se necessário, sem aba para cada campo, editar com validação |
| Kanban | Cabeçalho → colunas com nome e quantidade → cartões | mudar etapa por teclado e alternativa seletor; drag é opcional; scroll horizontal só no quadro |
| Formulário | Título → seções por assunto, 1/2 colunas → rodapé de ações | label/erro, salvar/aguardar, confirmar saída se alterações não salvas |
| Preferências | Lista de blocos ou grupos com propósito e controles claramente nomeados | feedback de salvamento; tema claro/escuro/sistema |
| Login/público | Superfície neutra, marca autorizada, card central 360–440 px; ação principal | erros claros, estado ocupado, recuperação apenas se disponível; não copiar autenticação do RevOps |
| Relatório | Cabeçalho, período e filtros → totais → gráficos com tabela equivalente → detalhes | exportar apenas quando existente; print sem navegação |

## Critérios visuais de aceite
Desktop 1440: menu 228 px, barra 72 px, área flexível e espaçamento coerente; móvel 390: menu em gaveta, navegação e filtros acessíveis, nenhuma rolagem lateral de página. Nenhum dado inventado; nenhum componente destrutivo sem confirmação apropriada. Verifique todas as combinações dos estados de dados e da permissão no projeto alvo.
