
import {describe,it,expect} from 'vitest';
import {youtubeReference,youtubeError} from '../src/services/marketingStudioCollectors';
describe('integração automática YouTube',()=>{
 it('resolve link do canal e arroba',()=>{const id='UC'+'a'.repeat(22);expect(youtubeReference('https://www.youtube.com/channel/'+id)).toEqual({channelId:id});expect(youtubeReference('https://www.youtube.com/@somosbkt')).toEqual({handle:'@somosbkt'});expect(youtubeReference('@somosbkt')).toEqual({handle:'@somosbkt'});});
 it('rejeita domínios e vídeos',()=>{expect(youtubeReference('https://evil.example/@somosbkt')).toBeNull();expect(youtubeReference('https://youtube.com/watch?v=abc')).toBeNull();});
 it('diferencia quota, chave inválida e API desabilitada sem expor conteúdo',()=>{expect(youtubeError(403,{error:{errors:[{reason:'quotaExceeded'}]}})).toContain('Limite');expect(youtubeError(400,{error:{details:[{reason:'API_KEY_INVALID'}]}})).toContain('inválida');expect(youtubeError(403,{error:{details:[{reason:'SERVICE_DISABLED'}]}})).toContain('não habilitada');});
});
