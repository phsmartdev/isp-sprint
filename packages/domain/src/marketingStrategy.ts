/** Default CMO taxonomy. Historical records are deliberately not auto-classified. */
export const MARKETING_PILLARS = {
 autoridade:'Autoridade e infraestrutura', solucoes:'Soluções e inovação', impacto:'Cases e impacto',
 conteudo:'Educação e inteligência de mercado', relacionamento:'Relacionamento e eventos', cultura:'Marca e pessoas',
} as const;
export const MARKETING_OBJECTIVES = {
 autoridade:'Reconhecimento e reputação', demanda:'Geração de demanda', relacionamento:'Relacionamento e ABM',
 conversao:'Intenção comercial', retencao:'Confiança e fidelização',
} as const;
export const MARKETING_FORMATS = {
 artigo:'Artigo', carrossel:'Carrossel', video:'Vídeo / Reels', imagem:'Imagem', story:'Story',
 podcast:'Podcast', newsletter:'Newsletter', case:'Case',
} as const;
export const MARKETING_MATERIALS = {
 identidade:'Identidade visual', apresentacao:'Apresentação institucional', catalogo:'Catálogo de soluções',
 case:'Case / evidência', template:'Template', timbrado:'Papel timbrado', comunicacao:'Comunicação interna', outros:'Outros materiais',
} as const;
export type MarketingClassification = {kind:'editorial';pillar:keyof typeof MARKETING_PILLARS;objective:keyof typeof MARKETING_OBJECTIVES;format:keyof typeof MARKETING_FORMATS}
 | {kind:'material';category:keyof typeof MARKETING_MATERIALS};
export function marketingEditorialDefault(channel:string):Extract<MarketingClassification,{kind:'editorial'}>{
 const format=channel==='wordpress'?'artigo':channel==='youtube'||channel==='tiktok'?'video':channel==='spotify'?'podcast':channel==='newsletter'?'newsletter':channel==='instagram'||channel==='linkedin'?'carrossel':'imagem';
 return {kind:'editorial',pillar:'autoridade',objective:'autoridade',format};
}

/** Operational starting cadence; not a claim of observed performance or automatically published content. */
export const MARKETING_CHANNEL_PLAN = [
 {channel:'linkedin',cadence:'2× por semana',purpose:'Autoridade técnica e relacionamento B2B/B2G',pillar:'autoridade',objective:'relacionamento',format:'carrossel',title:'Como a conectividade sustenta operações críticas',brief:'Explique um desafio real, a arquitetura de solução e o resultado verificável. Inclua chamada para conversa técnica.'},
 {channel:'instagram',cadence:'2× por semana',purpose:'Marca, bastidores e prova social',pillar:'impacto',objective:'autoridade',format:'carrossel',title:'Tecnologia que transforma serviços e negócios',brief:'Mostre um caso autorizado, contexto, solução e evidências. Não use imagens ou nomes de clientes sem autorização.'},
 {channel:'wordpress',cadence:'2× por mês',purpose:'Busca orgânica, conteúdo técnico e cases',pillar:'conteudo',objective:'demanda',format:'artigo',title:'Guia de conectividade para ambientes críticos',brief:'Estruture diagnóstico, critérios técnicos, perguntas de decisão e próximos passos. Revisar fontes e SEO antes de publicar.'},
 {channel:'youtube',cadence:'1× por mês',purpose:'Demonstrações técnicas e cases em vídeo',pillar:'solucoes',objective:'autoridade',format:'video',title:'Por dentro de uma solução de infraestrutura',brief:'Explique o problema e a engenharia sem revelar detalhes sensíveis de clientes ou redes. Encerrar com chamada técnica.'},
 {channel:'facebook',cadence:'1× por semana',purpose:'Distribuição de conteúdo institucional aprovado',pillar:'relacionamento',objective:'autoridade',format:'imagem',title:'Conheça as iniciativas e soluções da BKT',brief:'Adapte um conteúdo institucional aprovado ao público e mantenha o link oficial.'},
 {channel:'tiktok',cadence:'1× por semana, se houver conteúdo adequado',purpose:'Educação em vídeos curtos',pillar:'conteudo',objective:'autoridade',format:'video',title:'Conectividade em um minuto',brief:'Explique um conceito técnico em linguagem acessível, com informações verificadas.'},
 {channel:'spotify',cadence:'1× por mês',purpose:'Conversas com especialistas e liderança de pensamento',pillar:'conteudo',objective:'autoridade',format:'podcast',title:'Conversas sobre infraestrutura e inovação',brief:'Pauta com especialista, contexto, critérios de decisão e fechamento. Confirmar direitos e autorização dos participantes.'},
 {channel:'newsletter',cadence:'1× por mês',purpose:'Nutrição de relacionamento e ABM',pillar:'relacionamento',objective:'relacionamento',format:'newsletter',title:'Radar BKT · edição mensal',brief:'Curadoria de cases e conteúdos técnicos aprovados. Enviar apenas para base autorizada e com opção de descadastro.'},
] as const;
