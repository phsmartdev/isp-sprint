import { describe, expect, it } from 'vitest';
import { decodeGlpiHtml, mentionedGlpiUsers, timelineFacts } from '../src/services/glpiSla';

describe('menções do GLPI', () => {
  it('lê menções com entidades numéricas e duplamente escapadas', () => {
    const num = '&#60;p&#62;Oi &#60;span contenteditable=&#34;false&#34; data-user-mention=&#34;true&#34; data-user-id=&#34;12&#34;&#62;@Ana Souza&#60;/span&#62;&#60;/p&#62;';
    expect(mentionedGlpiUsers(num)).toEqual([{ id: 12, name: 'Ana Souza' }]);
    const dbl = '&amp;lt;span data-user-mention=&amp;quot;true&amp;quot; data-user-id=&amp;quot;7&amp;quot;&amp;gt;@Bruno&amp;lt;/span&amp;gt;';
    expect(mentionedGlpiUsers(dbl)).toEqual([{ id: 7, name: 'Bruno' }]);
    expect(decodeGlpiHtml('&#x3C;b&#x3E;')).toBe('<b>');
  });

  it('acha a pessoa pelo nome em outra ordem ou com nome do meio', () => {
    const people = { byGlpiUser: new Map<number, string>(), names: new Map([['u1', 'Ana Paula Souza'], ['u2', 'Carlos Lima']]), groups: new Map<number, string>(),
      byName: new Map([['ana paula souza', 'u1'], ['carlos lima', 'u2']]) };
    const at = '2026-12-10 10:00:00';
    const f = timelineFacts({ content: '', openedAt: new Date('2026-12-10T12:00:00Z') }, [
      { type: 'Followup', item: { id: 1, user: { id: 50, name: 'noc' }, content: '<span data-user-mention="true" data-user-id="90">@Souza Ana</span> e <span data-user-mention="true" data-user-id="91">@Lima Carlos</span> e <span data-user-mention="true" data-user-id="92">@Zé</span>', date: at } },
    ] as never, new Set(), people, 'America/Maceio');
    expect(f.mentions.map((m) => m.userId).sort()).toEqual(['u1', 'u2']);
    expect(f.unmatched).toEqual([{ id: 92, name: 'Zé' }]);
  });
});
