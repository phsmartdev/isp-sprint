/**
 * Encaixe da TV de sala (23/12/2026): o relatório fica parado, inteiro na tela. Primeiro diminui até o limite em que
 * ainda se lê de longe; o que nem assim cabe vira partes, trocadas de uma vez e cortadas só entre blocos, nunca no meio de um.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export type Block = { top: number; bottom: number };
export type Part = { top: number; height: number };

/** Corta a altura total em partes de até `room`, recuando o corte para o topo do bloco que ele atravessaria. */
export function splitParts(total: number, room: number, blocks: readonly Block[]): Part[] {
  if (room <= 0 || total <= room + 2) return [{ top: 0, height: Math.max(0, total) }];
  const fit = blocks.filter((b) => b.bottom - b.top <= room), parts: Part[] = [];
  let top = 0;
  while (total - top > room + 2 && parts.length < 40) {
    const limit = top + room; let cut = limit;
    for (;;) { const hit = fit.filter((b) => b.top < cut - 1 && b.bottom > cut + 1 && b.top > top + 1); if (!hit.length) break; cut = Math.min(...hit.map((b) => b.top)); }
    // recuar demais deixaria a tela quase vazia: aí só as linhas e textos contam, não o quadro inteiro
    if (cut < top + room * 0.25) { cut = limit; const small = fit.filter((b) => b.bottom - b.top <= room * 0.35); for (;;) { const hit = small.filter((b) => b.top < cut - 1 && b.bottom > cut + 1 && b.top > top + room * 0.25); if (!hit.length) break; cut = Math.min(...hit.map((b) => b.top)); } }
    parts.push({ top, height: cut - top }); top = cut;
  }
  parts.push({ top, height: total - top });
  return parts;
}

const WHOLE = '.card, section, article, table, tr, li, p, h2, h3, h4, dl > div, button, svg, canvas, img', HEAD = 'h2, h3, h4, header, thead';
/** Escala da TV pela largura (Full HD = 1,15; 4K = 2,3) e o mínimo legível a distância. */
export const zoomRange = (width: number) => { const max = Math.min(3, Math.max(1, width / 1670)); return { max, min: max * 0.65 }; };

const same = (a: Part[], b: Part[]) => a.length === b.length && a.every((p, i) => Math.abs(p.top - b[i]!.top) < 1 && Math.abs(p.height - b[i]!.height) < 1);
/** Blocos que não podem ser cortados ao meio, medidos na escala atual. Títulos levam junto o começo do que vem abaixo. */
function blocksOf(b: HTMLElement, box: DOMRect, k: number, zoom: number): Block[] {
  return [...b.querySelectorAll<HTMLElement>(WHOLE)].filter((el) => (el.offsetParent !== null || el instanceof SVGElement) && !el.closest('.sr-only')).map((el) => { const r = el.getBoundingClientRect(); return { top: (r.top - box.top) * k, bottom: (r.bottom - box.top) * k + (el.matches(HEAD) ? 72 * zoom : 0) }; }).filter((r) => r.bottom > r.top);
}

export function useRoomFit(frame: RefObject<HTMLElement>, body: RefObject<HTMLElement>, key: string): Part[] {
  const [parts, setParts] = useState<Part[]>([{ top: 0, height: 0 }]), last = useRef({ key: '', zoom: 0, count: 0, width: 0 });
  const fit = useCallback(() => {
    const f = frame.current, b = body.current; if (!f || !b) return;
    const room = f.clientHeight, width = f.clientWidth, { max, min } = zoomRange(width);
    // navegador antigo devolve medidas sem o zoom: a largura do quadro serve de régua
    const read = () => { const box = b.getBoundingClientRect(), k = box.width ? width / box.width : 1; return { box, k, total: box.height * k }; };
    let best = null as { zoom: number; parts: Part[] } | null;
    // já encaixado nesta tela: mantém o tamanho enquanto continuar dando as mesmas partes (nada de pular a cada ajuste fino)
    const kept = Number(b.style.getPropertyValue('zoom')) || 0;
    if (kept && last.current.key === key && last.current.zoom === kept && last.current.width === width) {
      const { box, k, total } = read(), got = total <= room + 2 ? [{ top: 0, height: total }] : splitParts(total, room, blocksOf(b, box, k, kept));
      if (got.length === last.current.count && (got.length > 1 || total >= room * 0.55)) { setParts((old) => (same(old, got) ? old : got)); return; }
    }
    // relatório curto cresce para ocupar a TV, sem empurrar nada para fora do lado
    for (const boost of [1.4, 1.2]) { b.style.setProperty('zoom', String(max * boost)); const { total } = read(); if (total <= room && [b, ...b.querySelectorAll('[class*="overflow"], .truncate')].every((el) => el.scrollWidth <= el.clientWidth + 1)) { best = { zoom: max * boost, parts: [{ top: 0, height: total }] }; break; } }
    for (let i = 0; i <= 8 && best?.parts.length !== 1; i++) {
      const zoom = max - ((max - min) * i) / 8; b.style.setProperty('zoom', String(zoom));
      const { box, k, total } = read(); let got: Part[];
      if (total <= room + 2) got = [{ top: 0, height: total }];
      else got = splitParts(total, room, blocksOf(b, box, k, zoom));
      if (!best || got.length < best.parts.length) best = { zoom, parts: got };
    }
    b.style.setProperty('zoom', String(best!.zoom)); last.current = { key, zoom: Number(b.style.getPropertyValue('zoom')) || best!.zoom, count: best!.parts.length, width };
    setParts((old) => (same(old, best!.parts) ? old : best!.parts));
  }, [frame, body, key]);
  useLayoutEffect(fit, [fit, key]);
  // o relatório chega depois da tela, e os gráficos se redesenham: encaixa de novo quando o tamanho assenta
  useEffect(() => {
    const f = frame.current, b = body.current; if (!f || !b) return; let t = 0, seen = '';
    const size = () => `${f.clientWidth}x${f.clientHeight}:${b.offsetHeight}`;
    const o = new ResizeObserver(() => { if (size() === seen) return; window.clearTimeout(t); t = window.setTimeout(() => { fit(); seen = size(); }, 80); });
    o.observe(f); o.observe(b); return () => { window.clearTimeout(t); o.disconnect(); };
  }, [frame, body, fit, key]);
  return parts;
}
