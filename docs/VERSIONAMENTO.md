# Versionamento do RevOps

O catálogo de releases é mantido em `packages/shared/src/releaseHistory.ts`, em ordem decrescente. O primeiro registro fornece APP_VERSION. Mantenha `package.json` raiz com o mesmo número.

## Fluxo para cada entrega
1. Identifique o conjunto de mudanças aprovado para distribuição. Não inclua PRs ainda não incorporados nem alterações futuras.
2. Atualize o catálogo com uma entrada nova. Use SemVer: MAJOR para mudanças incompatíveis, MINOR para funcionalidades e PATCH para correções compatíveis. Enquanto em 0.x, documente explicitamente mudanças incompatíveis. Não altere uma entrada histórica para incluir mudanças novas.
3. Informe o módulo, categoria (novidade, melhoria, correção ou segurança), título objetivo e impacto para o usuário. Não inclua segredos, dados de clientes, detalhes de exploração de vulnerabilidades ou logs técnicos.
4. Execute typecheck e testes, revise a entrada junto ao PR e integre as dependências. Crie tag Git vMAJOR.MINOR.PATCH somente após aprovação da versão candidata.
5. Compile o frontend e backend na mesma revisão Git limpa. Os builds incorporam commit e instante de compilação. Após deploy, verifique /versoes e a versão da API; o número deve coincidir e os commits devem estar alinhados.
6. Se houver rollback, publique novamente os artefatos correspondentes a essa revisão (seguindo o procedimento do banco e infraestrutura). A página reflete o código carregado, não supõe que uma versão mais recente do GitHub esteja em produção.

As notas são metadados do código, não um log de publicação: `recordedOn` é a data do registro das notas, `builtAt` é a compilação. O histórico anterior a 0.2.0 não foi reconstruído. Não há consultas GitHub em tempo de execução, banco novo ou cron. Builds locais sem Git podem exibir identificação desconhecida.
