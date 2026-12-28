/**
 * Data de hoje nos modelos (propostas, contratos e chamados do GLPI): os mesmos formatos em todo lugar.
 * A data é o dia no fuso da empresa; a cidade vem da filial (sem cidade, "data_local" fica só com mês e ano).
 */
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

/** Variáveis de data (chaves iguais nos três tipos de modelo). */
export const DATE_TEMPLATE_VARIABLES: { key: string; label: string; example: string }[] = [
  { key: 'data_hoje', label: 'Data de hoje', example: '28/12/2026' },
  { key: 'data_extenso', label: 'Data de hoje por extenso', example: '28 de Dezembro de 2026' },
  { key: 'data_mes_ano', label: 'Mês e ano', example: 'Dezembro 2026' },
  { key: 'data_mes_abrev', label: 'Mês abreviado e ano', example: 'Dez/2026' },
  { key: 'data_local', label: 'Cidade, mês e ano', example: 'Aracaju, Dezembro 2026' },
];

/** Dia de hoje (AAAA-MM-DD) no fuso informado. */
export const isoToday = (timeZone: string, now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export function dateValues(isoDate: string, city?: string | null): Record<string, string> {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const month = MONTHS[m - 1]!, monthYear = `${month} ${y}`;
  const place = city?.trim();
  return {
    data_hoje: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`,
    data_extenso: `${d} de ${month} de ${y}`,
    data_mes_ano: monthYear,
    data_mes_abrev: `${SHORT[m - 1]}/${y}`,
    data_local: place ? `${place}, ${monthYear}` : monthYear,
  };
}
