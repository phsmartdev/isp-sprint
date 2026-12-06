import { describe, expect, it } from 'vitest';
import { glpiTicketHeader, glpiBody, glpiOpen, glpiValidationError, pendingValidations, glpiStatusLabel, glpiTicketErrors, glpiTicketUrl, glpiContentText, glpiWaDetails, htmlToText, parseTimeline, textToHtml, webhookTicketId } from './glpi';

describe('GLPI', () => {
  it('valida o chamado antes de enviar', () => {
    expect(glpiTicketErrors({ entityId: null, title: 'oi', content: 'curto', type: 3, urgency: 9 }).map((e) => e.path)).toEqual(['entityId', 'title', 'content', 'type', 'urgency']);
    expect(glpiTicketErrors({ entityId: 0, title: 'Link dedicado sem sinal', content: 'Cliente informa queda desde ontem', type: 1, urgency: 4 })).toEqual([]);
  });

  it('converte texto e HTML nos dois sentidos, sem deixar marcação', () => {
    expect(textToHtml('a < b\n\nlinha 2\nlinha 3')).toBe('<p>a &lt; b</p><p>linha 2<br>linha 3</p>');
    expect(glpiBody(glpiTicketHeader('Ana <Lima>'), 'Oi')).toBe('<p><strong>Ticket gerado a partir do RevOps por Ana &lt;Lima&gt;:</strong></p><p>Oi</p>');
    expect(htmlToText('<p>Olá&nbsp;<b>equipe</b></p><ul><li>um</li><li>dois</li></ul><script>x</script>')).toBe('Olá equipe\n• um\n• dois\nx');
  });

  it('linha do tempo: lê acompanhamento, tarefa, solução e documento; ignora o resto', () => {
    const t = parseTimeline([
      { type: 'Solution', item: { id: 9, content: '<p>Trocada a ONU</p>', user: { id: 4, name: 'tecnico' }, date_creation: '2026-10-23 10:00:00' } },
      { type: 'Followup', item: { id: 7, content: '<p>Visita agendada</p>', is_private: false, user: { id: 4, name: 'tecnico' }, date: '2026-10-22 09:00:00' } },
      { type: 'Task', item: { id: 3, content: 'Interno', is_private: true, user_tech: { id: 5, name: 'noc' }, date: '2026-10-22 12:00:00' } },
      { type: 'Document', item: { id: 2, filename: 'laudo.pdf', date_creation: '2026-10-22 13:00:00' } },
      { type: 'Log', item: { id: 1 } }, { type: 'Followup', item: {} }, 'x',
    ]);
    expect(t.map((x) => `${x.externalId}|${x.author}|${x.text}|${x.isPrivate}`)).toEqual([
      'Followup:7|tecnico|Visita agendada|false', 'Task:3|noc|Interno|true', 'Document:2|null|laudo.pdf|false', 'Solution:9|tecnico|Trocada a ONU|false',
    ]);
    expect(parseTimeline({})).toEqual([]);
  });

  it('webhook: acha o chamado no próprio chamado ou no item da linha do tempo; ignora mudança e problema', () => {
    expect(webhookTicketId({ event: 'update', item: { id: 12, status: { id: 5 } } })).toBe(12);
    expect(webhookTicketId({ event: 'new', item: { id: 40, itemtype: 'Ticket', items_id: 12 } })).toBe(12);
    expect(webhookTicketId({ event: 'new', item: { id: 41, itemtype: 'Change', items_id: 12 } })).toBeNull();
    expect(webhookTicketId({ event: 'new', item: { id: 3, tickets_id: '12' } })).toBe(12);
    expect(webhookTicketId('x')).toBeNull();
  });

  it('situação e endereço', () => {
    expect(glpiStatusLabel(5)).toBe('Solucionado');
    expect(glpiOpen(4)).toBe(true);
    expect(glpiOpen(6)).toBe(false);
    expect(glpiTicketUrl('https://glpi.bk.com.br/', 12)).toBe('https://glpi.bk.com.br/front/ticket.form.php?id=12');
  });

  it('validação: cada situação vira um registro; pendente = última situação aguardando', () => {
    const tl = parseTimeline([
      { type: 'Validation', item: { id: 7, status: 2, submission_comment: '<p>Aprovar desconto de 10%</p>', requester: { id: 5, name: 'Técnico NOC' }, submission_date: '2026-10-23 09:45:00' } },
    ]);
    expect(tl[0]).toMatchObject({ kind: 'Validation', externalId: 'Validation:7:2', text: 'Aprovar desconto de 10%', author: 'Técnico NOC', validationId: 7, validationStatus: 2 });
    const later = parseTimeline([{ type: 'Validation', item: { id: 7, status: 3, approval_comment: '<p>ok</p>', approver: { id: 9, name: 'isp.sprint' }, approval_date: '2026-10-23 10:00:00' } }]);
    expect(later[0]).toMatchObject({ externalId: 'Validation:7:3', validationStatus: 3, text: 'ok' });
    const ev = (st: number, at: string) => ({ validationId: 7, validationStatus: st, occurredAt: at });
    expect(pendingValidations([ev(2, '2026-10-23T12:45:00Z')])).toHaveLength(1);
    expect(pendingValidations([ev(2, '2026-10-23T12:45:00Z'), ev(3, '2026-10-23T13:00:00Z')])).toHaveLength(0);
    expect(glpiValidationError('recusar', 'não')).toMatch(/motivo/);
    expect(glpiValidationError('aprovar', '')).toBeNull();
  });
});

describe('descrição do chamado em texto (aviso de chamado novo)', () => {
  it('aceita HTML normal ou com as marcas codificadas, troca imagens e corta no limite', () => {
    expect(glpiContentText('<p>Link lento</p><p>Unidade: Centro<br>Circuito: 123</p>')).toBe('Link lento\nUnidade: Centro\nCircuito: 123');
    expect(glpiContentText('&lt;p&gt;Sem sinal desde 8h&lt;/p&gt;&lt;p&gt;Ver foto: &lt;img src="x.png" /&gt;&lt;/p&gt;')).toBe('Sem sinal desde 8h\nVer foto: [imagem]');
    expect(glpiContentText('<p>a &amp; b &lt; c</p>')).toBe('a & b < c');
    expect(glpiContentText(null)).toBe('');
    const cut = glpiContentText(`<p>${'y'.repeat(50)}</p>`, 20);
    expect(cut).toHaveLength(20);
    expect(cut.endsWith('…')).toBe(true);
  });
});

describe('descrição do chamado nos modelos de WhatsApp', () => {
  it('variáveis {{chamado.detalhes}} e {{chamado.aberto_por}} existem e a descrição longa é cortada', async () => {
    const { unknownWaVars, renderWa } = await import('./waEscalation');
    expect(unknownWaVars('glpi_chamado', 'Assunto: {{chamado.titulo}}\n{{chamado.detalhes}}\nAberto por {{chamado.aberto_por}}')).toEqual([]);
    expect(renderWa('*Detalhes*\n{{chamado.detalhes}}', { 'chamado.detalhes': glpiWaDetails('Link lento') })).toBe('*Detalhes*\nLink lento');
    const cut = glpiWaDetails('z'.repeat(1500));
    expect(cut.endsWith('… _(continua no GLPI)_')).toBe(true);
    expect(cut.startsWith('z'.repeat(999))).toBe(true);
    expect(glpiWaDetails(null)).toBe('');
  });
});

import { normalizeGlpiCatalog } from './glpi';
describe('catálogo de serviços do GLPI', () => {
  it('monta categorias em árvore e formulários com seções, perguntas (com opções) e destinos', () => {
    const c = normalizeGlpiCatalog({
      categorias: [{ id: 1, name: 'TI', forms_categories_id: 0 }, { id: 2, name: 'Acessos', forms_categories_id: 1 }],
      formularios: [{ id: 10, name: 'Pedir acesso a sistema', is_active: 1, forms_categories_id: 2, entities_id: 0, is_recursive: 1, description: '<p>Para novos acessos</p>' }, { id: 11, name: 'Apagado', is_deleted: 1 }],
      secoes: [{ id: 100, forms_forms_id: 10, name: 'Dados', rank: 0 }],
      perguntas: [
        { id: 2, forms_sections_id: 100, name: 'Sistema', type: 'Glpi\\Form\\QuestionType\\QuestionTypeDropdown', is_mandatory: 1, vertical_rank: 1, extra_data: '{"options":{"1":"ERP","2":"CRM"}}' },
        { id: 1, forms_sections_id: 100, name: 'Justificativa', type: 'Glpi\\Form\\QuestionType\\QuestionTypeLongText', is_mandatory: 0, vertical_rank: 0 },
      ],
      destinos: [{ id: 5, forms_forms_id: 10, name: 'Chamado', itemtype: 'Glpi\\Form\\Destination\\FormDestinationTicket' }],
    });
    expect(c.categories.map((x) => x.path)).toEqual(['TI', 'TI > Acessos']);
    expect(c.forms).toHaveLength(1);
    expect(c.forms[0]).toMatchObject({ name: 'Pedir acesso a sistema', active: true, categoryId: 2, description: 'Para novos acessos', destinations: [{ itemtype: 'Ticket' }] });
    expect(c.forms[0]!.sections[0]!.questions.map((q) => [q.name, q.typeLabel, q.mandatory, q.options])).toEqual([['Justificativa', 'Texto longo', false, []], ['Sistema', 'Lista', true, ['ERP', 'CRM']]]);
  });
});
