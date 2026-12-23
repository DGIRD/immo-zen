import { useState, type ReactNode } from 'react';
import { money, pct, todayParis } from '../domain/format.ts';
import { simulatedCashflow } from '../domain/simulator.ts';
import { loanInfo } from '../domain/property.ts';
import { USAGE_LABELS } from '../domain/labels.ts';
import { RowMenu, type RowAction } from '../ui/DataTable.tsx';
import { StatusBadge } from '../ui/components.tsx';
import { href } from '../ui/router.ts';
import { estimateRange, occupationLabel, type PropertyRow } from './propertyShared.tsx';

/** Vue « Cartes » ou « Tableau » d'une liste de biens, mémorisée sur cet appareil. */
export function useViewMode(key: string, initial: 'cartes' | 'tableau' = 'cartes'): ['cartes' | 'tableau', (v: 'cartes' | 'tableau') => void] {
  const storageKey = `immozen:vue:${key}`;
  const [v, setV] = useState<'cartes' | 'tableau'>(() => {
    try { const s = localStorage.getItem(storageKey); return s === 'cartes' || s === 'tableau' ? s : initial; } catch { return initial; }
  });
  return [v, (x) => { setV(x); try { localStorage.setItem(storageKey, x); } catch { /* préférence locale facultative */ } }];
}

export function ViewToggle({ value, onChange }: { value: 'cartes' | 'tableau'; onChange: (v: 'cartes' | 'tableau') => void }) {
  return (
    <div className="view-toggle" role="group" aria-label="Affichage">
      {(['cartes', 'tableau'] as const).map((v) => (
        <button key={v} type="button" aria-pressed={value === v} className={value === v ? 'active' : ''} onClick={() => onChange(v)}>{v === 'cartes' ? 'Cartes' : 'Tableau'}</button>
      ))}
    </div>
  );
}

/** Valeur manquante : un lien vers la saisie plutôt qu'un tiret. */
const fill = (id: string, label: string) => <a className="card-fill" href={href(`/bien/${id}/modifier`)}>{label}</a>;

const tone = (v: number | null | undefined) => (v == null ? '' : v < 0 ? 'neg' : 'pos');

/** Cartes de biens : l'essentiel d'un coup d'œil, la fiche au clic, les actions dans « ⋯ ». */
export function PropertyCards({ rows, kind, onOpen, actions, search, onSearch, empty }: {
  rows: PropertyRow[]; kind: 'owned' | 'prospect'; onOpen: (r: PropertyRow) => void; actions: (r: PropertyRow) => RowAction<PropertyRow>[];
  search: string; onSearch: (s: string) => void; empty: ReactNode;
}) {
  const y = todayParis().slice(0, 4);
  const q = search.trim().toLowerCase();
  const list = q ? rows.filter((r) => [r.p.title, r.p.address, r.p.city, r.rs.tenantNames].filter(Boolean).join(' ').toLowerCase().includes(q)) : rows;
  return (
    <>
      <input type="search" className="cards-search" placeholder="Rechercher un bien, une adresse…" aria-label="Rechercher" value={search} onChange={(e) => onSearch(e.target.value)} />
      {!list.length ? empty : (
        <ul className="prop-cards">
          {list.map((r) => {
            const occ = occupationLabel(r);
            const residence = kind === 'owned' && !!r.p.usage && r.p.usage !== 'locatif';
            const remaining = residence ? loanInfo(r.p, todayParis())?.remaining ?? null : null;
            const cf = kind === 'owned' ? r.rs.cashflow : simulatedCashflow(r.m.result);
            return (
              <li key={r.p.id} className="prop-card">
                <div className="prop-card-head">
                  <button type="button" className="prop-card-title" onClick={() => onOpen(r)}>{r.p.title}</button>
                  <RowMenu actions={actions(r)} row={r} />
                </div>
                <p className="muted small">{[r.p.address, [r.p.zip, r.p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—'}</p>
                <p className="prop-card-tags">
                  {residence ? <span className="pill pill-neutral">{USAGE_LABELS[r.p.usage!]}</span>
                    : kind === 'owned' ? (occ && <span className={`pill ${occ === 'Loué' ? 'pill-ok' : 'pill-warn'}`}>{occ}</span>) : <StatusBadge status={r.p.status} />}
                  {kind === 'owned' && r.rs.tenantNames && <span className="muted small">{r.rs.tenantNames}</span>}
                  {r.rs.overdue > 0 && <span className="pill pill-bad">Impayé {money(r.rs.overdue)}</span>}
                </p>
                <dl className="prop-card-figures">
                  {residence ? <>
                    <div><dt>Estimation</dt><dd>{r.p.estimate_low != null ? estimateRange(r.p) : fill(r.p.id, 'Estimer')}</dd></div>
                    <div><dt>Capital restant dû</dt><dd>{r.p.loan_amount ? money(remaining) : 'Sans crédit'}</dd></div>
                  </> : kind === 'owned' ? <>
                    <div><dt>Loyer</dt><dd>{(r.rs.activeLeases[0]?.rent_hc ?? r.p.estimated_rent) != null ? money(r.rs.activeLeases[0]?.rent_hc ?? r.p.estimated_rent) : fill(r.p.id, 'Renseigner')}</dd></div>
                    <div><dt>Cash-flow {y}</dt><dd className={tone(cf)}>{money(cf)}</dd></div>
                    <div><dt>Estimation</dt><dd>{r.p.estimate_low != null && r.p.estimate_high != null ? estimateRange(r.p) : fill(r.p.id, 'Estimer')}</dd></div>
                  </> : <>
                    <div><dt>Prix affiché</dt><dd>{r.p.asking_price ? money(r.p.asking_price) : fill(r.p.id, 'Saisir le prix')}</dd></div>
                    <div><dt>Rendement</dt><dd>{r.m.result?.grossYield ? pct(r.m.result.grossYield) : fill(r.p.id, 'Simuler')}</dd></div>
                    <div><dt>Cash-flow / mois</dt><dd className={tone(cf)}>{money(cf)}</dd></div>
                  </>}
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
