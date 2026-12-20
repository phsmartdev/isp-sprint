# Portal externo BKT

Proposta de origem: https://clientes.bktele.com.br (DNS precisa ser criado). O RevOps permanece em revops.bktele.com.br.

- Build separado `dist-portal`, sem AppShell, AuthProvider, login nem roteador interno. Componentes visuais reaproveitados; o gateway e o servidor, não o frontend, impõem a autorização.
- Nginx serve somente a distribuição externa e encaminha somente /api/v1/public/ ao gateway local 3334. A lista de métodos e caminhos é fechada. O gateway não recebe as credenciais do banco, roda como usuário de sistema separado, não lê /opt/revops e não retransmite cookies, Authorization, redirects, Set-Cookie ou CORS arbitrário.
- O serviço interno exige segredo de encaminhamento nas rotas de compartilhamento; não resolve sessão nesses endpoints. O segredo não vai para navegador. Links ainda usam token existente, expiração e revogação correspondentes a cada recurso. Anexos são downloads. Ao ativar o portal, os avisos pessoais passam a expirar após 90 dias do envio (inclusive links antigos).
- Links externos: pesquisas, apresentação, kickoff, jornada, comunicados, pixels e anexos. Login/redefinição de senha e webhooks de integração não são conteúdo de cliente e permanecem na origem interna.
- O backend de negócio e banco existentes continuam sendo responsáveis por ler e registrar respostas. Isto é isolamento de origem, processos, permissões HTTP e segredos; não é uma réplica física de dados. Zero risco não existe. Para isolamento de dados total, evoluir para armazenamento de snapshots publicados e fila de respostas com credenciais restritas.

## Ativação controlada
1. Criar DNS A/AAAA da nova origem para a VM, confirmar certificado TLS e que os links atuais estão funcionando.
2. Integrar PR validado, rodar a atualização normal e então `sudo bash /opt/revops/deploy/vm/ativar-portal.sh clientes.bktele.com.br`.
3. Testar os cinco tipos de página com links reais de teste, download, revogação/expiração, tentativa de acesso ao login, API, MCP e orçamento; confirmar cookies nunca aparecem no portal. Não ativar sem essas verificações.
4. Para desligar, remover EXTERNAL_PUBLIC_URL e EXTERNAL_GATEWAY_SECRET do .env, esvaziar /etc/nginx/snippets/revops-public-legacy.conf, desabilitar vhost e serviço revops-portal, reiniciar API e recarregar Nginx. Links já enviados ao portal deixam de funcionar nesse rollback.
