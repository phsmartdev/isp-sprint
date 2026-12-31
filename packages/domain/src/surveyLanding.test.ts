import { describe, expect, it } from 'vitest';
import { companyKey, landingErrors, landingOf, videoEmbedOf } from './surveyLanding';

describe('página da pesquisa', () => {
  it('reconhece YouTube e Vimeo e recusa o resto', () => {
    expect(videoEmbedOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.embedUrl).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
    expect(videoEmbedOf('https://youtu.be/dQw4w9WgXcQ?t=3')?.provider).toBe('youtube');
    expect(videoEmbedOf('https://youtube.com/shorts/abcdEFG1234')?.provider).toBe('youtube');
    expect(videoEmbedOf('https://vimeo.com/123456789')?.embedUrl).toBe('https://player.vimeo.com/video/123456789?dnt=1');
    expect(videoEmbedOf('https://vimeo.com/123456789/abcdef1234')?.embedUrl).toBe('https://player.vimeo.com/video/123456789?dnt=1&h=abcdef1234');
    expect(videoEmbedOf('http://youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(videoEmbedOf('https://exemplo.com/video.mp4')).toBeNull();
    expect(videoEmbedOf('javascript:alert(1)')).toBeNull();
  });
  it('versão com vídeo exige vídeo válido; padrões preenchem o que falta', () => {
    expect(landingErrors(landingOf({ layout: 'video', videoUrl: '' }))).toHaveLength(1);
    expect(landingErrors(landingOf({ layout: 'video', videoUrl: 'https://youtu.be/dQw4w9WgXcQ' }))).toEqual([]);
    expect(landingOf({}).buttonLabel).toBe('Responder pesquisa');
    expect(landingOf({ layout: 'outro' }).layout).toBe('formulario');
  });
  it('nome da empresa comparável', () => {
    expect(companyKey('Clínica São José LTDA.')).toBe(companyKey('clinica sao jose'));
  });
});
