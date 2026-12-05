/**
 * Encaissements et dépenses des 12 derniers mois : barres groupées par mois (deux séries, couleurs --viz-1 et --viz-2),
 * légende, info-bulle au survol et tableau équivalent pour les lecteurs d'écran.
 * Un clic sur la barre des loyers ouvre Loyers et paiements filtré sur le mois, sur celle des dépenses la liste des dépenses du mois.
 */
import { useMemo, useState } from 'react';
import type { Expense, Payment } from '../data/types.ts';
import { money } from '../domain/format.ts';
import { navigate } from './router.ts';

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

export interface CashMonth { month: string; label: string; received: number; spent: number }

/** Totaux par mois : loyers encaissés (paiements) et dépenses payées (hors anciennes recettes « Loyer »).
 *  Les dépenses sont rangées par date de dépense, comme le filtre par mois de la page Dépenses, pour que les totaux concordent. */
export function cashByMonth(payments: Payment[], expenses: Expense[], today: string, count = 12): CashMonth[] {
  const [y, m] = today.slice(0, 7).split('-').map(Number) as [number, number];
  const out: CashMonth[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const key = d.toISOString().slice(0, 7);
    out.push({ month: key, label: `${MONTHS[d.getUTCMonth()]}${d.getUTCMonth() === 0 || i === count - 1 ? ` ${String(d.getUTCFullYear()).slice(2)}` : ''}`, received: 0, spent: 0 });
  }
  const at = new Map(out.map((x) => [x.month, x]));
  for (const p of payments) { const r = at.get(p.paid_on.slice(0, 7)); if (r) r.received += p.amount; }
  for (const e of expenses) {
    if (e.payment_status !== 'paye' || e.category === 'loyer') continue;
    const r = at.get(e.expense_date.slice(0, 7)); if (r) r.spent += e.amount;
  }
  return out.map((x) => ({ ...x, received: Math.round(x.received * 100) / 100, spent: Math.round(x.spent * 100) / 100 }));
}

const goRents = (month: string) => navigate(`/loyers?mois=${month}`);
const goExpenses = (month: string) => navigate(`/depenses?mois=${month}`);

export function CashChart({ data }: { data: CashMonth[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = useMemo(() => Math.max(1, ...data.flatMap((d) => [d.received, d.spent])), [data]);
  const W = 900, H = 176, top = 12, bottom = 30, slot = W / data.length, bar = Math.min(16, (slot - 10) / 2);
  const y = (v: number) => top + (H - top - bottom) * (1 - v / max);
  const base = H - bottom;
  /** Barre aux coins supérieurs arrondis (4 px), posée sur la ligne de base. */
  const path = (x: number, v: number) => {
    const h = base - y(v); if (h <= 0) return '';
    const r = Math.min(4, h, bar / 2);
    return `M${x},${base}V${base - h + r}Q${x},${base - h} ${x + r},${base - h}H${x + bar - r}Q${x + bar},${base - h} ${x + bar},${base - h + r}V${base}Z`;
  };
  const cur = hover != null ? data[hover] : null;
  return (
    <figure className="cash-chart">
      <div className="cash-legend" aria-hidden="true">
        <span><i style={{ background: 'var(--viz-1)' }} />Loyers encaissés</span>
        <span><i style={{ background: 'var(--viz-2)' }} />Dépenses payées</span>
        <span className="muted small">max. {money(max)}</span>
      </div>
      <div className="cash-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Loyers encaissés et dépenses payées par mois, 12 derniers mois (détail dans le tableau)" onMouseLeave={() => setHover(null)}>
          <line x1="0" x2={W} y1={y(max / 2)} y2={y(max / 2)} className="cash-grid" />
          <line x1="0" x2={W} y1={base} y2={base} className="cash-axis" />
          {data.map((d, i) => {
            const x0 = i * slot + (slot - (bar * 2 + 2)) / 2;
            return (
              <g key={d.month} className={hover != null && hover !== i ? 'dim' : ''}>
                {/* zones de clic plus larges que les barres : moitié gauche = loyers, moitié droite = dépenses */}
                {([['loyers', d.received, i * slot, goRents, `Voir les loyers de ${d.label}`], ['depenses', d.spent, i * slot + slot / 2, goExpenses, `Voir les dépenses de ${d.label}`]] as const).map(([k, , x, go, label]) => (
                  <rect key={k} x={x} y={0} width={slot / 2} height={H} fill="transparent" className="cash-hit" role="link" tabIndex={0} aria-label={label}
                    onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={() => go(d.month)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(d.month); } }}><title>{label}</title></rect>
                ))}
                <path d={path(x0, d.received)} fill="var(--viz-1)" pointerEvents="none" />
                <path d={path(x0 + bar + 2, d.spent)} fill="var(--viz-2)" pointerEvents="none" />
                <text x={i * slot + slot / 2} y={H - 6} textAnchor="middle" className={`cash-label${(data.length - 1 - i) % 3 ? ' cash-label-minor' : ''}`}>{d.label}</text>
              </g>
            );
          })}
        </svg>
        {cur && (
          <div className="cash-tip" style={{ left: `${Math.min(80, Math.max(10, ((hover! + .5) / data.length) * 100))}%` }} role="status">
            <strong>{cur.label}</strong>
            <span><i style={{ background: 'var(--viz-1)' }} />Encaissé {money(cur.received)}</span>
            <span><i style={{ background: 'var(--viz-2)' }} />Dépensé {money(cur.spent)}</span>
            <span className={cur.received - cur.spent >= 0 ? 'pos' : 'neg'}>Solde {money(Math.round((cur.received - cur.spent) * 100) / 100)}</span>
            <span className="muted small">Cliquez sur une barre pour le détail</span>
          </div>
        )}
      </div>
      <details className="cash-table">
        <summary className="small">Voir en tableau</summary>
        <table className="dt-table compact">
          <thead><tr><th>Mois</th><th className="num">Loyers encaissés</th><th className="num">Dépenses payées</th><th className="num">Solde</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.month}><td>{d.label}</td><td className="num"><a href={`#/loyers?mois=${d.month}`}>{money(d.received)}</a></td><td className="num"><a href={`#/depenses?mois=${d.month}`}>{money(d.spent)}</a></td><td className="num">{money(Math.round((d.received - d.spent) * 100) / 100)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
