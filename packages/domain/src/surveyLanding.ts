/**
 * Página da pesquisa (ADR-146): a pesquisa abre como uma landing page da BKT. Duas versões:
 *  - formulario: chamada + formulário na mesma página;
 *  - video: chamada com o vídeo de convite (YouTube ou Vimeo) e o botão "Responder pesquisa", que abre o formulário.
 */
export const SURVEY_LAYOUTS = ['formulario', 'video'] as const;
export type SurveyLayout = (typeof SURVEY_LAYOUTS)[number];
export const SURVEY_LAYOUT_LABELS: Record<SurveyLayout, string> = { formulario: 'Página com o formulário', video: 'Página com vídeo de convite e botão' };

export type SurveyLanding = {
  layout: SurveyLayout;
  /** chamada principal (vazio = título da pesquisa) */
  headline: string;
  /** texto de apoio (vazio = introdução da pesquisa) */
  subheadline: string;
  /** endereço do vídeo no YouTube ou no Vimeo (só na versão com vídeo) */
  videoUrl: string;
  buttonLabel: string;
  /** até 3 frases curtas de reforço (ex.: "Leva 2 minutos") */
  highlights: string[];
};

export const DEFAULT_SURVEY_LANDING: SurveyLanding = { layout: 'formulario', headline: '', subheadline: '', videoUrl: '', buttonLabel: 'Responder pesquisa', highlights: ['Leva poucos minutos', 'Suas respostas vão direto para a equipe que cuida da sua conta'] };

export function landingOf(raw: unknown): SurveyLanding {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SurveyLanding>;
  return {
    layout: SURVEY_LAYOUTS.includes(r.layout as SurveyLayout) ? (r.layout as SurveyLayout) : DEFAULT_SURVEY_LANDING.layout,
    headline: typeof r.headline === 'string' ? r.headline : '',
    subheadline: typeof r.subheadline === 'string' ? r.subheadline : '',
    videoUrl: typeof r.videoUrl === 'string' ? r.videoUrl : '',
    buttonLabel: typeof r.buttonLabel === 'string' && r.buttonLabel.trim() ? r.buttonLabel : DEFAULT_SURVEY_LANDING.buttonLabel,
    highlights: Array.isArray(r.highlights) ? r.highlights.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 3) : DEFAULT_SURVEY_LANDING.highlights,
  };
}

/** Endereço de incorporação do vídeo, só para YouTube e Vimeo (o portal só libera esses dois). null = não reconhecido. */
export function videoEmbedOf(url: string): { provider: 'youtube' | 'vimeo'; embedUrl: string } | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^www\.|^m\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/); id = m?.[1] ?? null; }
  }
  if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) return { provider: 'youtube', embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&playsinline=1` };
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = u.pathname.match(/(?:^|\/)(\d{6,12})(?:\/([0-9a-f]{6,20}))?/);
    if (m) return { provider: 'vimeo', embedUrl: `https://player.vimeo.com/video/${m[1]}?dnt=1${m[2] ? `&h=${m[2]}` : u.searchParams.get('h') ? `&h=${u.searchParams.get('h')}` : ''}` };
  }
  return null;
}

/** Erros da configuração da página (vazio = ok). */
export function landingErrors(l: SurveyLanding): string[] {
  const e: string[] = [];
  if (l.layout === 'video' && !videoEmbedOf(l.videoUrl)) e.push('Na versão com vídeo, informe o endereço do vídeo no YouTube ou no Vimeo.');
  if (l.headline.length > 160) e.push('Chamada: até 160 caracteres.');
  if (l.subheadline.length > 600) e.push('Texto de apoio: até 600 caracteres.');
  if (l.buttonLabel.length > 40) e.push('Botão: até 40 caracteres.');
  return e;
}

/** CNPJ/CPF só com dígitos, para casar a empresa informada no link universal com as contas vinculadas. */
export const docDigits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '');
export const companyKey = (v: string | null | undefined) => (v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(ltda|me|epp|eireli|s\/?a|sa)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
