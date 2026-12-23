# Central de módulos e acessos (23/12/2026)

Configuração → Acesso e segurança → Módulos e liberação (`/settings/modulos`). Evolui a tela que já existia; não há segundo motor de autorização, migração de banco nem dependência nova.

## Como o acesso é decidido
Uma função só, `resolveAuth` (`apps/api/src/http/context.ts`), extraída sem mudança de regra do antigo `buildAuth`. Ela atende a sessão, a prévia, a matriz e a prévia de impacto.

1. Usuário e empresa vêm da sessão, nunca do que o navegador manda.
2. Módulo ligado na empresa (teto: nenhuma liberação passa por cima).
3. Regra da pessoa (bloqueio vence liberação).
4. Perfil que sempre recebe: em Marketing, Diretoria e Administrador (`ALWAYS_RELEASED_PROFILES`, decisão de 26/11/2026). Só o bloqueio individual tira.
5. Regra da equipe (bloqueio vence liberação).
6. Modo do módulo: todos os perfis com acesso ou só liberados.
7. Nível do perfil no módulo técnico (o maior entre os perfis).
8. Funcionalidade ligada, com as dependências dela.
9. Ação sensível (vale se qualquer perfil permitir).
10. Regras do próprio registro: dono, equipe, setor, centro de custo, área privada.

Regra vencida não vale.

## Telas
| Aba | O que faz | Endereço |
|---|---|---|
| Catálogo de módulos | Situação, filtros, revisão de acessos | `?situacao=&filtro=&busca=` |
| Módulo | Disponibilidade, funcionalidades, regras, dependências, histórico | `?modulo=crm&secao=regras` |
| Liberações e bloqueios | Todas as regras | `?aba=regras` |
| Ações sensíveis | Por perfil, salvas em lote com motivo | `?aba=acoes` |
| Matriz de acesso | Por pessoa, perfil ou equipe | `?aba=matriz&ver=perfil` |
| Prévia de acesso | O que a pessoa pode e de onde vem a decisão | `?aba=previa&pessoa=` |

`?cfg=contratos` continua abrindo a configuração do módulo Contratos.

## API
- **Sem mudança de contrato:** `GET /admin/modules`, `PUT /admin/modules/:module`, `POST /admin/modules/:module/grants`, `POST /admin/module-grants/:id/revoke`, `GET|PUT /admin/actions`, `GET /admin/access-preview/:id`, `GET /admin/logs`. As respostas ganharam campos; o PUT do módulo aceita `expected` (opcional) e devolve 409 se a configuração mudou enquanto a pessoa editava.
- **Novas, só para quem administra:** `POST /admin/modules/:module/impact`, `PUT /admin/actions/batch`, `POST /admin/actions/impact`, `GET /admin/access-matrix`, `GET /admin/access-review`. As de impacto e revisão não gravam.
- Gravações de política rodam em transação, uma por vez na empresa, com a auditoria junto. Cache de autorização: não há; revogar vale na requisição seguinte.
- **Auditoria:** os mesmos eventos (`module.update`, `module.grant`, `module.grant_revoked`, `security.action`, `security.update`), agora com a regra anterior e o motivo das ações sensíveis. Em Logs, filtro "Módulos e permissões".

## Matriz
Verde: abre todas as funcionalidades que a empresa mantém ligadas. Laranja: parte. Neutro: nenhuma. Vermelho: bloqueio explícito. `FEATURE_LEVELS` (domínio) diz o nível que abre cada funcionalidade; serve só para explicar, e um teste o confere com o registro de rotas.

## Diferenças entre a especificação e este repositório
Vale o código, como a especificação manda.
- São 9 módulos de negócio. Existe Pessoas & Gestão. Não existem aqui Início, Agenda de campo e NOC/Monitoramento como módulos.
- São 36 funcionalidades (não 27), 16 módulos técnicos e 6 ações sensíveis (não há "conectar IA ao painel de Inteligência").
- São 5 perfis: Administrador, Diretoria, Gerência, Supervisão e Operação. Diretoria administra; não é só leitura.
- Há uma precedência a mais (item 4 acima).
- `brand.ts` e a identidade Yepnet não estão neste repositório. O tema Yepnet não foi validado aqui.

## Limitações conhecidas (anteriores a esta entrega)
- **Funcionalidades que só escondem a tela:** `crm.oportunidades`, `contratos.contratos`, `gestao_time.desempenho`, `gestao_time.times` e `produto.catalogo` não têm regra de rota. Desligadas, somem da interface, mas a API segue aceitando quem tem nível no módulo. Para barrar no servidor, desligue o módulo ou tire o nível. A tela avisa. Risco médio: não dá acesso a quem não tinha nível. Corrigir muda acesso existente e pede decisão.
- O botão voltar do navegador não pede confirmação com alteração pendente (o roteador atual não permite); abas, links e fechar a página pedem.
- O organograma (`/admin/org-chart`) faz consultas por pessoa e fica lento com centenas de usuários. Pode passar a usar a leitura em lote.

## Publicar e voltar atrás
Publicar: script da VM, sem migração. Voltar: publicar a versão anterior; nenhum dado precisa ser desfeito, porque as tabelas são as mesmas.
