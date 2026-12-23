# Marketing Studio — operação e ativação
## Requisitos
Aplicar migrations 0231, 0232 e 0233; rodar typecheck, suíte e build completo do monorepo; validar rotas e permissões em staging. Ativar Marketing → Estúdio de Marketing em Permissões, com Campanhas próprio para autoria, equipe para revisão, total para liberação e revogação. Configuração de segredos exige também Configurações total e sessão humana.
## Canais
WordPress e GA4 continuam no painel de Inteligência Digital. Search Console usa a conta de serviço do GA4 com acesso de leitura à propriedade sc-domain:grupobkt.com.br. YouTube usa a chave já existente e ID do canal. Instagram (Graph API da Meta), LinkedIn organização, TikTok e Spotify show usam credencial de leitura cifrada cadastrada no Estúdio; o administrador deve obter e renovar tokens via aplicativos autorizados. O coletor registra somente métricas realmente retornadas, com período, fonte e método. TikTok requer user.info.basic e user.info.stats; LinkedIn deve usar uma versão ativa. Spotify retorna episódios, não ouvintes. As métricas de alcance, tráfego de fontes privadas, ouvintes, inscritos newsletter podem ser registradas pelo relatório oficial; concorrentes somente indicadores públicos. Não existe coleta clandestina ou estimativa de dados privados.
## Fluxo editorial
Rascunho → aprovação Operação (perfil operacao) → Supervisor (perfil supervisor, Campanhas equipe) → Gestor (perfil gerencia ou gestor, Campanhas equipe) → aprovado → liberação (Campanhas total) → registro de publicação efetiva feito manualmente. Cada etapa é decidida por uma pessoa diferente. Quem produz e envia a própria peça não aprova a etapa Operação: ela vai direto ao supervisor ou, sem supervisor, ao gestor (ver Aprovações e sino). Uma devolução exige edição e nova revisão; revogação/reabertura também gera nova revisão. Histórico de decisões append-only com ator, etapa, momento, parecer e revisão. Data editorial distinta do prazo da tarefa; vincular a tarefa existente. Histórico de revisões imutável e decisões auditadas. Reabrir após revogar. A IA usa o roteador de orçamento existente com dados agregados, sem executar ações; a Béka de licitações não muda de escopo.
## Portais e Bio
1. Cadastrar cada material com audiência Colaboradores ou Clientes e parceiros (externo), arquivo PNG/JPG/WebP/PDF ou link autorizado. Conferir direitos de uso e arquivo, aprovar e liberar; limite de 2 MB por arquivo. Bio: cadastrar destinos permitidos e posição, aprovar e liberar.
2. Gerar ZIP da audiência desejada. Os pacotes não fazem chamadas para RevOps e não incluem rascunhos, materiais revogados, opiniões internas, IDs, PII ou credenciais. Os portais de colaboradores e externos são fisicamente distintos. O pacote externo inclui kit de arquivos.
3. Em host separado, usar Python 3, instalar/atualizar ClamAV, criar usuário de publicação com escrita limitada a /srv/bkt-marketing; o processo web tem apenas leitura. Usar `python3 deploy/vm/publish-marketing.py pacote.zip brand-public` ou `brand-staff` ou `bio-public`. O script valida a audiência, recusa caminhos arbitrários, verifica limites, escaneia arquivos e troca o release atomicamente. Não hospedar no RevOps. O deploy do ZIP é manual nesta versão; o sistema não presume publicação efetiva.
4. Configurar vhosts HTTPS separados usando nginx-marketing.example.conf. O portal de colaboradores exige autenticação independente (preferir Microsoft 365 SSO + MFA); não ativar sem proteção de todo o vhost. Não há proxy para API. Registrar acesso e monitorar publicação no host isolado.
5. Revogação: revogar no Estúdio, gerar novo ZIP e implantar imediatamente. A versão anterior deixa de ser servida quando o symlink muda; cache no-store. Antes dessa implantação, o material anterior continua disponível, por isso o procedimento deve ser operacionalizado e monitorado. Não servir diretórios de releases antigos.
6. Antes do go-live: validar acesso anônimo negado ao portal de colaboradores, tentativas a /api/v1, login e CRM retornando 404, conteúdo de outra audiência ausente, cabeçalhos, links, download, malware, revogação e rollback. Não reutilizar cookies/API/chaves do RevOps. Não afirmar que segurança é absoluta.
## Limitações conhecidas
O editor Bio permite links ordenados e prévia responsiva; não tem embeds de redes sociais. Há medição de carregamentos e aberturas de links através do log mínimo do host Bio; executar marketing-access-summary.py para produzir JSON, importar no Estúdio (até 100 linhas por lote). Não identifica visitantes ou usuários únicos, não mede conversões e não elimina bots. As páginas de redirecionamento são estáticas e somente para destinos autorizados; sem API interna. O upload permite imagens e PDF pequenos, sem upload de vídeo; link oficial pode indicar vídeos. Não há agendamento automático de publicação em redes; registro editorial é manual. Conectores coletam sob demanda, sem renovação automática OAuth. Requer validação real com credenciais e ambiente de staging.

## Gestão de tráfego pago
Campanha com plataforma (Meta Ads, Google Ads, LinkedIn Ads, TikTok Ads ou outro), objetivo (reconhecimento, tráfego, engajamento, ABM), janela, orçamento de mídia em centavos e UTM, opcionalmente vinculada ao quadro e orçamento da tarefa. Após três aprovações e liberação, registra consumo diário real, impressões, cliques, resultados e fonte. Indicadores CTR, CPC e CPM derivam dos lançamentos; não são inventados. Não compra mídia nem debita o orçamento financeiro; o consumo financeiro oficial permanece no módulo Orçamento. Ações financeiras exigem permissão ver_financeiro.


## Implantação e segurança obrigatórias

### Publicação automática (protocolo v3)
1. Na interface, Gestão com acesso total solicita a primeira publicação para cada audiência. O serviço não gera ZIP manual para download.
2. Liberação ou revogação altera o estado desejado na mesma transação PostgreSQL da decisão. A fila é persistente por empresa/destino; o worker do servidor VM tenta a cada 15 segundos. Não depende do navegador, não aceita destino livre e não usa callback no RevOps.
3. O worker envia um comando Ed25519 assinado por SSH de saída com chave exclusiva, host key fixada e sem shell, forwarding ou autenticação por senha. O receptor aceita somente os três destinos fixos. Nenhuma credencial, sessão, IP interno ou API do RevOps é fornecida ao host externo.
4. Revogar um material envia primeiro um comando assinado de retirada de toda a superfície. Após confirmação, o worker republica somente as revisões ainda liberadas. Falhas repetem a operação; sequência e geração monotônicas impedem replay e regressão, inclusive durante mudanças concorrentes.
5. Cada publicação tem lease máxima de cinco minutos; a cada dois minutos um comando de renovação leve estende a validade sem retransferir e reescanear todos os arquivos. O Nginx verifica a lease em cada requisição via serviço exclusivamente local. Expiração, falta da lease, serviço fora do ar ou ponteiro inconsistente bloqueiam o acesso. O timer de limpeza é auxiliar, não é a barreira de segurança. Conexões e downloads já iniciados ou cópias feitas pelo usuário não podem ser revogados retrospectivamente.
6. Em emergência local, `revoke-marketing.py brand-public` (ou outro destino) cria bloqueio persistente. Retomar somente com autorização: remover `.emergency-stop` do destino no host externo e solicitar nova publicação. O worker nunca ignora o bloqueio.

### Pré-requisitos da VM externa (não executar no RevOps)
- VM Ubuntu exclusiva, DNS e TLS independentes, Nginx com auth_request, OpenSSH, Python 3.9+, OpenSSL 3.x, ClamAV atualizado; não hospedar banco ou API internos. Bloquear tráfego externo de saída para redes internas e permitir SSH de entrada somente da origem RevOps autorizada. Porta 8799 exclusivamente loopback. Somente 443 público; autenticação independente para colaboradores.
- Gerar uma chave Ed25519 de **assinatura** (OpenSSL) e uma segunda chave Ed25519 de **transporte SSH**. Manter ambas as privadas no servidor RevOps, acessíveis apenas à conta do serviço (0600). Transferir ao host externo somente as públicas. Verificar a fingerprint do host SSH fora da sessão e fixar em known_hosts; não usar TOFU. Criar arquivo htpasswd independente para colaboradores, com HTTPS obrigatório; preferir SSO corporativo/MFA quando disponível.
- No host dedicado: instalar dependências, atualizar base ClamAV, copiar a pasta deploy/vm, rodar `sudo BKT_CONFIRM_ISOLATED_HOST=YES bash install-marketing-host.sh assinatura.pub.pem transporte.pub colaboradores.htpasswd`. O instalador configura usuário mínimo, forced command, gate de lease, timer e snippets, mas não habilita domínio público. Validar `nginx -t`; usar marketing-vhosts.example.conf somente depois de provisionar certificados e DNS. Testar 401 sem credenciais no portal de colaboradores e 403 para lease expirada.
- Na VM RevOps, depois de migrar e ANTES de publicar, configurar variáveis protegidas: MARKETING_PUBLICATION_TENANT_ID, MARKETING_PUBLICATION_SSH_HOST, MARKETING_PUBLICATION_SSH_USER (bkt-publish), MARKETING_PUBLICATION_SSH_PORT (22 por padrão), MARKETING_PUBLICATION_SSH_KEY_FILE, MARKETING_PUBLICATION_KNOWN_HOSTS_FILE, MARKETING_PUBLICATION_KEY_FILE. Caminhos absolutos; nenhuma chave no banco ou repositório. Sem configuração completa a UI bloqueia publicação. Reiniciar serviço VM (server.ts inicia worker). Implantação serverless não executa esse worker; usar a VM.
- Não usar a versão antiga do publisher nem os pacotes v2. O gate rejeita leases antigas. Verificar serviço `marketing-lease.service`, timer `marketing-expire.timer`, logs de entrega e status da UI; falha persistente exige investigar infra, nunca desativar a validação.

### Perfis e financeiro
- Configurar módulo Marketing liberado à equipe; Operação precisa nível Próprio em Campanhas (não é padrão global), Supervisor nível Equipe com vínculo de liderança, Gerência nível Total; três pessoas distintas. Sem troca de identidade ou bypass.
- Tráfego: linha aprovada no mês; uma campanha por mês, várias campanhas compartilham o limite da linha. Lançamento financeiro é despesa oficial comprovada. Correções exigem motivo e histórico; cancelamento deixa consumo não conciliado. Leitura de valores exige ação financeira, acesso ao Orçamento e centro de custo autorizado. 
- ClamAV é obrigatório no serviço RevOps para anexos e no host externo para material. Arquivos limitados a 2 MiB; históricos não duplicam base64. Sem scanner seguro não há upload/download/publicação de arquivos.

### Coleta digital
- Coleta social diária pelo cron /cron/alerts para conexões autorizadas e configuradas por pessoa ativa; reconfigurar conexões anteriores. Indicadores manuais e oficiais separados, base de estoque/acumulado/período explícita; comparação exige mesma base, método, rede, período e indicador.
- Autorizar tokens de leitura próprios nas plataformas; GA4 deve estar instalado e coletando, Search Console autorizado, YouTube com API habilitada. Newsletter continua sem provedor definido. Não simular números nem interpretar ausência como zero.

### Homologação de release
- Migrações 0234–0237 no PostgreSQL de staging, com backup e verificação de schema; CI completo verde. Testar escopo de dois times, três assinaturas distintas, correção/duplicidade de despesas, rejeição de anexo malicioso e UI em desktop/mobile.
- Suite `python3 deploy/vm/test-marketing-publication.py` usa OpenSSL 3 e HTTP real no Linux. Testes Vitest marketingStudioSecurity, marketingPublicationQueue e marketingStudioScope cobrem protocolo, fila persistida, falha/retry, concorrência de decisão e escopo.
- Na VM de homologação: publicar os três destinos; verificar cliente não vê colaboradores; autenticação staff sem cookies RevOps; tentativa de SHA/pacote adulterado, replay e expiração; simular corte SSH em revogação e confirmar bloqueio em até cinco minutos da última lease válida; restaurar comunicação e verificar republicação sem conteúdo revogado. Validar com contas OAuth de teste antes de declarar coleta real.
- Liberação em produção somente após evidências. Não há VM nem credenciais autorizadas ainda; implantação real foi deliberadamente deixada desligada.

O script prepare-marketing-keys.sh gera as duas chaves na VM interna sob a identidade do serviço e recusa sobrescrever chaves existentes. A suíte marketingSocial.test.ts usa respostas simuladas das quatro APIs e confirma identificação do perfil, base dos indicadores, falha de autenticação e não exposição do token. Não equivale à homologação OAuth real.

### Cadastro e inteligência digital
- Em **Inteligência Digital → Canais**, cadastre uma marca própria e adicione um ou mais perfis (Instagram, Facebook, LinkedIn, YouTube, TikTok ou Spotify). O endereço público HTTPS basta para iniciar; o ID oficial pode ser informado posteriormente.
- Em **Concorrentes**, cadastre a empresa, região/segmento e seus perfis. Registre apenas indicadores públicos verificáveis, com período, base e fonte. Compare registros com o mesmo canal, indicador, período, base e método.
- A visão geral usa dados efetivamente recebidos e identifica a data/período de cada indicador. O Radar BKT mostra sinais disponíveis e fontes que precisam de atenção. Ausência de dados é indicada por travessão, não por zero.
- Credenciais de leitura são independentes dos cadastros. Conexões oficiais existentes são preservadas e podem coexistir por perfil na mesma rede. A coleta pública do YouTube depende da integração oficial; Facebook e outros indicadores não retornados pelos conectores disponíveis são registrados manualmente. Nenhuma credencial de concorrente deve ser cadastrada.
- A atualização da aplicação continua usando a VM atual; os portais públicos/autenticados permanecem desativados até homologação isolada. Não é necessário criar nova VM para utilizar os cadastros internos.

### Estratégia padrão CMO — BKT
A fundação foi configurada com uma taxonomia e uma régua editorial, para dispensar decisões técnicas de configuração pelo usuário. Os campos são editáveis pela operação; materiais históricos não recebem classificações fictícias.

- **Prioridade comercial:** B2G e B2B — autoridade em infraestrutura, conectividade, segurança, computação em nuvem e soluções para operações críticas; conteúdo de educação, cases verificáveis, relacionamento e ABM. Comunicação institucional sem associação político-eleitoral, com autorização de imagens e clientes.
- **Pilares editoriais:** autoridade e infraestrutura; soluções e inovação; cases e impacto; educação e inteligência de mercado; relacionamento e eventos; marca e pessoas. Objetivos: reconhecimento/reputação, demanda, relacionamento/ABM, intenção comercial, confiança/fidelização.
- **Régua inicial** (propostas, não disparos automáticos): LinkedIn e Instagram 2 vezes por semana; site 2 artigos/cases ao mês; YouTube 1 vídeo/mês; Facebook 1 publicação/semana; TikTok 1 vídeo educativo/semana quando houver pauta apropriada; Spotify e newsletter 1 edição/mês. A ferramenta oferece pautas originais pré-preenchidas por canal e mantém as aprovações de sempre.
- **Radar BKT:** acompanhar alcance/ impressões, audiência, engajamento, sessões, cliques e publicações; crescimento de audiência por snapshots equivalentes; comparação pública por concorrente/canal, mesmo período, base e método. O dashboard não infere conversões, engajamento por postagem ou crescimento sem evidência. Não define metas quantitativas definitivas até a primeira janela completa de dados; a régua é ajustada após 30 dias.
- **Análise competitiva:** comparar perfis oficiais de concorrentes B2B/B2G relevantes no mesmo mercado; avaliar frequência de publicação, audiência, temas e formatos, sem acessar dados privados. A coleta automática depende dos indicadores permitidos pela API de cada rede. Para concorrentes cuja plataforma não oferece coleta autorizada, registrar dados públicos com fonte e data.
- **Brand Hub:** categorias predefinidas de identidade visual, apresentação institucional, catálogo de soluções, case/evidência, template, comunicação interna e outros; separação colaboradores versus clientes/parceiros. Liberação externa continua bloqueada até homologação.
- **Primeira conexão:** a função Adicionar rede social utiliza o nome da organização como marca própria padrão. Os endereços/IDs reais e credenciais de leitura da plataforma são fornecidos pelo administrador ao conectar a conta. Nenhum token, perfil competitivo ou acesso é presumido.

O benchmark inicial BKT é preparado sem credenciais e sem observações inventadas: Marvitel e Infonet (local), ITS Brasil (regional), Claro empresas Brasil (referência nacional de posicionamento, não comparação direta de escala). Perfis públicos consultados em dezembro de 2026: [Marvitel](https://www.linkedin.com/company/marvitel), [Infonet](https://www.linkedin.com/company/infonetse), [ITS Brasil](https://www.linkedin.com/company/itsbrasil), [Claro empresas Brasil](https://www.linkedin.com/showcase/claro-empresas-brasil/). A ação é idempotente, preserva registros existentes e não acessa contas privadas. A lista pode ser refinada à medida que o histórico de oportunidades e licitações revelar concorrentes efetivos.

## Endereços públicos servidos pelo próprio RevOps (22/12/2026)
- `<PUBLIC_URL>/bio`: Link na Bio. Só existe depois de "Publicar"; entrega o pacote das revisões liberadas, sem script nem sessão. Revogar, ocultar ou "Tirar do ar" vale na hora. O host externo assinado continua opcional.
- `<PUBLIC_URL>/brandhub`: Brand Hub por link gerado em Brand Hub › Publicação e acessos. **Direto** não pede cadastro e só conta downloads. **Restrito** pede nome, setor e e-mail (colaborador) ou nome e secretaria (cliente), registra acesso e download por pessoa e permite revogar a pessoa ou o link.
- Os dados do formulário são declarados, não verificados: o que protege o material interno é o código do link, o domínio de e-mail exigido e a revogação. Por isso o endereço curto sem código só pode apontar para o público de clientes.
- Arquivo já baixado não volta: revogar impede novos acessos.
- ClamAV é instalado pelo `instalar-revops.sh`; sem ele, todo anexo do Marketing é recusado.
- Materiais até 7 MB, incluindo .docx e .pptx sem macro. Imagens da Bio e das pautas até 2 MB (reduzidas no navegador).

## Canais e tráfego pago (22/12/2026)
- **Canais:** cada canal tem os próprios indicadores (`services/channelReport.ts`). GA4 e Search Console são consultados na hora pela conta de serviço, com 15 minutos de memória. "Cliques buscando a BKT" soma as buscas com o nome da marca. Redes e newsletter usam os indicadores coletados ou registrados; o que a fonte não informa fica vazio, com o motivo.
- **Gestão de tráfego:** relatório só de leitura. Meta Ads atualiza uma vez por dia pela conta conectada (permissão `ads_read`); Google, LinkedIn e outras entram por CSV dividido por dia. Reimportar substitui os dias, sem somar em dobro.
- **Decisões** (`packages/domain/src/adTraffic.ts`): comparam o custo por resultado com a meta ou, sem meta, com a média das outras campanhas do mesmo tipo. Campanha de marca é avaliada por custo de mil impressões e frequência, nunca por contato. Menos de 5 resultados não gera "escalar" nem "pausar", exceto gasto alto sem nenhum resultado.
- **CRM:** leads, oportunidades, vendas e contas-alvo vêm da campanha marcada no lead e na oportunidade. A ligação é automática quando os nomes são iguais e pode ser ajustada na tela.
- **Acesso:** quem tem "Gestão de Tráfego Pago" vê todo o relatório, inclusive o investimento em mídia. Isso não abre o Orçamento da empresa.
- **ABM:** pautas e materiais podem ser marcados com uma conta-alvo; a Conta 360 lista o que foi feito para ela.

## SEO (22/12/2026, parte 1 de 3)
**Onde:** Inteligência Digital › SEO (`/marketing/digital/seo`), dentro do acesso "Inteligência Digital". Não há item novo no menu.

**Coletas em segundo plano** (`services/seoWorker.ts`): fila em `seo_runs`, uma coleta por vez, iniciada junto com a API. Horários de Brasília.

| Fonte | Quando | Observação |
|---|---|---|
| Search Console | Todo dia, 5h | Primeira vez traz 16 meses; depois, os últimos 10 dias |
| Google Analytics | Todo dia, 5h | Só visitas do canal "Organic Search" |
| Páginas importantes | Todo dia, 6h | Definidas em Domínios |
| Indexação (URL Inspection) | Todo dia, 6h | Até 60 páginas por dia, as mais antigas primeiro |
| Auditoria completa | Domingo, 3h | Até 300 páginas, 0,4 s entre leituras |
| PageSpeed e CrUX | Domingo, 4h | Até 12 páginas, celular e computador |

Falha de rede ou limite: nova tentativa em 30 min, 1 h, 2 h… até o próximo horário. Falta de acesso: espera o próximo horário ou a chave ser salva de novo. O último dado bom nunca é apagado.

**Google:** usa a conta de serviço do GA4 já cadastrada. Ela precisa ter acesso à propriedade no Search Console (de Domínio ou de endereço `https://`: o RevOps usa a que estiver autorizada, sem exigir DNS), com a Google Search Console API habilitada. O PageSpeed usa chave própria, gratuita, em Configurações › Integrações.

**Rastreador** (`services/siteCrawler.ts`, `services/safeFetch.ts`): só lê os domínios cadastrados, segue o robots.txt, não executa scripts e identifica-se como `BKT-RevOps/1.0`. O DNS é conferido e a conexão usa o IP conferido; redes internas são recusadas. **Se a VM resolver o site para um IP interno (DNS interno da BKT), a auditoria é recusada com esse motivo.** Aponte o DNS da VM para o endereço público do site.

**Cálculos:** posição média ponderada por exibições; CTR = cliques ÷ exibições somados; dimensão não medida sai da nota e o peso é repartido; sem histórico cobrindo o período anterior inteiro, não há comparação. A nota é interna do RevOps (`packages/domain/src/seo.ts`).

**Atividades:** entram no backlog do Quadro do Marketing (`mkt_action_links` guarda a origem e os números daquele momento). A mesma origem não gera duas tarefas abertas.

**Ainda não testado com credenciais reais:** PageSpeed, CrUX e URL Inspection. Os testes usam respostas simuladas.

## Reputação Digital e alertas (22/12/2026, parte 2 de 3)
**Onde:** Inteligência Digital › Reputação Digital (`/marketing/digital/reputacao`), no mesmo acesso "Inteligência Digital". Cinco divisões: Visão geral, Menções, Concorrentes e Share of Voice, Termos monitorados, Riscos e alertas.

**Fontes** (`services/feedReader.ts`): RSS, Atom, Google Alertas em RSS e sitemap de notícias. Só com o endereço do site, o RevOps procura o feed anunciado e os endereços comuns. Sem feed, a fonte fica como "Falta configurar" e a tela diz o que fazer. Instagram e Facebook reaproveitam `mkt_meta_content`; menção apagada na rede sai daqui. Comentário usa o link da publicação onde ele está.

**Arquivo dos portais** (`services/siteArchive.ts`): cada fonte com site é pesquisada pelo nome das nossas marcas e projetos na consulta pública do WordPress (`/wp-json/wp/v2/posts`) ou, sem ela, na busca do site em RSS. Volta 12 meses na primeira vez e quando os termos mudam; depois, uma vez por dia, olha os últimos dias, porque o RSS só mostra as notícias mais novas. Respeita o robots.txt. Site sem busca legível fica só com o RSS.

**Adicionar por link:** a equipe cola até 10 endereços. O RevOps lê título, data e texto, classifica e cadastra o portal como fonte, cujo arquivo é pesquisado em seguida. Redes sociais de terceiros não são lidas.

**Busca na web** (`services/webSearch.ts`): procura todos os nomes dos grupos ativos e os concorrentes no GDELT, em páginas em português. Nome curto, como BKT, vai com as palavras de contexto. Índice aberto de notícias (sem chave, uso comercial permitido com citação, uma consulta a cada 6 s). A primeira busca volta 12 meses para as nossas marcas, em quatro partes de três meses, e três meses para os concorrentes; as seguintes, 1 semana. Site com menção nossa confirmada é cadastrado como fonte (até 10 por rodada). Site excluído por alguém não volta (`rep_settings.removed_hosts`).

**Coleta** (`services/reputationWorker.ts`): a cada 4 horas por fonte (ajustável), uma por vez, até 40 matérias novas por rodada. Segue o robots.txt, passa pelo mesmo bloqueio de rede interna do SEO e identifica-se como `BKT-RevOps/1.0`. Falha: 1 h, 2 h, 4 h… até 24 h.

**O que fica guardado:** título, endereço, data, fonte e um trecho de até 280 caracteres. A matéria inteira é lida na hora e descartada. `rep_seen` guarda título e resumo de até 500 caracteres por 120 dias, para não reler e para testar termos. Nome de quem comentou não é guardado.

**Regras** (`packages/domain/src/reputation.ts`), sem IA:
- termo de uma palavra com até 3 letras só vale com contexto por perto ou com o nome completo no texto; termo excluído derruba a menção; o descarte fica visível com o motivo;
- sentimento só conta palavra na mesma frase e perto da marca; palavra negada ("sem falhas") não é queixa; em comentário na nossa página vale o texto todo;
- risco crítico = negativa com assunto sensível em imprensa, governo ou setor. Toda classificação mostra o motivo e pode ser revista;
- mesma página conta uma vez; título com 80% das palavras iguais em até 5 dias é republicação e soma no mesmo item.

**Share of Voice** = menções da marca ÷ menções da marca e dos concorrentes × 100. Redes sociais e projetos ficam fora: só lemos os comentários das nossas páginas. Não é participação de mercado. Concorrentes vêm do cadastro da aba Concorrentes. Concorrente com nome de uma palavra (Claro, Vivo) exige maiúscula e contexto de telecom.

**Alertas** (`services/reputationAlerts.ts`, tabela `mkt_alerts`): juntam SEO e Reputação. Limites e canal em "Editar limites". Parecidos viram um só; no máximo um e-mail por hora, exceto crítico; resumo na segunda às 8h. Usam as notificações e o SMTP de Marketing que já existem. "Acima do normal" só vale depois de 14 dias de coleta. Matéria com mais de 3 dias entra no histórico sem avisar.

**Primeira vez:** com Google Analytics ou WordPress conectado, os grupos e as fontes aprovadas são criados sozinhos. Sem isso, o botão "Começar com a lista sugerida" faz o mesmo. O histórico começa na primeira coleta.

**Ainda não testado com os sites reais:** o ambiente de desenvolvimento não acessa os portais. Os testes usam feeds simulados. Depois de publicar, confira a situação de cada fonte em Termos monitorados.

**Fora desta parte:** diários oficiais, menções de terceiros no LinkedIn e perda de backlink.

## Link na Bio em página única (22/12/2026)
A Bio deixou de passar por aprovação bloco a bloco. A página inteira é um rascunho só (`mkt_bio_pages`), que salva sozinho e aparece por completo na prévia, inclusive o que ainda não foi publicado.

- **Editar:** acesso de equipe no Marketing. Não muda o que está no ar.
- **Publicar:** acesso total. Grava todos os blocos de uma vez em `mkt_studio_entries`, com versão, decisão e auditoria em nome de quem publicou, e põe a página no ar. Bloco excluído fica como revogado.
- Bloco visível e incompleto impede publicar; oculto pode ficar incompleto.
- Quem já tinha blocos começa com eles no rascunho. Blocos em análise saem da fila de aprovações quando a página é publicada.
- Destinos aceitos continuam restritos à lista de `approvedLink`. Número com DDD vira link do WhatsApp.
- O link mostrado vem de `PUBLIC_URL`. Se ele for um IP, a tela avisa que não serve para o Instagram.

Pautas, materiais e tráfego continuam com as aprovações de sempre.

As redes sociais ficam sempre no rodapé branco da Bio, com as cores oficiais, em qualquer posição do bloco na lista.

## Visão geral somando as redes (22/12/2026)
`services/digitalOverview.ts` calcula os seis indicadores dos últimos 30 dias completos; cada total abre em parcelas por canal e lista o canal ligado que ainda não informou.

- **Audiência:** último número de seguidores ou inscritos de cada perfil próprio ativo, mais a newsletter. As datas podem ser diferentes.
- **Impressões:** visualizações ou impressões das publicações em todas as redes. O Facebook chega dia a dia e é somado.
- **Publicações:** lista coletada no Instagram e no Facebook, contadores das outras redes, calendário quando a rede não informa, e artigos e cases novos do site.
- **Visitas ao site:** sessões do GA4. **Engajamento no site:** sessões engajadas do GA4, em porcentagem.
- **Cliques de interesse:** eventos `click` (links que saem do site), `file_download` e `cta_click` do GA4, mais os cliques de Instagram e LinkedIn. Os dois primeiros dependem da medição otimizada ligada no GA4. O `cta_click` só aparece se o site enviar esse evento.

A variação só aparece quando todas as parcelas têm o período anterior.

## Newsletter (22/12/2026)
Canais › Newsletter. O RevOps guarda a lista, monta, envia e mede; não há ferramenta externa. Tabelas `mkt_news_*` (migração 0256), regras em `packages/domain/src/newsletter.ts`, envio em `services/newsletterWorker.ts`.

- **Antes do primeiro envio:** `PUBLIC_URL` com https e domínio público; SMTP do canal Marketing em Configurações → E-mail e alertas; SPF, DKIM e DMARC no domínio. Sem os dois primeiros, o sistema recusa o envio e diz o motivo.
- **Inscrição:** plugin BKT RevOps Forms 1.5 (coluna Newsletter), página de inscrição, convite de leitor, cadastro da equipe e importação CSV. Inscrição própria pede confirmação por e-mail (pode ser desligada). Cadastro e importação exigem declarar a autorização. Quem saiu não volta por cadastro nem importação.
- **Quem faz o quê:** equipe monta, testa e pede aprovação; acesso total envia, importa e configura.
- **Envio:** 15 e-mails a cada 20 segundos, até o limite diário (padrão 1.500 em 24 horas). Ao atingir o limite ou se o servidor recusar a conta, espera e continua sozinho. Envio interrompido no meio não é repetido, para ninguém receber duas vezes. E-mail recusado como inexistente sai da lista; devoluções que chegam depois na caixa do remetente não são lidas.
- **Dois assuntos:** a partir de 50 pessoas, 20% testam. Duas horas depois do último envio do teste, a versão mais aberta vai para o restante.
- **Medição:** abertura por imagem (estimativa) e clique por link próprio. Acessos nos primeiros 15 segundos ou de antivírus conhecidos não contam. O destino do link fica no servidor e nunca vem da URL.
- **Contas esquentando:** só cliques, em 30 dias. Quente com 5 cliques, ou 3 cliques de pelo menos 2 pessoas. Gera uma tarefa para o responsável (ABM, depois CRM), no máximo uma por conta a cada 30 dias. Pode ser desligado em Configurar.
- **Ligação com o CRM:** pelo e-mail da pessoa ou da conta; sem isso, pelo domínio, quando ele pertence a uma única conta. Domínios gratuitos não ligam.
- **Clube de leitores:** leu as 4 últimas edições. **Sumido:** recebe há mais de 90 dias e não lê nesse tempo.

## Search Console sem DNS e sem convite (22/12/2026)
A tela do Search Console e o `webResource.update` recusaram o e-mail da conta de serviço. Em SEO, **Liberar acesso** (ou Domínios → Liberar o Search Console) faz a própria conta se verificar: `getToken` com método META, código no campo "Código do Google" do plugin BKT RevOps Forms 1.6 e `webResource.insert`. Exige a Site Verification API ligada no projeto da conta de serviço. A conta vira proprietária do site no Google; o código precisa continuar na página inicial. Desde o plugin 1.7, o campo recebe também o nome de um arquivo (`google….html`), que o plugin responde sem criar arquivo no servidor: a confirmação tenta a página (META) e depois o arquivo (FILE). Se as duas falharem, a tela diz o que o RevOps vê no site e mostra a resposta do Google. Código em `services/siteOwnership.ts`.

## SEO desligado (22/12/2026)
O firewall do site recusa parte da rede do Google, então Search Console e PageSpeed não funcionam. A pedido do Paulo, o SEO virou a funcionalidade `marketing.seo`, desligada por padrão (migração 0258): somem a aba, o cartão do PageSpeed, os alertas e as coletas. Nada foi apagado. Para religar: Configurações → Permissões → Módulos e liberação → Marketing.

## Coleta das redes (22/12/2026)
Além da rotina das 7h, o servidor confere a cada 30 minutos se falta coletar (`startSocialWorker`). O dia vira à meia-noite de Brasília; falha é tentada de novo após 3 horas. O motivo da recusa fica em `last_error` e aparece em Resumo de todas as fontes. O token do Spotify vale uma hora e o LinkedIn exige a Community Management API aprovada.

## Aprovações e sino (23/12/2026)
- **Sino:** passa a mostrar os avisos de Marketing e dos quadros de tarefas, que eram gravados e filtrados. Quem precisa aprovar recebe "Pedido de aprovação"; quem produziu recebe "Ajustes pedidos" e "Aprovado". O link abre a peça. Quando a etapa é decidida, o aviso dela conta como lido. A migração 0259 marca como lidos os avisos antigos já resolvidos.
- **Etapas:** a etapa Operação só existe quando outra pessoa envia no lugar do responsável. O primeiro a aprovar uma revisão com arquivo registra que conferiu o arquivo e os direitos de uso.
- **Tela:** Marketing › Aprovações de peças, com o número do que depende da pessoa (`GET /marketing/studio/pending`). Seis cartões filtram a lista; cada peça mostra com quem está, desde quando e o prazo. Depois de decidir, a próxima abre sozinha.
- **Envio:** "Salvar e enviar para aprovação" faz os dois passos de uma vez.
