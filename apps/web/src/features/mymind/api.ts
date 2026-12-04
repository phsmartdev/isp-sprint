/** MyMind (ADR-096): tipos e chamadas. A rota de acesso responde 404 para quem não é dono — aqui isso vira "desligado". */
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

export type Snapshot = { status?: string | null; fields: { key: string; label: string; value: string }[]; filters?: Record<string, string> };
export type Captured = { kind: string; module: string; entityId: string | null; title: string; url: string; snapshot: Snapshot; available: boolean };
export type Suggestion = { id: string; title: string; category: string; status: string; occurredOn: string; sameRecord: boolean };

export type MmItem = {
  id: string; title: string; category: string; extraCategories: string[]; sphere: string; status: string; criticality: string; occurredOn: string; cycle: string;
  summary: string | null; tags: string[]; watching: boolean; dueOn: string | null; resolvedOn: string | null; updatedAt: string;
  updates: number; evidences: number; modules: string[]; carried: boolean; overdue: boolean;
};
export type MmTimeline = {
  cycle: string; today: string; items: MmItem[]; cycles: { cycle: string; n: number }[]; modules: string[];
  kpis: { total: number; problemas: number; ganhos: number; riscos: number; decisoes: number; emAberto: number; resolvidos: number; vindosDeAntes: number; acompanhando: number; atrasados: number };
};
export type MmSource = { id: string; updateId: string | null; kind: string; entityId: string | null; module: string; title: string; url: string; snapshot: Snapshot; capturedAt: string };
export type MmEvent = MmItem & {
  note: string | null; originArea: string | null; impactedAreas: string[]; identifiedOn: string | null; createdAt: string;
  updates: { id: string; kind: string; body: string | null; occurredOn: string; createdAt: string }[];
  sources: MmSource[];
  evidences: { id: string; updateId: string | null; name: string; mime: string | null; link: string | null; hasFile: boolean; size: number | null; createdAt: string }[];
  links: { id: string; kind: string; otherId: string; title: string; status: string; category: string; direction: 'saida' | 'entrada' }[];
};

export function useMyMindAccess() {
  return useQuery({
    queryKey: ['mymind-access'],
    queryFn: () => api<{ enabled: boolean }>('/mymind/access').then((r) => r.enabled).catch(() => false),
    staleTime: Infinity, retry: false,
  });
}

/** Lê um arquivo como base64 (sem o prefixo data:). */
export function fileToBase64(f: File) {
  return new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).replace(/^data:[^;]*;base64,/, ''));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(f);
  });
}

/** Endereço da tela atual (caminho + filtros), sem os parâmetros do próprio MyMind. */
export function currentScreen() {
  const u = new URL(window.location.href);
  [...u.searchParams.keys()].filter((k) => k.startsWith('mm')).forEach((k) => u.searchParams.delete(k));
  const title = document.querySelector('main h1')?.textContent?.trim() || document.title;
  return { url: u.pathname + (u.search || ''), title: title.slice(0, 200) };
}
