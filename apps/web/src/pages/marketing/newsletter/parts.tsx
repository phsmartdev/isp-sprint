import type { NewsAudience, NewsBlock, NewsState, NewsTopic } from '@isp/domain';
import { NEWS_AUDIENCES, NEWS_STATES } from '@isp/domain';
import type { FileInput } from '../studio/files';
import { Tag, type Tone } from '../seo/parts';

export const NEWS_API = '/marketing/studio/news', NEWS_KEY = ['marketing', 'news'];
export type Ready = { address: boolean; smtp: boolean; from: string | null };
export type IssueRow = { id: string; number: number; subject: string; audience: string | null; state: NewsState; send_at: string | null; sent_at: string | null; last_error: string | null; blocks: number; total: number; sent: number; opened: number; clicked: number; answered: number; gone: number; accounts: number };
export type Block = Omit<NewsBlock<string>, 'image'> & { image: string | null; file?: FileInput };
type Side = { sent: number; opened: number; clicked: number };
export type Issue = { id: string; number: number; subject: string; subjectB: string | null; preheader: string; audience: NewsAudience | 'abm' | null; notOpenedOf: string | null; state: NewsState; version: number; sendAt: string | null; testUntil: string | null; winner: 'a' | 'b' | null; sentAt: string | null; lastError: string | null; problems: { key: string | null; message: string }[]; blocks: Block[]; recipients: number; ready: Ready; dailyLimit: number; result: (Side & { waiting: number; failed: number; gone: number; links: { url: string; label: string; topic: NewsTopic; people: number }[]; answers: { option: string; n: number }[]; test: { a: Side; b: Side } | null }) | null };
export const TARGETS: Record<string, string> = { ...NEWS_AUDIENCES, abm: 'Contas do ABM' };
export const target = (a: string | null) => (a ? TARGETS[a] ?? a : 'Todos');
const TONES: Record<NewsState, Tone> = { rascunho: 'gray', aprovacao: 'orange', agendada: 'blue', enviando: 'blue', enviada: 'green', cancelada: 'red' };
export const StateTag = ({ state }: { state: NewsState }) => <Tag tone={TONES[state]}>{NEWS_STATES[state]}</Tag>;
export const when = (v: string | null) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Maceio', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' às') : '—');
export const dayBr = (v: string | null) => (v ? new Date(v).toLocaleDateString('pt-BR', { timeZone: 'America/Maceio' }) : '—');
export const pct = (a: number, b: number) => (b ? ((100 * a) / b).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '—');
export const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
/** Próxima ocorrência do dia e hora em que mais leem; sem histórico, a próxima terça às 9h. */
export function suggested(best: { dow: number; hour: number } | null, now = new Date()) { const { dow, hour } = best ?? { dow: 2, hour: 9 }, d = new Date(now); d.setHours(hour, 0, 0, 0); while ((d.getDay() || 7) !== dow || d <= now) d.setDate(d.getDate() + 1); return d; }
