import { describe, expect, it } from 'vitest';
import { brandForKind, brandMailHtml, brandedTextHtml, emailMetrics } from '../src/services/emailBrand';

describe('identidade BKT dos e-mails', () => {
  it('distingue os públicos e usa logo oficial por CID (data URI na prévia)', () => {
    const internal = brandMailHtml({ audience: 'interno', module: 'Dados Planejados', subject: 'Resumo', text: 'Olá!' });
    expect(internal).toContain('REVOPS | DADOS PLANEJADOS');
    expect(internal).toContain('bgcolor="#2D3339"');
    expect(internal).toContain('src="cid:bkt-logo@revops"');
    const external = brandMailHtml({ audience: 'externo', module: 'Sucesso do Cliente', subject: 'Pesquisa', text: 'Olá!', inline: true });
    expect(external).toContain('bgcolor="#2F5986"');
    expect(external).toContain('src="data:image/png;base64,');
    expect(external).not.toMatch(/REVOPS|RevOps/);
    expect(external).not.toContain('border-radius');
  });
  it('escapa texto e URLs, bloqueia esquemas inválidos e preserva pixel autorizado', () => {
    const html = brandMailHtml({ audience: 'interno', module: 'Teste', subject: '<b>Teste</b>', text: '<script>mal</script>\nhttps://exemplo.test/a?x=1&y=2', cta: { label: 'Perigoso', href: 'javascript:alert(1)' }, pixel: 'https://exemplo.test/open/t' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;b&gt;Teste&lt;/b&gt;');
    expect(html).toContain('href="https://exemplo.test/a?x=1&amp;y=2"');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('src="https://exemplo.test/open/t"');
    expect(brandedTextHtml('Olá!\nSegunda linha')).toContain('Olá!<br>Segunda linha');
    expect(emailMetrics([{ label: '<teste>', value: 3 }])).toContain('&lt;teste&gt;');
  });
  it('não aplica identidade automaticamente a envios manuais ou formatos desconhecidos', () => {
    expect(brandForKind('pesquisa')?.audience).toBe('externo');
    expect(brandForKind('dados_planejados')?.audience).toBe('interno');
    expect(brandForKind('proposta')).toBeUndefined();
    expect(brandForKind('manual')).toBeUndefined();
  });
});
