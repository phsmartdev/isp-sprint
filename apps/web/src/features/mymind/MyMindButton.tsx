/** Ícone do MyMind no topo: aparece só para a pessoa autorizada; abre a captura com o contexto da tela atual. */
import { useEffect, useState } from 'react';
import { Brain } from 'lucide-react';
import { CaptureDrawer } from './CaptureDrawer';
import { useMyMindAccess } from './api';

export function MyMindButton() {
  const access = useMyMindAccess();
  const [open, setOpen] = useState(false);
  // atalho: Ctrl/⌘ + Shift + M
  useEffect(() => {
    if (!access.data) return;
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); setOpen(true); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [access.data]);
  if (!access.data) return null;
  return (
    <>
      <button onClick={() => setOpen(true)} className="rounded-sm p-2 text-muted hover:bg-surface-2 hover:text-purple" aria-label="MyMind: registrar o que está acontecendo nesta tela" title="MyMind (Ctrl+Shift+M)">
        <Brain className="h-5 w-5" />
      </button>
      <CaptureDrawer open={open} onClose={() => setOpen(false)} />
    </>
  );
}
