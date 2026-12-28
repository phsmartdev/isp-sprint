/**
 * Central de Playbooks → "ABM sem complicação": apresentação em tela cheia para quem nunca ouviu falar de ABM.
 * Conta a ideia com analogias do dia a dia (rede × arpão, panfleto × convite, revezamento × time) e só no fim
 * traduz o vocabulário do RevOps (Tier, IPC, play...). Tudo fictício, nada grava nem envia.
 * Setas ou espaço avançam; F = tela cheia; Esc fecha. Movimento curto e desligado com "reduzir movimento".
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import {
  ArrowRight, Check, ChevronLeft, ChevronRight, ClipboardList, Flame, Maximize2, Minimize2, PenLine, RotateCcw, Target, Users, Wallet, Wrench, X,
} from 'lucide-react';
import { Stage } from '../Tour';

const MOVE = 'transition-all duration-500 ease-out motion-reduce:transition-none';
const OLD = '#FF8A3D', NEW = '#4FBBFF';

// ------------------------------------------------------------------ peças visuais
const Kicker = ({ children }: { children: ReactNode }) => <p className="text-[15px] font-semibold uppercase tracking-[0.22em] text-[#4FBBFF]">{children}</p>;
const Title = ({ children }: { children: ReactNode }) => <h2 className="mt-3 max-w-[760px] font-display text-[46px] font-bold leading-[1.08] text-white">{children}</h2>;
const Lead = ({ children }: { children: ReactNode }) => <p className="mt-5 max-w-[620px] text-[21px] leading-[1.5] text-white/75">{children}</p>;
const Hint = ({ children }: { children: ReactNode }) => <p className="mt-6 flex items-center gap-2 text-[15px] text-white/50"><span className="h-1.5 w-1.5 rounded-circle bg-[#4FBBFF]" />{children}</p>;
function Pills<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; l: string; c: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="mt-8 inline-flex self-start rounded-circle border border-white/15 bg-white/5 p-1">
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}
          className={clsx('flex items-center gap-2 rounded-circle px-5 py-2.5 text-[15px] font-semibold', MOVE, value === o.v ? 'bg-white text-[#070D15]' : 'text-white/70 hover:text-white')}>
          <span className="h-2.5 w-2.5 rounded-circle" style={{ background: o.c }} />{o.l}
        </button>
      ))}
    </div>
  );
}
const Frame = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={clsx('relative h-full overflow-hidden bg-[#070D15] px-[90px] py-[70px] text-white', className)}>
    <div aria-hidden className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-circle bg-[#4FBBFF]/10 blur-3xl" />
    <div className="relative flex h-full flex-col justify-center">{children}</div>
  </div>
);
const Btn = ({ children, onClick, disabled, ghost }: { children: ReactNode; onClick: () => void; disabled?: boolean; ghost?: boolean }) => (
  <button type="button" onClick={onClick} disabled={disabled}
    className={clsx('inline-flex h-12 items-center gap-2 rounded-circle px-6 text-[16px] font-semibold disabled:opacity-30', MOVE, ghost ? 'border border-white/20 text-white/80 hover:bg-white/10' : 'bg-[#4FBBFF] text-[#04121F] hover:bg-[#7BCDFF]')}>
    {children}
  </button>
);

// ------------------------------------------------------------------ 1. capa
function SCover() {
  return (
    <Frame>
      <div className="flex h-full flex-col justify-between">
        <img src="/brand/bkt-logo-white.png" alt="BKT" className="h-9 w-[150px] object-contain object-left" />
        <div>
          <Kicker>Account-Based Marketing · para quem está começando</Kicker>
          <h1 className="mt-4 font-display text-[78px] font-bold leading-[1.02]">ABM sem<br /><span className="text-[#4FBBFF]">complicação</span></h1>
          <p className="mt-6 max-w-[720px] text-[24px] leading-[1.45] text-white/75">Como a BKT escolhe os clientes que mais importam e trabalha cada um deles como se fosse único.</p>
        </div>
        <div className="max-w-[860px] rounded-[22px] border border-white/15 bg-white/[0.04] px-8 py-6">
          <p className="text-[15px] font-semibold uppercase tracking-[0.18em] text-white/50">Antes de começar, uma pergunta</p>
          <p className="mt-2 text-[28px] font-semibold leading-snug">Se você precisasse conquistar <span className="text-[#4FBBFF]">um</span> cliente muito importante, você mandaria um panfleto para ele?</p>
        </div>
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 2. rede × arpão
type Fish = { x: number; y: number; r: number; big: boolean };
function useFish(): Fish[] {
  return useMemo(() => {
    let seed = 7; const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    const small = Array.from({ length: 46 }, () => ({ x: 40 + rnd() * 640, y: 40 + rnd() * 520, r: 6 + rnd() * 4, big: false }));
    return [...small, { x: 150, y: 120, r: 22, big: true }, { x: 560, y: 260, r: 26, big: true }, { x: 300, y: 470, r: 24, big: true }];
  }, []);
}
function SNet() {
  const fish = useFish();
  const [mode, setMode] = useState<'rede' | 'arpao'>('rede');
  const caught = (f: Fish) => mode === 'rede' && f.x > 230 && f.x < 640 && f.y > 160 && f.y < 520;
  const nCaught = fish.filter(caught).length, nBig = fish.filter((f) => caught(f) && f.big).length;
  return (
    <Frame>
      <div className="grid h-full grid-cols-[1fr_720px] gap-12">
        <div className="flex flex-col justify-center">
          <Kicker>A ideia em uma imagem</Kicker>
          <Title>Pescar com rede ou com arpão?</Title>
          <Pills label="Forma de pescar" value={mode} onChange={setMode} options={[{ v: 'rede', l: 'Rede', c: OLD }, { v: 'arpao', l: 'Arpão', c: NEW }]} />
          <div className="mt-8 min-h-[210px]" aria-live="polite">
            {mode === 'rede' ? <>
              <p className="text-[26px] font-semibold" style={{ color: OLD }}>Marketing tradicional</p>
              <p className="mt-3 text-[21px] leading-[1.5] text-white/75">Joga a rede para muita gente e vê o que vem. Pegou <b className="text-white">{nCaught} peixes</b>, quase todos pequenos{nBig ? `, e ${nBig} dos grandes só por sorte` : ', e nenhum dos grandes'}. Dá volume, mas você não escolhe quem.</p>
            </> : <>
              <p className="text-[26px] font-semibold" style={{ color: NEW }}>ABM</p>
              <p className="mt-3 text-[21px] leading-[1.5] text-white/75">Primeiro você <b className="text-white">escolhe os 3 peixes grandes</b>. Depois estuda cada um: onde nada, o que come, a melhor hora. Menos alvos, muito mais chance com os que importam.</p>
            </>}
          </div>
          <Hint>Troque entre rede e arpão para comparar.</Hint>
        </div>
        <svg viewBox="0 0 720 600" className="self-center rounded-[28px] bg-[#0B1622]" role="img" aria-label={mode === 'rede' ? 'Rede passando por um lago e pegando peixes pequenos ao acaso' : 'Três peixes grandes marcados com alvo'}>
          <defs><pattern id="net" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M0 0L22 22M22 0L0 22" stroke={OLD} strokeOpacity=".55" strokeWidth="1.2" /></pattern></defs>
          <rect x="230" y="160" width="410" height="360" rx="26" fill="url(#net)" stroke={OLD} strokeWidth="2.5" className={MOVE} style={{ opacity: mode === 'rede' ? 1 : 0 }} />
          {fish.map((f, i) => {
            const hit = caught(f), target = mode === 'arpao' && f.big;
            return (
              <g key={i} className={MOVE} style={{ opacity: mode === 'arpao' && !f.big ? 0.25 : 1 }}>
                <ellipse cx={f.x} cy={f.y} rx={f.r * 1.5} ry={f.r} fill={hit ? OLD : target ? NEW : '#5B6B7C'} className={MOVE} />
                <path d={`M${f.x - f.r * 1.5} ${f.y} l${-f.r * 0.9} ${-f.r * 0.7} v${f.r * 1.4}z`} fill={hit ? OLD : target ? NEW : '#5B6B7C'} className={MOVE} />
                {target && <><circle cx={f.x} cy={f.y} r={f.r * 2.6} fill="none" stroke={NEW} strokeWidth="2.5" strokeDasharray="6 6" /><circle cx={f.x} cy={f.y} r={f.r * 3.6} fill="none" stroke={NEW} strokeOpacity=".35" strokeWidth="2" /></>}
              </g>
            );
          })}
        </svg>
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 3. panfleto × convite
function SInvite() {
  const [open, setOpen] = useState<string[]>([]);
  const flip = (k: string) => setOpen((o) => (o.includes(k) ? o : [...o, k]));
  const card = (k: string, color: string, front: ReactNode, back: ReactNode) => (
    <button type="button" onClick={() => flip(k)} aria-expanded={open.includes(k)} className={clsx('flex h-[430px] flex-col justify-between rounded-[26px] border-2 p-9 text-left', MOVE, open.includes(k) ? 'bg-white/[0.06]' : 'bg-white/[0.02] hover:bg-white/[0.05]')} style={{ borderColor: color }}>
      {open.includes(k) ? back : front}
    </button>
  );
  return (
    <Frame>
      <Kicker>Outra forma de ver</Kicker>
      <Title>Você vai dar uma festa importante</Title>
      <Lead>Como você chama as pessoas? Toque em cada convite para ver o que acontece.</Lead>
      <div className="mt-10 grid grid-cols-2 gap-10">
        {card('p', OLD,
          <><p className="text-[18px] font-semibold uppercase tracking-[0.16em]" style={{ color: OLD }}>Panfleto no bairro</p><p className="text-[34px] font-semibold leading-tight">1.000 panfletos iguais, deixados em todas as portas.</p><p className="text-[16px] text-white/50">Toque para ver o resultado</p></>,
          <><p className="text-[18px] font-semibold uppercase tracking-[0.16em]" style={{ color: OLD }}>Resultado</p><p className="num font-display text-[84px] font-bold" style={{ color: OLD }}>10</p><p className="text-[22px] leading-snug text-white/80">pessoas aparecem. Você não sabe quem são, nem por que vieram. Quem você mais queria provavelmente nem leu.</p></>)}
        {card('c', NEW,
          <><p className="text-[18px] font-semibold uppercase tracking-[0.16em]" style={{ color: NEW }}>Convite escrito à mão</p><p className="text-[34px] font-semibold leading-tight">5 convites, cada um com o nome da pessoa e um motivo para ela ir.</p><p className="text-[16px] text-white/50">Toque para ver o resultado</p></>,
          <><p className="text-[18px] font-semibold uppercase tracking-[0.16em]" style={{ color: NEW }}>Resultado</p><p className="num font-display text-[84px] font-bold" style={{ color: NEW }}>4 de 5</p><p className="text-[22px] leading-snug text-white/80">aparecem, e você sabe exatamente quem veio e por quê. <b className="text-white">Isso é ABM:</b> o cliente importante recebe um convite feito para ele.</p></>)}
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 4. escolher
const COMPANIES = [
  { n: 'Hospital Vida', d: 'Grande, 3 unidades, já é cliente de internet', size: 3, grow: 3, door: 3 },
  { n: 'Padaria do Bairro', d: 'Pequena, uma loja, nunca falou com a gente', size: 1, grow: 1, door: 1 },
  { n: 'Prefeitura de Rio Claro', d: 'Grande, quer câmeras na cidade, conhecemos o secretário', size: 3, grow: 3, door: 2 },
  { n: 'Loja de Roupas Bela', d: 'Pequena, contrato estável, sem plano de crescer', size: 1, grow: 1, door: 3 },
  { n: 'Indústria Forte', d: 'Grande, vai abrir 2 fábricas, ainda não nos conhece', size: 3, grow: 3, door: 1 },
  { n: 'Escritório Contábil', d: 'Médio, satisfeito com o que tem hoje', size: 2, grow: 1, door: 2 },
] as const;
function SChoose() {
  const [sel, setSel] = useState<string[]>([]), [done, setDone] = useState(false);
  const toggle = (n: string) => { setDone(false); setSel((s) => (s.includes(n) ? s.filter((x) => x !== n) : s.length < 3 ? [...s, n] : s)); };
  const score = (c: (typeof COMPANIES)[number]) => c.size + c.grow + c.door;
  const best: string[] = [...COMPANIES].sort((a, b) => score(b) - score(a)).slice(0, 3).map((c) => c.n);
  const hits = sel.filter((n) => (best as string[]).includes(n)).length;
  return (
    <Frame>
      <div className="grid h-full grid-cols-[520px_1fr] gap-12">
        <div className="flex flex-col justify-center">
          <Kicker>Passo 1 · Escolher</Kicker>
          <Title>Quem merece um convite à mão?</Title>
          <Lead>O time só tem fôlego para 3. Escolha os clientes em que vale a pena investir tempo.</Lead>
          <div className="mt-8 flex gap-3"><Btn onClick={() => setDone(true)} disabled={sel.length < 3}>Ver como eu fui <ArrowRight size={18} /></Btn>{sel.length > 0 && <Btn ghost onClick={() => { setSel([]); setDone(false); }}><RotateCcw size={16} />Recomeçar</Btn>}</div>
          <div className="mt-6 min-h-[140px] text-[19px] leading-[1.5] text-white/80" aria-live="polite">
            {done ? <><p className="text-[26px] font-semibold text-white">Você acertou {hits} de 3.</p><p className="mt-2">Vale mais quem é <b className="text-[#4FBBFF]">grande</b>, tem <b className="text-[#4FBBFF]">espaço para crescer</b> e tem uma <b className="text-[#4FBBFF]">porta de entrada</b>. No RevOps, isso vira uma nota de 20 a 100 pontos.</p></> : <p className="text-white/50">{3 - sel.length > 0 ? `Faltam ${3 - sel.length}.` : 'Pronto, confira.'}</p>}
          </div>
        </div>
        <div className="grid grid-cols-2 content-center gap-4">
          {COMPANIES.map((c) => {
            const on = sel.includes(c.n), good = done && (best as string[]).includes(c.n);
            return (
              <button key={c.n} type="button" aria-pressed={on} onClick={() => toggle(c.n)}
                className={clsx('rounded-[20px] border-2 p-5 text-left', MOVE, on ? 'border-[#4FBBFF] bg-[#4FBBFF]/10' : 'border-white/10 bg-white/[0.03] hover:border-white/30', done && !(best as string[]).includes(c.n) && 'opacity-50')}>
                <div className="flex items-center justify-between"><p className="text-[21px] font-semibold">{c.n}</p>{on && <Check className="text-[#4FBBFF]" size={22} />}</div>
                <p className="mt-1 text-[16px] leading-snug text-white/65">{c.d}</p>
                {done && <div className="mt-3 flex gap-4 text-[13px] text-white/70">{(['size', 'grow', 'door'] as const).map((k) => <span key={k}>{k === 'size' ? 'Tamanho' : k === 'grow' ? 'Crescer' : 'Porta'} {'●'.repeat(c[k])}<span className="text-white/20">{'●'.repeat(3 - c[k])}</span></span>)}{good && <span className="ml-auto whitespace-nowrap font-semibold text-[#4FBBFF]">vale a pena</span>}</div>}
              </button>
            );
          })}
        </div>
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 5. pessoas
const PEOPLE = [
  { k: 'usa', icon: Wrench, who: 'Quem usa', role: 'Coordenador de TI', fear: '“Se a internet cair, o centro cirúrgico para e a culpa é minha.”', say: 'Mostrar como a rede não cai: redundância, monitoramento 24 h, um caso de outro hospital.', way: 'Visita técnica, conversa entre técnicos.' },
  { k: 'paga', icon: Wallet, who: 'Quem paga', role: 'Diretor financeiro', fear: '“Quanto isso custa e quanto eu economizo?”', say: 'Comparar o custo de uma hora parada com o valor do contrato.', way: 'Uma página com números, reunião curta.' },
  { k: 'compra', icon: ClipboardList, who: 'Quem compra', role: 'Setor de compras', fear: '“Preciso de 3 cotações e tudo documentado.”', say: 'Proposta clara, documentação em dia, prazos cumpridos.', way: 'E-mail formal, canal oficial.' },
  { k: 'assina', icon: PenLine, who: 'Quem assina', role: 'Diretor-geral', fear: '“Isso ajuda o hospital a crescer sem risco?”', say: 'A visão de futuro: novas unidades conectadas, mais segurança para o paciente.', way: 'Encontro institucional, evento.' },
] as const;
function SPeople() {
  const [k, setK] = useState<string | null>(null);
  const p = PEOPLE.find((x) => x.k === k);
  return (
    <Frame>
      <div className="grid h-full grid-cols-[1fr_600px] gap-12">
        <div className="flex flex-col justify-center">
          <Kicker>Passo 2 · Conhecer quem decide</Kicker>
          <Title>Empresas não compram. Pessoas compram.</Title>
          <Lead>Dentro do Hospital Vida, quatro pessoas influenciam a decisão. Cada uma tem uma preocupação diferente. Toque em cada uma.</Lead>
          <div className="mt-8 min-h-[260px] rounded-[22px] border border-white/10 bg-white/[0.04] p-7" aria-live="polite">
            {p ? <>
              <p className="text-[15px] font-semibold uppercase tracking-[0.16em] text-[#4FBBFF]">{p.who} · {p.role}</p>
              <p className="mt-3 text-[25px] font-semibold leading-snug">{p.fear}</p>
              <p className="mt-4 text-[18px] text-white/80"><b className="text-white">O que dizer:</b> {p.say}</p>
              <p className="mt-2 text-[18px] text-white/80"><b className="text-white">Como chegar:</b> {p.way}</p>
            </> : <p className="text-[20px] text-white/50">A mesma mensagem para as quatro não convence nenhuma. No ABM, cada pessoa recebe o argumento que responde à preocupação dela.</p>}
          </div>
        </div>
        <div className="relative self-center">
          <div className="rounded-t-[30px] border-2 border-b-0 border-white/15 bg-[#0B1622] px-8 pb-6 pt-8">
            <p className="text-center font-display text-[22px] font-bold tracking-wide text-white/80">HOSPITAL VIDA</p>
            <div className="mt-6 grid grid-cols-2 gap-4">
              {PEOPLE.map((x) => {
                const I = x.icon, on = k === x.k;
                return (
                  <button key={x.k} type="button" aria-pressed={on} onClick={() => setK(x.k)} className={clsx('flex h-[150px] flex-col items-center justify-center gap-3 rounded-[18px] border-2', MOVE, on ? 'border-[#4FBBFF] bg-[#4FBBFF]/15' : 'border-white/10 bg-white/[0.03] hover:border-white/30')}>
                    <span className={clsx('flex h-14 w-14 items-center justify-center rounded-circle', on ? 'bg-[#4FBBFF] text-[#04121F]' : 'bg-white/10 text-white')}><I size={26} /></span>
                    <span className="text-[18px] font-semibold">{x.who}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="h-3 rounded-b-md bg-white/15" />
        </div>
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 6. revezamento × time
const TEAMS = ['Marketing', 'Vendas', 'Engenharia', 'Atendimento'];
function STeam() {
  const [mode, setMode] = useState<'revezamento' | 'time'>('revezamento');
  const relay = mode === 'revezamento';
  // posições no palco: em linha (revezamento) ou em volta da conta (time)
  const pos = (i: number) => (relay ? { left: 40 + i * 175, top: 250 } : { left: [80, 450, 450, 80][i]!, top: [70, 70, 400, 400][i]! });
  return (
    <Frame>
      <div className="grid h-full grid-cols-[1fr_760px] gap-10">
        <div className="flex flex-col justify-center">
          <Kicker>Passo 3 · Jogar em time</Kicker>
          <Title>Corrida de revezamento ou time de futebol?</Title>
          <Pills label="Como as áreas trabalham" value={mode} onChange={setMode} options={[{ v: 'revezamento', l: 'Revezamento', c: OLD }, { v: 'time', l: 'Time', c: NEW }]} />
          <p className="mt-8 min-h-[190px] text-[21px] leading-[1.5] text-white/75" aria-live="polite">
            {relay ? <>Cada área corre sozinha e passa o bastão para a próxima. Marketing entrega para Vendas, que entrega para a Engenharia... <b style={{ color: OLD }}>Em cada passagem o bastão pode cair</b>, e o cliente esfria esperando.</>
              : <>Todas as áreas jogam juntas, ao mesmo tempo, <b style={{ color: NEW }}>em volta do mesmo cliente</b>. Cada uma tem a sua posição, mas o objetivo é um só: fazer a conta avançar.</>}
          </p>
        </div>
        <div className="relative h-[560px] self-center rounded-[28px] bg-[#0B1622]">
          <div className={clsx('absolute flex h-[150px] w-[150px] items-center justify-center rounded-circle border-4 text-center text-[18px] font-bold', MOVE)} style={{ left: 305, top: relay ? 30 : 205, borderColor: relay ? 'rgba(255,255,255,.15)' : NEW, opacity: relay ? 0.35 : 1 }}>Cliente<br />Hospital Vida</div>
          {relay && [0, 1, 2].map((i) => <div key={i} className="absolute h-0.5 w-[45px]" style={{ left: 170 + i * 175, top: 312, background: i === 1 ? 'transparent' : OLD, borderTop: i === 1 ? `2px dashed ${OLD}` : undefined }} />)}
          {relay && <p className="absolute text-[14px] font-semibold" style={{ left: 300, top: 400, color: OLD }}>↑ o bastão caiu aqui</p>}
          {TEAMS.map((t, i) => (
            <div key={t} className={clsx('absolute flex h-[125px] w-[130px] flex-col items-center justify-center rounded-[18px] border-2 text-center text-[16px] font-semibold', MOVE)} style={{ ...pos(i), borderColor: relay ? OLD : NEW, background: relay ? 'rgba(255,138,61,.08)' : 'rgba(79,187,255,.1)' }}>
              <Users size={26} className="mb-2" />{t}
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 7. plano de jogo
const PLAN = [
  { s: 'Estudar', a: 'Ler sobre o hospital: unidades, planos de expansão, notícias.', t: '“Quem são vocês?”' },
  { s: 'Mostrar que entende', a: 'Enviar um caso de outro hospital que nunca ficou sem internet.', t: '“Esses entendem de hospital.”' },
  { s: 'Conversar', a: 'Café com o coordenador de TI para ouvir os problemas dele.', t: '“Vale a pena ouvir.”' },
  { s: 'Demonstrar', a: 'Visita técnica e teste na unidade mais crítica.', t: '“Funciona aqui.”' },
  { s: 'Propor', a: 'Proposta feita para o hospital, apresentada ao financeiro e ao diretor.', t: '“Pode mandar a proposta.”' },
];
function SPlan() {
  const [i, setI] = useState(0);
  const heat = (i + 1) / PLAN.length;
  return (
    <Frame>
      <Kicker>Passo 4 · Seguir um plano de jogo</Kicker>
      <Title>Não é uma ação solta. É uma sequência.</Title>
      <Lead>No RevOps, esse plano se chama <b className="text-white">play</b>. Avance e veja o cliente esquentar.</Lead>
      <div className="mt-10 grid grid-cols-[1fr_200px] gap-10">
        <div>
          <ol className="grid grid-cols-5 gap-3">
            {PLAN.map((p, k) => (
              <li key={p.s} className={clsx('rounded-[18px] border-2 p-4', MOVE, k <= i ? 'border-[#4FBBFF] bg-[#4FBBFF]/10' : 'border-white/10 opacity-40')}>
                <p className="num font-display text-[28px] font-bold text-[#4FBBFF]">{k + 1}</p>
                <p className="mt-1 text-[19px] font-semibold">{p.s}</p>
                <p className="mt-2 text-[15px] leading-snug text-white/70">{p.a}</p>
              </li>
            ))}
          </ol>
          <div className="mt-8 flex items-center gap-6">
            <Btn onClick={() => setI(Math.min(PLAN.length - 1, i + 1))} disabled={i >= PLAN.length - 1}>Próximo passo <ArrowRight size={18} /></Btn>
            <Btn ghost onClick={() => setI(0)}><RotateCcw size={16} />Recomeçar</Btn>
            <div className="ml-4 rounded-[20px] bg-white px-6 py-4 text-[22px] font-semibold text-[#070D15]" aria-live="polite">O cliente pensa: {PLAN[i]!.t}</div>
          </div>
        </div>
        <div className="flex flex-col items-center" aria-label={`Temperatura do cliente: ${Math.round(heat * 100)}%`}>
          <Flame size={34} style={{ color: heat > 0.7 ? OLD : NEW }} />
          <div className="relative mt-3 h-[300px] w-14 overflow-hidden rounded-circle border-2 border-white/20 bg-white/5">
            <div className={clsx('absolute bottom-0 w-full', MOVE)} style={{ height: `${heat * 100}%`, background: `linear-gradient(to top, ${NEW}, ${heat > 0.6 ? OLD : NEW})` }} />
          </div>
          <p className="mt-3 text-[16px] font-semibold text-white/70">{heat < 0.4 ? 'Frio' : heat < 0.8 ? 'Morno' : 'Quente'}</p>
        </div>
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 8. foi sucesso?
const CASES = [
  { q: 'Mandamos 20 e-mails para o hospital.', a: false, why: 'Isso é tarefa feita, não resultado. O cliente pode nem ter aberto.' },
  { q: 'O coordenador de TI pediu uma reunião.', a: true, why: 'O cliente deu um passo. É isso que se mede.' },
  { q: 'Fizemos um evento lindo, mas nenhum cliente escolhido foi.', a: false, why: 'Bonito não é sucesso. Ninguém das contas escolhidas avançou.' },
  { q: 'A prefeitura abriu uma demanda de câmeras.', a: true, why: 'Evolução comprovada: virou oportunidade real.' },
];
function SSuccess() {
  const [ans, setAns] = useState<Record<number, boolean>>({});
  const right = Object.entries(ans).filter(([k, v]) => CASES[Number(k)]!.a === v).length;
  return (
    <Frame>
      <Kicker>Passo 5 · Medir se o cliente andou</Kicker>
      <Title>Foi sucesso ou não?</Title>
      <Lead>Sucesso no ABM não é “fizemos muita coisa”. É <b className="text-white">o cliente ter avançado</b>. Responda cada caso.</Lead>
      <div className="mt-9 grid grid-cols-2 gap-5">
        {CASES.map((c, k) => {
          const a = ans[k], answered = a !== undefined, ok = answered && a === c.a;
          return (
            <div key={k} className={clsx('rounded-[22px] border-2 p-6', MOVE, !answered ? 'border-white/10 bg-white/[0.03]' : ok ? 'border-[#4FBBFF] bg-[#4FBBFF]/10' : 'border-[#FF8A3D] bg-[#FF8A3D]/10')}>
              <p className="text-[22px] font-semibold leading-snug">{c.q}</p>
              {answered ? <p className="mt-3 text-[17px] text-white/80" aria-live="polite"><b className="text-white">{ok ? 'Isso mesmo.' : 'Quase.'} {c.a ? 'Foi sucesso.' : 'Não foi sucesso.'}</b> {c.why}</p>
                : <div className="mt-4 flex gap-3"><Btn onClick={() => setAns({ ...ans, [k]: true })}>Foi sucesso</Btn><Btn ghost onClick={() => setAns({ ...ans, [k]: false })}>Não foi</Btn></div>}
            </div>
          );
        })}
      </div>
      {Object.keys(ans).length === CASES.length && <p className="mt-6 text-[20px] font-semibold text-[#4FBBFF]">Você acertou {right} de {CASES.length}.</p>}
    </Frame>
  );
}

// ------------------------------------------------------------------ 9. resumo
const STEPS = [['Escolher', 'poucos clientes que valem a pena'], ['Conhecer', 'as pessoas que decidem'], ['Jogar em time', 'todas as áreas no mesmo cliente'], ['Seguir um plano', 'uma sequência de ações'], ['Medir', 'se o cliente avançou']] as const;
function SRecap() {
  return (
    <Frame>
      <div className="flex h-full flex-col justify-center">
        <Kicker>Resumindo</Kicker>
        <Title>ABM em 5 passos</Title>
        <div className="mt-12 grid grid-cols-5 gap-4">
          {STEPS.map(([a, b], k) => (
            <div key={a} className="relative rounded-[22px] border border-white/15 bg-white/[0.04] p-6">
              <p className="num font-display text-[44px] font-bold text-[#4FBBFF]">{k + 1}</p>
              <p className="mt-2 text-[24px] font-semibold">{a}</p>
              <p className="mt-1 text-[17px] text-white/65">{b}</p>
              {k < 4 && <ChevronRight className="absolute -right-4 top-1/2 -translate-y-1/2 text-white/30" size={28} />}
            </div>
          ))}
        </div>
        <div className="mt-12 flex items-center gap-5 rounded-[24px] bg-[#4FBBFF] px-9 py-7 text-[#04121F]">
          <Target size={44} />
          <p className="text-[28px] font-semibold leading-snug">ABM é tratar cada cliente importante como se ele fosse o único, com a empresa inteira jogando junto.</p>
        </div>
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 10. dicionário
const TERMS = [
  ['Conta-alvo', 'Um cliente que escolhemos trabalhar de forma especial neste trimestre.'],
  ['Tier 1, 2 e 3', 'O nível de atenção. Tier 1: tudo sob medida, um a um. Tier 2: pequenos grupos parecidos. Tier 3: em escala.'],
  ['Score IPC', 'A nota do cliente, de 20 a 100. Diz quanto vale a pena investir nele (tamanho, potencial, porta de entrada...).'],
  ['Classe estratégica', 'Para que serve o cliente: dar Reputação, ter Potencial, Expandir o que já tem ou ser uma Aposta.'],
  ['Stakeholder', 'Cada pessoa que influencia a decisão: quem usa, quem paga, quem compra, quem assina.'],
  ['Cluster', 'Um grupo de clientes com o mesmo problema. Ex.: prefeituras que querem câmeras.'],
  ['Play', 'O plano de jogo: a sequência de ações para fazer o cliente avançar.'],
  ['Ativação', 'Cada ação dentro da play: um e-mail, uma visita, um evento.'],
] as const;
function SGlossary() {
  const [open, setOpen] = useState<number[]>([]);
  return (
    <Frame>
      <Kicker>Agora sim, o vocabulário</Kicker>
      <Title>As palavras que você vai ouvir no RevOps</Title>
      <Lead>Toque em cada termo para ver o que ele quer dizer em português claro.</Lead>
      <div className="mt-9 grid grid-cols-4 gap-4">
        {TERMS.map(([t, d], k) => {
          const on = open.includes(k);
          return (
            <button key={t} type="button" aria-expanded={on} onClick={() => setOpen(on ? open.filter((x) => x !== k) : [...open, k])}
              className={clsx('flex h-[190px] flex-col rounded-[20px] border-2 p-5 text-left', MOVE, on ? 'border-[#4FBBFF] bg-[#4FBBFF]/10' : 'border-white/10 bg-white/[0.03] hover:border-white/30')}>
              <p className="text-[22px] font-semibold">{t}</p>
              <p className={clsx('mt-2 text-[16px] leading-snug', on ? 'text-white/85' : 'text-white/35')}>{on ? d : 'Toque para traduzir'}</p>
            </button>
          );
        })}
      </div>
      <div className="mt-6 flex gap-3"><Btn ghost onClick={() => setOpen(TERMS.map((_, k) => k))}>Mostrar todos</Btn></div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 11. onde fica
function SWhere({ onGo }: { onGo: (to: string) => void }) {
  return (
    <Frame>
      <div className="flex h-full flex-col justify-center">
        <Kicker>Na prática</Kicker>
        <Title>Onde isso acontece no RevOps</Title>
        <div className="mt-10 grid grid-cols-3 gap-6">
          {[['Marketing › ABM', 'Escolher as contas do trimestre, ver a pirâmide, montar as plays e acompanhar o resultado.', '/abm'],
            ['Playbook ABM BKT', 'O guia completo, com as regras e as simulações, para quem vai operar.', '/playbooks'],
            ['Ficha da conta', 'Quem decide, o que já sabemos e qual é a próxima ação em cada cliente.', '/abm']].map(([t, d, to]) => (
            <button key={t} type="button" onClick={() => onGo(to!)} className={clsx('flex flex-col items-start justify-start rounded-[22px] border border-white/15 bg-white/[0.04] p-7 text-left hover:border-[#4FBBFF]', MOVE)}>
              <p className="text-[24px] font-semibold">{t}</p>
              <p className="mt-2 text-[18px] leading-snug text-white/70">{d}</p>
              <p className="mt-5 flex items-center gap-2 text-[16px] font-semibold text-[#4FBBFF]">Abrir <ArrowRight size={16} /></p>
            </button>
          ))}
        </div>
        <div className="mt-12 max-w-[900px] rounded-[22px] border border-white/15 px-8 py-6">
          <p className="text-[15px] font-semibold uppercase tracking-[0.18em] text-white/50">Para fechar, uma pergunta para a turma</p>
          <p className="mt-2 text-[26px] font-semibold leading-snug">Qual cliente da sua área você trataria como “convite escrito à mão” a partir de amanhã?</p>
        </div>
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ casca: navegação, teclado e tela cheia
const SLIDES = [
  { key: 'capa', title: 'Uma pergunta' }, { key: 'rede', title: 'Rede ou arpão' }, { key: 'convite', title: 'Panfleto ou convite' }, { key: 'escolher', title: 'Passo 1 · Escolher' },
  { key: 'pessoas', title: 'Passo 2 · Quem decide' }, { key: 'time', title: 'Passo 3 · Em time' }, { key: 'plano', title: 'Passo 4 · Plano de jogo' }, { key: 'sucesso', title: 'Passo 5 · Medir' },
  { key: 'resumo', title: 'Resumo' }, { key: 'dicionario', title: 'Dicionário' }, { key: 'onde', title: 'No RevOps' },
] as const;

export default function AbmBasics() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const i = Math.min(SLIDES.length - 1, Math.max(0, Number(sp.get('s') ?? 1) - 1 || 0));
  const go = useCallback((n: number) => setSp({ s: String(Math.min(SLIDES.length, Math.max(1, n + 1))) }, { replace: true }), [setSp]);
  const close = useCallback((to = '/playbooks') => { if (document.fullscreenElement) void document.exitFullscreen(); nav(to); }, [nav]);
  const [full, setFull] = useState(!!document.fullscreenElement);
  const toggleFull = useCallback(() => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => undefined); }, []);
  useEffect(() => { const f = () => setFull(!!document.fullscreenElement); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // espaço num botão aciona o botão; nas demais teclas, a apresentação navega
      if (e.key === ' ' && t?.closest('button, a, input, textarea, select')) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); go(i + 1); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); go(i - 1); }
      else if (e.key === 'f' || e.key === 'F') toggleFull();
      else if (e.key === 'Escape' && !document.fullscreenElement) close();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [i, go, close, toggleFull]);
  const key = SLIDES[i]!.key;
  const body: Record<(typeof SLIDES)[number]['key'], ReactNode> = {
    capa: <SCover />, rede: <SNet />, convite: <SInvite />, escolher: <SChoose />, pessoas: <SPeople />, time: <STeam />, plano: <SPlan />, sucesso: <SSuccess />, resumo: <SRecap />, dicionario: <SGlossary />, onde: <SWhere onGo={(to) => close(to)} />,
  };
  const btn = 'flex h-10 items-center gap-2 px-3 text-sm font-semibold text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-30';
  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-[#0E141B]" role="region" aria-label="ABM sem complicação" aria-roledescription="apresentação">
      <div className={clsx('flex min-h-0 flex-1 flex-col', !full && 'px-3 py-3 sm:px-6 sm:py-5')}>
        <Stage><div key={key} className="h-full w-full">{body[key]}</div></Stage>
      </div>
      <nav aria-label="Controles da apresentação" className="flex items-center justify-between border-t border-white/10 px-3 py-2 sm:px-6">
        <button type="button" className={btn} onClick={() => close()}><X className="h-4 w-4" aria-hidden />Fechar</button>
        <div className="flex items-center gap-3">
          <button type="button" className={btn} onClick={() => go(i - 1)} disabled={i === 0} aria-label="Anterior"><ChevronLeft className="h-4 w-4" aria-hidden /></button>
          <div className="hidden gap-1.5 sm:flex" aria-hidden>{SLIDES.map((s, k) => <span key={s.key} className={clsx('h-1.5 rounded-circle', MOVE, k === i ? 'w-6 bg-[#4FBBFF]' : 'w-1.5 bg-white/25')} />)}</div>
          <p className="text-sm text-white/60"><span className="num text-white">{i + 1}</span> / {SLIDES.length} · {SLIDES[i]!.title}</p>
          <button type="button" className={btn} onClick={() => go(i + 1)} disabled={i === SLIDES.length - 1} aria-label="Próxima"><ChevronRight className="h-4 w-4" aria-hidden /></button>
        </div>
        <button type="button" className={btn} onClick={toggleFull} aria-label={full ? 'Sair da tela cheia (F)' : 'Tela cheia (F)'}>{full ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}</button>
      </nav>
    </div>
  );
}
