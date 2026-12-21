
import {describe,it,expect} from 'vitest';
import {publicInteractions,sumComplete,extractTags} from './CompetitiveContent';
describe('benchmark de publicações',()=>{
 it('não cria interações quando algum indicador está oculto',()=>{expect(publicInteractions({likes:null,comments:4})).toBeNull();expect(publicInteractions({likes:0,comments:0})).toBe(0);});
 it('não soma amostra incompleta como se fosse total',()=>{expect(sumComplete([10,null])).toBeNull();expect(sumComplete([])).toBeNull();expect(sumComplete([0,5])).toBe(5);});
 it('deduplica hashtags e normaliza a caixa',()=>expect(extractTags('#BKT #bkt #Sergipe #Tecnologia')).toEqual(['#bkt','#sergipe','#tecnologia']));
});
