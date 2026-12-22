import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SERVICE_MONTHLY_CAP_CENTS, type PAYBACK_TERMS } from '@isp/domain';
import { fmtBRL } from '../../lib/format';

export const linkCostsHelp = {
    transitCentsPerMbps: ['Em produtos com banda informada e proteção desmarcada, o valor é multiplicado pela banda em Mbps e pela quantidade de links. O total entra nos custos mensais da cesta.'],
    protectedTransitCentsPerMbps: ['Com Anti-DDoS marcado no produto, esta tarifa substitui a tarifa sem proteção no cálculo do trânsito mensal.'],
    publicIpMonthlyCents: ['Preenche o valor unitário ao adicionar IPv4 público em Custos da negociação. Informe a quantidade de IPs da cesta.'],
    poleMonthlyCents: ['Preenche o valor unitário ao adicionar aluguel de postes em Custos da negociação. Informe a quantidade de pontos da cesta.'],
    monthlyServiceBp: [
      'Nas cestas com banda informada, o percentual incide sobre o maior valor entre o subtotal mensal direto antes da contingência e a base mínima.',
      `A inferência entra no custo mensal da cesta. O teto de ${fmtBRL(SERVICE_MONTHLY_CAP_CENTS)}/mês é compartilhado com as demais cestas mensais.`,
    ],
} satisfies Record<string, readonly [string, ...string[]]>;

export const viabilityHelp = {
  variableExpenseBp: [
    'O motor multiplica a receita de cada período por esse percentual e deduz o resultado na margem de contribuição e no caixa. É a premissa para despesas que variam com o faturamento, como taxas de cobrança.',
    'O percentual também reduz o divisor do markup e pode elevar o preço sugerido. Em branco vale zero, salvo quando a negociação tem um percentual próprio.',
  ],
  lossPrivateBp: [
    'É a glosa padrão para oportunidades classificadas como privadas. Um percentual de glosa informado na negociação tem prioridade.',
    'A glosa é somada à inadimplência. O motor aplica essa soma sobre a receita e deduz a perda da margem operacional e do caixa. A precificação pela margem líquida compensa essa perda.',
  ],
  lossPublicBp: [
    'É a glosa padrão para licitações, contas de natureza pública ou do segmento governamental sem natureza privada explícita. Um percentual de glosa informado na negociação tem prioridade.',
    'A glosa é somada à inadimplência. O motor aplica essa soma sobre a receita e deduz a perda da margem operacional e do caixa. A precificação pela margem líquida compensa essa perda.',
  ],
  badDebtBp: [
    'É uma perda esperada aplicada sobre a receita de cada período, somada à glosa. No cálculo, ela reduz o valor recebido naquele período.',
    'Reduz a margem operacional e o caixa projetado. O preço pela margem líquida considera essa perda e o fluxo com a perda alimenta o VPL e o payback.',
  ],
  contingencyCapexBp: [
    'Acrescenta uma reserva percentual ao investimento-base da cesta. Despesas de entrega e taxas de venda lançadas em reais ficam fora dessa base. A inferência de serviço é calculada separadamente.',
    'O investimento maior aumenta o desembolso inicial e o valor a recuperar. Na cesta mensal, isso afeta a parcela de recuperação e pode elevar o preço sugerido.',
  ],
  linkServiceBands: [
    'A primeira faixa vale para bandas abaixo do seu limite. As demais incluem a banda indicada, e a última faixa tem limite aberto.',
    'Se a última faixa tiver uma base menor, o motor reduz a base gradualmente a partir do limite anterior. A transição termina em 1 Gbps na configuração padrão e se estende por pelo menos 300 Mbps.',
    'Se a cesta tiver vários links, vale a maior base mínima aplicável entre eles. Compare esse valor com o subtotal mensal da cesta antes da contingência.',
  ],
  serviceCostBp: [
    'A base é o investimento elegível dos serviços, antes da contingência. Custos mensais, despesas e taxas em reais e custos da cesta de Venda ficam fora da base.',
    'Na Instalação pontual, o valor inferido é somado uma única vez ao investimento inicial.',
    `No Aluguel e na Recorrência sem banda informada e com margem líquida alvo, o valor inferido entra no custo mensal. O teto de ${fmtBRL(SERVICE_MONTHLY_CAP_CENTS)}/mês é compartilhado proporcionalmente entre as cestas mensais da negociação quando a soma ultrapassa esse valor.`,
  ],
  contingencyOpexBp: [
    'Acrescenta uma reserva percentual aos custos mensais lançados na cesta. A inferência mensal de serviço é somada depois, sobre a sua própria base.',
    'O custo mensal protegido entra na precificação das cestas mensais e reduz a margem e o caixa no preço avaliado.',
  ],
  incomeTaxBp: [
    'Na fórmula do motor, o percentual é aplicado apenas ao resultado operacional positivo. O valor é deduzido para chegar à margem líquida e entra no fluxo quando há alvo de margem líquida.',
    'A precificação considera quanto de margem operacional é necessário para atingir a margem líquida esperada. O percentual sobre lucro do envelope fiscal aplicável da filial tem prioridade sobre este parâmetro.',
  ],
  netMarginMinBp: [
    'É o piso da faixa pública. Quando a faixa está completa, uma margem avaliada igual ou inferior ao piso fica abaixo da faixa. Nas cestas mensais, usa-se a margem do contrato projetado.',
    'Também limita a margem alvo informada e serve para calcular a referência de preço no piso. A faixa pública é usada no privado quando os dois limites privados não estão configurados.',
  ],
  netMarginMaxBp: [
    'É o limite superior da faixa pública. Quando a faixa está completa, uma margem avaliada igual ou superior ao teto fica acima da faixa.',
    'Também limita a margem alvo informada e serve para calcular a referência de preço no teto. O preço sugerido ainda pode produzir margem maior se precisar cobrir o investimento no prazo de payback.',
  ],
  netMarginMinPrivateBp: [
    'É o piso da faixa privada. Com os dois limites privados configurados, uma margem avaliada igual ou inferior ao piso fica abaixo da faixa.',
    'O piso limita a margem alvo informada e serve para calcular a referência de preço no piso. Deixando os dois limites privados em branco, a faixa pública é usada.',
  ],
  netMarginMaxPrivateBp: [
    'É o limite superior da faixa privada. Com os dois limites privados configurados, uma margem avaliada igual ou superior ao teto fica acima da faixa.',
    'O teto limita a margem alvo informada e serve para calcular a referência de preço no teto. Um payback curto pode levar o preço sugerido a produzir uma margem acima desse limite.',
  ],
  netMarginTargetBp: [
    'É a margem líquida usada como alvo de precificação no setor público quando a cesta ou negociação não tem um alvo próprio. Versões sem recomendação privada também usam este valor no privado.',
    'Na cesta mensal, o motor busca esse alvo na projeção do contrato inteiro. Se o preço encontrado demorar mais do que o prazo de recuperação escolhido, o motor aumenta a mensalidade sugerida e a margem resultante pode superar o alvo.',
  ],
  netMarginTargetPrivateBp: [
    'É a margem líquida usada como alvo de precificação no setor privado quando a cesta ou negociação não tem um alvo próprio.',
    'Na cesta mensal, o motor busca esse alvo na projeção do contrato inteiro. Se o preço encontrado demorar mais do que o prazo de recuperação escolhido, o motor aumenta a mensalidade sugerida e a margem resultante pode superar o alvo.',
  ],
  tmaAnnualBp: [
    'A Taxa Mínima de Atratividade representa o retorno exigido sobre o capital. O motor converte a taxa anual em uma taxa mensal equivalente e a usa para descontar o fluxo no VPL e no payback descontado.',
    'A taxa mensal também entra na parcela de recuperação do investimento e na busca do preço que cumpra o prazo escolhido. Na aprovação automática, a TIR é comparada à TMA.',
  ],
  inflationAnnualBp: [
    'O motor converte a inflação anual em taxa mensal equivalente. A partir do 13º mês, a receita projetada cresce a cada mês por essa taxa. A fórmula mantém os custos mensais lançados na base original.',
    'A receita reajustada entra nas margens e no fluxo. Isso pode mudar o preço inicial necessário para atingir a margem líquida do contrato, além dos indicadores de retorno.',
  ],
  horizonMaxMonths: [
    'A projeção mensal vai até o menor prazo entre este limite e a vigência contratada na cesta. Exemplo: 36 meses de vigência com horizonte de 24 projetam 24 meses.',
    'O horizonte limita os meses usados para calcular margem, VPL e retorno. Também limita o prazo de recuperação que pode ser usado na precificação.',
  ],
  paymentTermDays: [
    'Na análise de licitação, acrescenta dias ÷ 30 ao payback da Implantação para exibir o payback de caixa. O efeito é informativo e só aparece quando há payback calculado e prazo de pagamento positivo.',
  ],
  legacyOneTimeX100: [
    'Multiplica o custo da venda pontual, com investimento e despesas em reais, para montar o preço do comparativo histórico. Em branco usa × 2,5.',
    'O comparativo mostra a margem do preço histórico após os percentuais de tributos e despesas variáveis. Esse fator é usado apenas na memória de cálculo.',
  ],
  legacyRecurringX100: [
    'Multiplica o custo mensal consolidado para montar o preço do comparativo histórico. A base soma investimento dividido pelo prazo de recuperação e custo mensal protegido. Em branco usa × 3,2.',
    'O comparativo mostra a margem do preço histórico após os percentuais de tributos e despesas variáveis. Esse fator é usado apenas na memória de cálculo.',
  ],
  blockOutsidePolicy: [
    'Com a trava marcada, a solicitação de aprovação é bloqueada quando a viabilidade econômica salva tem veredito diferente de Viável, desde que o módulo esteja ativo na empresa.',
    'Desmarcar libera apenas a trava do veredito. A solicitação ainda exige cálculo atualizado e documentos fiscais com tributos vigentes quando a viabilidade se aplica.',
  ],
  validFrom: [
    'Cada publicação cria uma versão. O motor seleciona a versão de vigência mais recente que já começou. Se duas versões tiverem a mesma data de início, vale a última publicada.',
    'Um cálculo já salvo conserva a versão registrada. A publicação pode fazer uma análise em aberto aparecer como desatualizada quando comparada à versão vigente.',
  ],
  overheadBp: [
    'Nas versões que trazem esse parâmetro, o motor aplica o percentual sobre a receita como rateio de estrutura e administração. Deduz o valor da margem operacional e, com alvo de margem líquida, também do caixa. Na cesta de Venda pura o rateio é zerado.',
    'Esta tela publica despesas fixas em zero. Uma análise de licitação pode informar um rateio próprio, que tem prioridade sobre o parâmetro da versão.',
  ],
  costName: ['A descrição normalizada, junto com a unidade, identifica o item no catálogo. Ao lançar um item conhecido na oportunidade, o catálogo pode preencher impacto e preço unitário.'],
  costKind: [
    'Indica se o item é oferecido como investimento ou custo mensal no catálogo. Na oportunidade, o cálculo usa a frequência gravada no lançamento de custo da cesta.',
    'Custos mensais entram como operacionais e se repetem na projeção mensal. Investimentos entram uma vez, conforme a classificação do lançamento.',
  ],
  costUnit: ['Junto com a descrição, identifica o item no catálogo. O preço é informado por unidade. Na oportunidade, o custo da linha resulta da quantidade lançada vezes o valor unitário.'],
  costImpact: [
    'É a classificação sugerida ao lançar o item na oportunidade. Itens mensais usam Custo operacional.',
    'No motor, a classificação da linha define se o custo compõe a base do investimento ou entra como despesa de venda em reais. Despesas e taxas de venda ficam fora da base da contingência e da inferência de serviço.',
  ],
  costCurrentPrice: ['É o preço unitário publicado que já está em vigor. Ele serve de referência para novos lançamentos na oportunidade, que guardam o valor usado no cálculo.'],
  costNewPrice: ['Publica um novo custo unitário para o item. Quando entrar em vigor, ele será a referência do catálogo para novos lançamentos.'],
  costPriceDate: ['É o primeiro dia de vigência do novo custo. Se houver duas publicações com a mesma vigência, a mais recente prevalece. Os preços anteriores ficam no histórico.'],
  costActive: ['Controla se o item aparece no catálogo disponível para novos lançamentos na oportunidade. Os custos já lançados continuam registrados.'],
} satisfies Record<string, readonly [string, ...string[]]>;

const paybackBand: Record<(typeof PAYBACK_TERMS)[number], string> = {
  12: 'até 23 meses',
  24: 'de 24 a 35 meses',
  36: 'de 36 meses em diante',
};

export function paybackHelp(term: keyof typeof paybackBand, sector: 'public' | 'private'): readonly [string, ...string[]] {
  return [
    `É o teto de payback do setor ${sector === 'public' ? 'público' : 'privado'} para cestas de Aluguel e Recorrência com vigência ${paybackBand[term]}. O limite efetivo também respeita a vigência e o horizonte da projeção.`,
    'Limita o prazo de recuperação que o vendedor pode escolher. Sem escolha, o motor usa o teto efetivo. Um prazo menor pode elevar a mensalidade sugerida.',
    'O payback descontado calculado é comparado com o teto efetivo na checagem de aprovação automática. Quando a faixa de margem líquida está completa, o veredito principal usa essa faixa.',
  ];
}

export function ViabilityHelp({ label, pages }: { label: string; pages: readonly [string, ...string[]] }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number>();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [page, setPage] = useState(0);
  const [placement, setPlacement] = useState({ left: 0, top: 0, width: 0, maxHeight: 0, above: false });

  function close() {
    window.clearTimeout(closeTimer.current);
    setPinned(false);
    setOpen(false);
    setPage(0);
  }

  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      const rect = trigger.current!.getBoundingClientRect();
      const width = Math.min(340, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const below = window.innerHeight - rect.bottom - 8;
      const above = below < 210 && rect.top > below;
      setPlacement({ left, top: above ? rect.top : rect.bottom, width, maxHeight: above ? rect.top - 8 : below, above });
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !panel.current?.contains(target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
      close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.clearTimeout(closeTimer.current);
    };
  }, [open]);

  return (
    <span
      className="inline-flex shrink-0 align-middle"
      onMouseEnter={() => { window.clearTimeout(closeTimer.current); setOpen(true); }}
      onMouseLeave={() => {
        if (!pinned && !panel.current?.contains(document.activeElement) && trigger.current !== document.activeElement) {
          closeTimer.current = window.setTimeout(close, 160);
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget !== trigger.current && !panel.current?.contains(event.relatedTarget)) close();
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={`Como funciona: ${label}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-line bg-surface-2 text-xs font-bold text-primary hover:border-primary focus-visible:ring-2 focus-visible:ring-primary"
        onFocus={() => { window.clearTimeout(closeTimer.current); setOpen(true); }}
        onClick={(event) => {
          if (pinned) close();
          else {
            setPinned(true);
            setOpen(true);
            if (event.detail === 0) panel.current?.querySelector<HTMLButtonElement>('button:not([aria-disabled="true"])')?.focus();
          }
        }}
      >?</button>
      {open && createPortal(
        <div
          ref={panel}
          id={id}
          role="group"
          aria-label={label}
          className="fixed z-50 space-y-2 overflow-auto rounded-md border border-line bg-surface p-3 text-left text-xs text-text shadow-lg"
          style={{ left: placement.left, top: placement.top, width: placement.width, maxHeight: placement.maxHeight, transform: placement.above ? 'translateY(-100%)' : undefined }}
        >
          <p className="font-bold text-ink">{label}</p>
          <p aria-live="polite">{pages[page]}</p>
          {pages.length > 1 && (
            <div className="flex items-center justify-end gap-2 border-t border-line pt-2">
              <button type="button" aria-label="Página anterior" aria-disabled={page === 0} className="rounded p-1 hover:bg-surface-2 aria-disabled:opacity-40" onClick={() => setPage(Math.max(0, page - 1))}><ChevronLeft className="h-4 w-4" /></button>
              <span aria-live="polite" className="tabular-nums text-muted">{page + 1} / {pages.length}</span>
              <button type="button" aria-label="Próxima página" aria-disabled={page === pages.length - 1} className="rounded p-1 hover:bg-surface-2 aria-disabled:opacity-40" onClick={() => setPage(Math.min(pages.length - 1, page + 1))}><ChevronRight className="h-4 w-4" /></button>
            </div>
          )}
        </div>,
        document.body,
      )}
    </span>
  );
}
