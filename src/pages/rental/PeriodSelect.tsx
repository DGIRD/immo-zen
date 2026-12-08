import { monthLabel } from '../../domain/rental.ts';

/**
 * Filtre « Période » partagé par Loyers et paiements et Dépenses.
 * Valeurs : '' (toutes), 'mois' (ce mois-ci), '3mois' (3 derniers mois), 'annee:AAAA', 'AAAA-MM' (un mois précis).
 */
export const PERIOD_RE = /^(|mois|3mois|annee:\d{4}|\d{4}-\d{2})$/;

/** Le mois `m` (AAAA-MM) est-il dans la période `f` ? */
export function inPeriod(m: string, f: string, today: string): boolean {
  if (!f) return true;
  const cur = today.slice(0, 7);
  if (f === 'mois') return m === cur;
  if (f === '3mois') { const [y, mm] = cur.split('-').map(Number) as [number, number]; const d = new Date(Date.UTC(y, mm - 3, 1)).toISOString().slice(0, 7); return m >= d && m <= cur; }
  if (f.startsWith('annee:')) return m.startsWith(f.slice(6));
  return m === f;
}

/** Libellé court de la période (titres, noms de fichiers exportés). */
export function periodLabel(f: string): string {
  if (!f) return 'toutes périodes';
  if (f === 'mois') return 'ce mois-ci';
  if (f === '3mois') return '3 derniers mois';
  if (f.startsWith('annee:')) return f.slice(6);
  return monthLabel(`${f}-01`);
}

/** Sélecteur « Période » : Toutes, Ce mois-ci, 3 derniers mois, Année N…, Un mois précis. `months` : mois AAAA-MM proposés, du plus récent au plus ancien. */
export function PeriodSelect({ value, onChange, months }: { value: string; onChange: (v: string) => void; months: string[] }) {
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];
  return (
    <label className="inline-select">Période
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Toutes</option>
        <option value="mois">Ce mois-ci</option>
        <option value="3mois">3 derniers mois</option>
        {value.startsWith('annee:') && !years.includes(value.slice(6)) && <option value={value}>Année {value.slice(6)}</option>}
        {years.map((y) => <option key={y} value={`annee:${y}`}>Année {y}</option>)}
        <optgroup label="Un mois précis">{/^\d{4}-\d{2}$/.test(value) && !months.includes(value) && <option value={value}>{monthLabel(`${value}-01`)}</option>}{months.map((m) => <option key={m} value={m}>{monthLabel(`${m}-01`)}</option>)}</optgroup>
      </select></label>
  );
}
