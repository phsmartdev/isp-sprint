import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import PizZip from 'pizzip';
import {DESIGN_KIT_FILES} from '../src/services/designKit.generated';
import {designKitZip,designKitInstructions,isDesignKit,DESIGN_KIT_VERSION} from '../src/services/designKit';
describe('distribuição do BKT Design System',()=>{
  it('pacote publicado acompanha os arquivos do kit sem exigir GitHub ou disco em runtime',()=>{
    const zip=new PizZip(designKitZip());
    for(const [name,content] of Object.entries(DESIGN_KIT_FILES)){
      expect(content).toBe(readFileSync(join(__dirname,'../../../docs/design-kit',name),'utf8'));
      expect(zip.file(name)?.asText()).toBe(content);
    }
    expect(DESIGN_KIT_VERSION).toBe('2.0.0');
    expect(designKitInstructions()).toContain('Instruções para agentes de IA');
  });
  it('reconhece apenas os contextos oficiais do kit',()=>{
    expect(isDesignKit({contexts:['sistema:guia_design']})).toBe(true);
    expect(isDesignKit({contexts:['sistema:manual:design']})).toBe(true);
    expect(isDesignKit({contexts:['sistema:manual:crm']})).toBe(false);
    expect(isDesignKit(null)).toBe(false);
  });
});
