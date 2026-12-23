import { describe, expect, it } from 'vitest';
import { addMaterial, make } from './Composer';
import { readList } from './People';
import { suggested } from './parts';
describe('montagem da newsletter', () => {
  it('a primeira publicação vira destaque, as outras entram na lista, sem repetir', () => {
    const a = { title: 'Luz e câmeras', link: 'https://x.com/1' }, b = { title: 'Energia', link: 'https://x.com/2' }; let l = [make('abertura', { title: 'Oi' }), make('destaque'), make('pergunta')];
    l = addMaterial(l, a); expect(l[1]).toMatchObject({ type: 'destaque', ...a, button: 'Ler agora' }); l = addMaterial(l, b); expect(l.map((x) => x.type)).toEqual(['abertura', 'destaque', 'leitura', 'pergunta']); expect(l[2]!.items).toEqual([b]); expect(addMaterial(l, b)).toBe(l); expect(addMaterial(l, a)).toBe(l);
  });
  it('lê a lista com ou sem cabeçalho', () => {
    expect(readList('Nome;E-mail;Empresa\nAna;ana@x.com;Loja\nSem;;\n')).toEqual([{ email: 'ana@x.com', name: 'Ana', company: 'Loja', role: undefined }]); expect(readList('ana@x.com\nbia@x.com').map((r) => r.email)).toEqual(['ana@x.com', 'bia@x.com']); expect(readList('Nome;Cidade\nAna;Aracaju')).toEqual([]);
  });
  it('sugere a próxima ocorrência do melhor dia e hora', () => { const now = new Date(2026, 11, 22, 10, 0); expect(suggested(null, now)).toEqual(new Date(2026, 11, 29, 9, 0)); expect(suggested({ dow: 2, hour: 15 }, now)).toEqual(new Date(2026, 11, 22, 15, 0)); });
});
