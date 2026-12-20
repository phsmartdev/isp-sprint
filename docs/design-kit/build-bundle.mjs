// Gera o bundle do servidor para distribuir sem disco/repositório em produção.
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const names=["AGENTS.md","CHANGELOG.md","DESIGN_SYSTEM.md","README.md","base.css","demo.js","interactions.js","patterns/SCREEN_PATTERNS.md","portable.css","skin.css","tailwind-preset.js","tokens.css","tokens.json","vitrine.html","vitrine.src.html"];
const entries=Object.fromEntries(names.map(name=>[name,readFileSync(join(here,name),'utf8')]));
writeFileSync(join(here,'../../apps/api/src/services/designKit.generated.ts'),'// Gerado por docs/design-kit/build-bundle.mjs; não editar.\nexport const DESIGN_KIT_FILES = '+JSON.stringify(entries,null,2)+' as const;\n');
