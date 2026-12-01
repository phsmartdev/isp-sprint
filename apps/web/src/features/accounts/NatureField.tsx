/** Natureza da conta (pública ou privada), pedida em todo cadastro de conta: decide se oportunidades e contratos dela são públicos. */
import clsx from 'clsx';
import { Building2, Landmark } from 'lucide-react';

export type Nature = 'publica' | 'privada';

export function NatureField({ id, value, onChange, error }: { id: string; value: Nature | ''; onChange: (v: Nature) => void; error?: string }) {
  return (
    <fieldset aria-describedby={error ? `${id}-err` : `${id}-hint`}>
      <legend className="mb-1 text-sm font-semibold text-ink">Cliente público ou privado? <span className="text-danger">*</span></legend>
      <div role="radiogroup" className="grid grid-cols-2 gap-2">
        {([['publica', 'Público', 'Órgão, autarquia, estatal', Landmark], ['privada', 'Privado', 'Empresa ou pessoa', Building2]] as const).map(([k, label, hint, Icon]) => (
          <label key={k} className={clsx('flex cursor-pointer items-center gap-2 border px-3 py-2 text-sm', value === k ? 'border-primary bg-primary-soft' : error ? 'border-danger' : 'border-line hover:border-primary/60')}>
            <input type="radio" name={id} className="sr-only" checked={value === k} onChange={() => onChange(k)} />
            <Icon className={clsx('h-5 w-5 shrink-0', value === k ? 'text-primary' : 'text-muted')} aria-hidden />
            <span className="min-w-0"><span className="block font-semibold text-ink">{label}</span><span className="block text-xs text-muted">{hint}</span></span>
          </label>
        ))}
      </div>
      {error ? <p id={`${id}-err`} className="mt-1 text-sm text-danger">{error}</p> : <p id={`${id}-hint`} className="mt-1 text-xs text-muted">Oportunidades e contratos desta conta seguem esta natureza; no contrato público o órgão contratante já vem preenchido.</p>}
    </fieldset>
  );
}
