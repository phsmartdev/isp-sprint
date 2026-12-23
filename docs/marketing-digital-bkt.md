# Integração de marketing digital da BKT
Site oficial: https://grupobkt.com.br

## WordPress
1. Em Configurações → Integrações → WordPress, informe https://grupobkt.com.br (ou a origem canônica https://www.grupobkt.com.br).
2. Ative, salve e clique em Testar conexão. A consulta pública usa /wp-json/wp/v2/posts; nenhuma credencial ou autorização de edição é necessária.
3. O plugin BKT RevOps Forms permanece independente, na integração Site. Mantenha selecionados só os formulários de contato comercial. Formulário de newsletter usa a coluna própria e não vira lead.

## GA4: iniciar coleta no site
1. No administrador do WordPress, instale/ative Site Kit by Google, caso ainda não esteja instalado.
2. Conecte a conta institucional da BKT e configure Analytics. Crie uma propriedade e um fluxo Web para grupobkt.com.br, se ainda não existirem. Selecione o fuso da empresa. Não instale uma segunda tag de Analytics em paralelo. Configure a coleta de acordo com as preferências de privacidade e consentimento do site.
3. Verifique a coleta no relatório em tempo real do Analytics. A Home do RevOps considera os últimos 30 dias completos, não dados em tempo real.
4. Anote o ID **numérico da propriedade**, não o ID de medição G-… usado no site.

## GA4: autorizar leitura no RevOps
1. No Google Cloud, habilite Google Analytics Data API em um projeto da BKT.
2. Crie uma conta de serviço dedicada. No GA4, conceda ao e-mail dessa conta acesso de **Leitor (Viewer)** apenas na propriedade da BKT.
3. Se autorizado pela política de segurança da organização, gere uma credencial da conta de serviço. Nunca envie a chave por e-mail, chat ou GitHub. No RevOps, preencha ID da propriedade, e-mail da conta de serviço e o campo private_key (PEM) diretamente nas configurações. A credencial fica cifrada no servidor.
4. Ative, salve e execute Testar conexão. Se a organização impedir chaves de conta de serviço, não contorne a política: será necessário adaptar o método de autenticação.
5. A Home de Marketing consulta métricas agregadas filtradas pelos hosts grupobkt.com.br e www.grupobkt.com.br; usa a Data API com escopo analytics.readonly. O cache é de 15 minutos por empresa e configuração. Falhas são exibidas sem transformar ausência de dados em zero.

## Newsletter
A newsletter sai do próprio RevOps (Marketing → Canais → Newsletter). Detalhes em `docs/MARKETING_STUDIO_OPERACAO.md`.

1. No RevOps: Newsletter → Configurar → copie o "Endereço para o site".
2. No WordPress: atualize o plugin BKT RevOps Forms para a versão 1.5 e cole em "Endereço da newsletter".
3. Faça uma inscrição de teste no rodapé do site. O formulário aparece na lista do plugin.
4. Marque o formulário na coluna Newsletter e salve. Faça outra inscrição e confirme pelo e-mail recebido.

O formulário marcado como Newsletter nunca entra no CRM como lead.

## Validação antes de produção
- Aplicar migrações 0227 e 0228 em homologação e executar build/typecheck e testes.
- Testar ambas as conexões com credenciais reais, incluindo respostas sem dados.
- Confirmar que um usuário sem Home de Marketing não acessa /home/digital.
- Conferir os totais e o período no GA4, a lista de posts no WordPress e a ausência de dados sensíveis nas respostas.
- Confirmar que o webhook de contato comercial permanece independente.

## Documentação oficial
- https://sitekit.withgoogle.com/documentation/supported-services/analytics/
- https://developers.google.com/analytics/devguides/reporting/data/v1/quickstart
- https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/batchRunReports
- https://developer.wordpress.org/rest-api/reference/
