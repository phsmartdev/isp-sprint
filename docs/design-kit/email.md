# Identidade dos e-mails BKT

Para novos e-mails transacionais no RevOps, use `apps/api/src/services/emailBrand.ts`. O envio continua no serviço `email.ts`, sem alterar permissões, SMTP, canal, frequência, registros ou modelo de dados.

- **Interno**: logotipo oficial, cabeçalho grafite (#2D3339), identificação RevOps e módulo, mensagem orientada à ação. Ex.: CRM, Dados Planejados, acesso, Contratos, Pessoas.
- **Externo**: logotipo oficial, cabeçalho azul (#2F5986), área responsável e rodapé institucional. Não incluir informações ou navegação interna no conteúdo destinado ao cliente.
- Selecione o público explicitamente quando um evento puder ser destinado a clientes e colaboradores. Não deduza por domínio de e-mail.
- Orbitron para títulos curtos, Work Sans para corpo; fontes alternativas seguras se o cliente de e-mail não disponibilizar as fontes. Não carregar fontes remotas no envio.
- Layout leve com tabelas de apresentação, largura máxima 600 px, cantos retos, CSS inline, contraste legível, imagem com texto alternativo e versão em texto simples.
- O logotipo oficial é incorporado via CID pelo transporte SMTP, sem URL remota; use `inline: true` para prévias locais (dados fictícios).
- Utilize `brandMailHtml` para layout, `brandedTextHtml`/ `emailLink` para texto dinâmico e `emailMetrics` para indicadores. `bodyHtml` aceita somente HTML produzido por componentes confiáveis ou sanitizado.
- Preserve anexos, links de resposta, links temporários, assinatura e pixels existentes. Não adicione rastreamento novo.
- Modelos de HTML livre, timbrados específicos, documentos/relatórios e mensagens manuais não são substituídos automaticamente. Use o renderizador somente para a moldura padrão.
- Nos modelos editáveis, altere assunto/texto e confira a prévia. Não permita CSS ou HTML arbitrário nos campos de texto.
- Valide e-mail interno e externo, links, escape de dados, leitura sem imagens, versão em texto, Outlook, Gmail, celular, anexos e ausência de identificação interna no externo antes de publicar.

Exemplo:
```ts
await sendEmail(db, {
  tenantId, kind: 'novo_evento', to, subject, text,
  brand: { audience: 'interno', module: 'Comercial', cta: { label: 'Ver oportunidade', href: link } },
});
```
