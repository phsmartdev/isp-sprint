// O kit de design (docs/design-kit) é entregue a outros sistemas (ex.: Zenith): tem de ser igual ao RevOps.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../tailwind.config.js';
import preset from '../../../docs/design-kit/tailwind-preset.js';

const kit = join(__dirname, '../../../docs/design-kit');

describe('kit de design', () => {
  it('tokens.css do kit é cópia fiel do RevOps', () => {
    expect(readFileSync(join(kit, 'tokens.css'), 'utf8')).toBe(readFileSync(join(__dirname, '../src/styles/tokens.css'), 'utf8'));
  });
  it('preset Tailwind do kit tem o mesmo tema do RevOps', () => {
    expect(JSON.stringify(preset.theme)).toBe(JSON.stringify(config.theme));
  });
  it('JSON e skin CSS são derivados dos mesmos tokens',()=>{
    const css=readFileSync(join(kit,'tokens.css'),'utf8');
    const json=JSON.parse(readFileSync(join(kit,'tokens.json'),'utf8'));
    const [light,dark]=css.split(":root[data-theme='dark']");
    const parse=(v:string)=>Object.fromEntries([...v.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m=>[m[1],m[2]!.trim()]));
    expect(json.theme.light).toEqual(parse(light!));
    expect(json.theme.dark).toEqual({...parse(light!),...parse(dark!)});
    expect(readFileSync(join(kit,'skin.css'),'utf8')).toBe(css.replace(":root[data-theme='dark']","[data-bkt-ui][data-theme='dark']").replace(':root {','[data-bkt-ui] {'));
  });
  it('pares de contraste de texto definidos no kit atendem 4,5:1 nos dois temas',()=>{
    const json=JSON.parse(readFileSync(join(kit,'tokens.json'),'utf8'));
    const luminance=(rgb:string)=>{ const a=rgb.split(' ').map((v)=>Number(v)/255).map(v=>v<=0.04045?v/12.92:((v+.055)/1.055)**2.4);return a[0]!*.2126+a[1]!*.7152+a[2]!*.0722;};
    for(const [mode,theme] of Object.entries(json.theme) as [string,Record<string,string>][]) for(const [a,b] of json.contrastPairs as [string,string][]){
      const x=luminance(theme[a]!),y=luminance(theme[b]!);
      expect((Math.max(x,y)+.05)/(Math.min(x,y)+.05),mode+': '+a+'/'+b).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('vitrine possui fontes e estilos/JS autocontidos, sem CDN',()=>{
    const html=readFileSync(join(kit,'vitrine.html'),'utf8');
    const src=readFileSync(join(kit,'vitrine.src.html'),'utf8');
    expect(html.replace(/<style>[\s\S]*?<\/style>/,'<!--CSS-->').replace(/<script>[\s\S]*?<\/script>/,'<!--JS-->')).toBe(src);
    expect(html).toContain('data:font/woff2;base64,');
    expect(html).toContain(readFileSync(join(kit,'portable.css'),'utf8'));
    expect(html).not.toMatch(/<script\s+[^>]*src=|<link\s+[^>]*href=/i);
  });
});
