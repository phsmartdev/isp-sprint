// Gerar vitrine autocontida, com fontes locais, sem CDN e sem Tailwind.
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)), web=join(here,'../../apps/web');
const read=p=>readFileSync(join(here,p),'utf8');
const font=(pkg,file,family,weight)=>"@font-face{font-family:"+family+";font-style:normal;font-display:swap;font-weight:"+weight+";src:url(data:font/woff2;base64,"+readFileSync(join(web,'node_modules/@fontsource',pkg,'files',file)).toString('base64')+") format('woff2')}";
const fonts=[...[400,500,600,700].map(w=>font('work-sans','work-sans-latin-'+w+'-normal.woff2',"'Work Sans'",w)),...[700,800].map(w=>font('orbitron','orbitron-latin-'+w+'-normal.woff2','Orbitron',w))].join('\n');
const css=fonts+'\n'+read('skin.css')+'\n'+read('portable.css');
const js=read('interactions.js').replace('export function','function')+'\n'+read('demo.js');
writeFileSync(join(here,'vitrine.html'),read('vitrine.src.html').replace('<!--CSS-->','<style>\n'+css+'\n</style>').replace('<!--JS-->','<script>\n'+js+'\n</script>'));
