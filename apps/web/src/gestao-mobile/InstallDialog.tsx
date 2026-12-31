/**
 * "Instalar RevOps Gestão" / "Acessar no celular" (ADR-148): QR com o endereço canônico (sem sessão nem token) e o
 * passo a passo de cada sistema. Só aparece para quem o servidor diz que pode (Gestão, Direção, Administrador).
 */
import { useEffect, useState } from 'react';
import qrcode from 'qrcode-generator';
import { Button } from '../components/ui/primitives';
import { Modal } from '../components/ui/overlay';
import { canonicalMobileUrl, iosNonSafari, inAppBrowser, platform, standalone, useInstall, type Platform } from './pwa';

function Qr({ text }: { text: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => { const q = qrcode(0, 'M'); q.addData(text); q.make(); setSvg(q.createSvgTag({ cellSize: 6, margin: 2, scalable: true })); }, [text]);
  return <div role="img" aria-label={`QR Code do endereço ${text}`} className="mx-auto aspect-square w-48 max-w-full bg-white p-1 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function IosSteps() {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm text-text">
      {iosNonSafari() && <li><b>Abra no Safari</b>: no iPhone, a instalação é pelo Safari.</li>}
      <li>Toque em <b>Compartilhar</b> (o quadrado com a seta para cima, na barra do Safari; ou no menu da página → Compartilhar).</li>
      <li>Role e escolha <b>Adicionar à Tela de Início</b>.</li>
      <li>Se aparecer <b>Abrir como App da Web</b>, deixe ligado.</li>
      <li>Toque em <b>Adicionar</b>. O ícone do RevOps Gestão fica na tela inicial.</li>
    </ol>
  );
}
export function AndroidSteps() {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm text-text">
      <li>Abra o endereço no <b>Chrome</b> (ou outro navegador que instale apps da web).</li>
      <li>Toque no menu <b>⋮</b> e escolha <b>Instalar aplicativo</b> ou <b>Adicionar à tela inicial</b>.</li>
      <li>Confirme. O ícone do RevOps Gestão fica na tela inicial e abre em janela própria.</li>
    </ol>
  );
}

export function InstallDialog({ onClose }: { onClose: () => void }) {
  const url = canonicalMobileUrl();
  const p: Platform = platform();
  const inst = useInstall();
  const [tab, setTab] = useState<Platform>(p === 'desktop' ? 'desktop' : p);
  const [result, setResult] = useState<string | null>(null);
  const installedHere = inst.installed || standalone();
  return (
    <Modal open onClose={onClose} title="RevOps Gestão no celular" footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-text">A visão de gestão do RevOps: o que pede atenção, resultados, setores, chamados e decisões. Mesmo login e as mesmas permissões; não precisa de loja de aplicativos.</p>
        {inAppBrowser() && <p className="border-l-4 border-warning bg-warning-soft px-3 py-2 text-sm text-warning-text">Você está no navegador de outro aplicativo. Abra o endereço no Safari (iPhone) ou no Chrome (Android) para instalar.</p>}
        <div role="tablist" aria-label="Sistema" className="flex gap-1">
          {([['desktop', 'Levar ao celular'], ['android', 'Android'], ['ios', 'iPhone e iPad']] as [Platform, string][]).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={tab === k ? 'min-h-11 bg-primary px-3 text-sm font-semibold text-on-primary' : 'min-h-11 border border-line px-3 text-sm text-muted hover:text-ink'}>{l}</button>
          ))}
        </div>
        {tab === 'desktop' && (
          <div className="space-y-3 text-center">
            <Qr text={url} />
            <p className="text-sm text-text">Aponte a câmera do celular para o código ou abra <b className="break-all font-mono text-ink">{url}</b>. Entre com o seu login e instale por lá.</p>
            <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(url).then(() => setResult('Endereço copiado.'), () => setResult('Não deu para copiar; selecione o endereço acima.'))}>Copiar endereço</Button>
          </div>
        )}
        {tab === 'android' && (
          <div className="space-y-3">
            {installedHere ? <p className="text-sm text-success-text">O RevOps Gestão já está instalado neste aparelho.</p>
              : inst.canPrompt ? <Button variant="primary" onClick={() => void inst.prompt().then((r) => setResult(r === 'accepted' ? 'Instalado. Procure o ícone RevOps Gestão na tela inicial.' : r === 'dismissed' ? 'Instalação cancelada. Você pode instalar depois por aqui.' : 'O navegador não ofereceu a instalação agora; siga os passos abaixo.'))}>Instalar RevOps Gestão</Button>
              : null}
            <AndroidSteps />
          </div>
        )}
        {tab === 'ios' && <IosSteps />}
        {result && <p role="status" className="text-sm text-ink">{result}</p>}
      </div>
    </Modal>
  );
}
