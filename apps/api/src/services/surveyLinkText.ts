/** Endereços e textos dos convites de pesquisa (ADR-146). */
import type { Config } from '../config';
import { customerLink } from '../http/externalPortal';

/** endereço completo, para colar no WhatsApp ou no e-mail */
export const absoluteLink = (config: Config, path: string) => (config.externalPublicUrl ? customerLink(config, path) : config.publicUrl + path);
export const linkPath = (slug: string, key?: string) => `/u/${slug}${key ? `/${key}` : ''}`;
/** texto pronto para o WhatsApp */
export const whatsappText = (title: string, url: string, name?: string | null, account?: string | null) =>
  `Olá${name ? `, ${name.split(' ')[0]}` : ''}! Aqui é da BKT.${account ? ` Queremos saber como está a experiência de ${account} com a gente.` : ''}\n\n${title}\n\nResponda por aqui (leva poucos minutos): ${url}`;

