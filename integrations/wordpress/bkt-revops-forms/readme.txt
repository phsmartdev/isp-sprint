=== BKT RevOps Forms ===
Requires at least: 5.8
Requires PHP: 7.4
Stable tag: 1.7.0

Envia os formulários de contato do site para o CRM BKT RevOps.

== Como instalar ==
1. No RevOps: Configurações → Integrações → Site (formulário de contato).
   Escolha o responsável, o canal ("Site BKT") e em "Onde o contato entra" a etapa do funil.
   Ligue a integração, salve e copie o "Endereço de recebimento".
2. No WordPress: Plugins → Adicionar novo → Enviar plugin → escolha bkt-revops-forms.zip → Ativar.
3. Configurações → BKT RevOps Forms: cole o endereço e, em "Quais formulários vão para o CRM", marque os
   formulários de contato comercial. Salve e clique em "Enviar contato de teste".
   Formulários do Elementor entram na lista depois do primeiro envio pelo site: envie um teste em cada um,
   volte à tela e marque.
4. Confira no RevOps: a oportunidade "Teste do site — contato pelo site" na etapa escolhida. Pode descartá-la.

== De → Para dos campos ==
Na mesma tela, para cada formulário marcado, a tabela "De → Para dos campos" lista os campos do formulário.
Escolha para onde cada um vai no CRM: Nome, Empresa (nome da conta), CNPJ/CPF, E-mail, Telefone, Cidade,
Mensagem, Interesse, Assunto, Anotações ou Não enviar. "Automático" reconhece pelo rótulo e mostra o resultado.

== Newsletter (versão 1.5) ==
1. No RevOps, Marketing → Canais → Newsletter → Configurar, copie o "Endereço para o site" e cole em "Endereço da newsletter".
2. Faça uma inscrição de teste no rodapé do site: o formulário aparece na lista.
3. Marque a coluna Newsletter dele e salve. A partir daí, ele alimenta só a lista da newsletter e não vira lead.

== Search Console (versão 1.6) ==
No RevOps, em SEO → Liberar acesso, gere o código e cole em "Código do Google". O plugin publica a marcação google-site-verification
no cabeçalho do site. Outros códigos do Google continuam valendo. Não apague depois: o Google confere de tempos em tempos.

== Formulários aceitos ==
Formulários próprios do tema (ex.: Fale conosco do tema BKT), Contact Form 7, Elementor Pro (Formulário), WPForms e Gravity Forms. Não é preciso mudar os formulários:
o plugin reconhece os campos pelo nome ou rótulo (Nome, E-mail, Telefone/WhatsApp, Empresa, CNPJ, Cidade,
Mensagem, Serviço de interesse). Os demais campos, a página do formulário e as UTMs da visita vão junto,
nas anotações do contato.

== Segurança ==
O endereço do RevOps é secreto e fica só no servidor do site (nunca aparece na página).
Campos de senha ou cartão e caixinhas de consentimento nunca são enviados. Envio com a armadilha anti-robô
preenchida (campo "não preencha") é descartado. Se o RevOps estiver fora do ar, o envio é guardado e
o site tenta de novo a cada hora (até 24 vezes). O registro dos últimos envios fica na tela do plugin.

== Confirmação por arquivo (versão 1.7) ==
O "Código do Google" copiado do RevOps agora traz também o nome de um arquivo (google….html). O plugin
responde nesse endereço, sem criar arquivo no servidor. O Google aceita qualquer um dos dois caminhos.
