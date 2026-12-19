import { useMemo, useState } from 'react';
import type { AcquisitionBreakdown, Property, TaxPropertyInputs } from '../data/types.ts';
import { depreciationItems, type FiscalData } from '../domain/fiscal.ts';
import { money2 } from '../domain/format.ts';
import {
  breakdownFromAssets, liasseEmpty, parseLiasse, suggestMapping,
  type ImportedLiasse, type LiasseApplyChoice, type LiasseTotals,
} from '../domain/liasseImport.ts';
import { readPdfLines } from '../domain/loanSchedule.ts';
import { round2 } from '../domain/simulator.ts';
import { Button, Checkbox, Help, Modal, NumberInput } from '../ui/components.tsx';

const fr = (iso: string) => iso.split('-').reverse().join('/');

/** Montant modifiable dans une cellule de tableau (libellé pour les lecteurs d'écran seulement). */
function AmountInput({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value == null ? '' : String(value).replace('.', ','));
  return (
    <span className="input-suffix amount-cell">
      <input aria-label={label} inputMode="decimal" value={text} onChange={(e) => {
        setText(e.target.value);
        const clean = e.target.value.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
        const n = clean === '' ? null : Number(clean);
        onChange(n === null || Number.isNaN(n) ? null : n);
      }} />
      <span aria-hidden="true">€</span>
    </span>
  );
}

const TOTAL_ROWS: [keyof LiasseTotals, string][] = [
  ['receipts', 'Recettes'], ['charges', 'Charges (hors intérêts)'], ['interest', 'Intérêts et frais d’emprunt'], ['depreciation', 'Amortissements de l’année'],
  ['result', 'Résultat comptable'], ['fiscalResult', 'Résultat fiscal (bénéfice 5NA, déficit 5NY)'], ['deferredEnd', 'Stock d’amortissements reportables au 31/12'],
  ['deficitEnd', 'Déficits restant à reporter au 31/12'],
];

export interface LiasseImportResult {
  liasse: ImportedLiasse;
  choice: LiasseApplyChoice;
  /** Décompositions du coût d'acquisition à compléter dans Mes biens. */
  breakdowns: { property: Property; breakdown: AcquisitionBreakdown }[];
}

/**
 * Reprise de la liasse LMNP déposée l'an dernier (Déclaration fiscale) : lecture du PDF sur l'appareil, écran de
 * vérification (totaux, biens rapprochés, stocks reportables, immobilisations), puis enregistrement des valeurs validées.
 */
export function LiasseImportModal({ properties, fiscalData, get, defaultYear, onClose, onApply }: {
  /** Meublés au réel du foyer. */
  properties: Property[];
  fiscalData: FiscalData;
  get: (pid: string, y: number) => TaxPropertyInputs;
  defaultYear: number;
  onClose: () => void;
  onApply: (r: LiasseImportResult) => Promise<void> | void;
}) {
  const [liasse, setLiasse] = useState<ImportedLiasse | null>(null);
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [year, setYear] = useState(defaultYear);
  const [mapping, setMapping] = useState<(string | null)[]>([]);
  const [stockEnd, setStockEnd] = useState<(number | null)[]>([]);
  const [manual, setManual] = useState<Record<string, number | null>>({});
  const [totals, setTotals] = useState<LiasseTotals | null>(null);
  const [openingN, setOpeningN] = useState(true);
  const [filed, setFiled] = useState(true);
  const [withBreakdown, setWithBreakdown] = useState<Record<number, boolean>>({});

  const load = (l: ImportedLiasse, name: string) => {
    if (liasseEmpty(l)) { setError('Aucun montant de liasse reconnu dans ce document : vérifiez qu’il s’agit bien de la liasse 2031 et 2033 (PDF texte, non scanné).'); return; }
    const map = suggestMapping(l.properties, properties);
    setError(''); setLiasse(l); setSource(name); setYear(l.year ?? defaultYear);
    setMapping(map); setStockEnd(l.properties.map((p) => p.deferredEnd)); setTotals({ ...l.totals });
    // décomposition proposée pour les biens qui n'en ont pas encore
    setWithBreakdown(Object.fromEntries(l.properties.map((p, i) => {
      const prop = properties.find((x) => x.id === map[i]);
      return [i, !!prop && !prop.acquisition_breakdown?.price && !!breakdownFromAssets(p.assets)];
    })));
    // liasse sans détail par bien, un seul meublé : tout le stock est le sien
    setManual(!l.properties.length && properties.length === 1 ? { [properties[0]!.id]: l.totals.deferredEnd } : {});
  };
  const readFile = async (f: File) => {
    setBusy(true);
    try {
      const lines = await readPdfLines(await f.arrayBuffer());
      if (!lines.some((l) => l.length > 1)) throw new Error('Ce PDF ne contient pas de texte (document scanné) : téléchargez la liasse depuis votre service en ligne ou demandez-la à votre expert-comptable au format PDF.');
      load(parseLiasse(lines), f.name);
    } catch (x) { setError(x instanceof Error ? x.message : 'Fichier illisible.'); } finally { setBusy(false); }
  };

  const title = (id: string | null) => properties.find((p) => p.id === id)?.title ?? '—';
  // calcul Immo-Zen de l'année de la liasse, pour comparaison bien par bien
  const calc = useMemo(() => new Map(properties.map((p) => {
    const { items } = depreciationItems(p, year, fiscalData, get(p.id, year));
    return [p.id, { dotation: round2(items.reduce((s, i) => s + i.amount, 0)), cumulated: round2(items.reduce((s, i) => s + i.cumulated, 0)) }];
  })), [properties, fiscalData, get, year]);
  const yearOptions = [...new Set([defaultYear + 1, defaultYear, defaultYear - 1, defaultYear - 2, defaultYear - 3, ...(liasse?.year ? [liasse.year] : [])])].sort((a, b) => b - a);
  const dup = mapping.filter((m, i) => m && mapping.indexOf(m) !== i);
  const stockSum = round2(liasse?.properties.length ? stockEnd.reduce<number>((s, v, i) => s + (mapping[i] ? v ?? 0 : 0), 0) : Object.values(manual).reduce<number>((s, v) => s + (v ?? 0), 0));
  const stockGap = totals?.deferredEnd != null ? round2(stockSum - totals.deferredEnd) : 0;

  const validate = () => {
    if (!liasse || !totals) return;
    const breakdowns = liasse.properties.flatMap((lp, i) => {
      const p = properties.find((x) => x.id === mapping[i]);
      const b = withBreakdown[i] && p ? breakdownFromAssets(lp.assets) : null;
      return p && b ? [{ property: p, breakdown: b }] : [];
    });
    void onApply({ liasse, breakdowns, choice: { year, mapping, stockEnd, manualStock: manual, openingN, filed, totals } });
  };

  return (
    <Modal open wide title="Reprendre la liasse de l’an dernier" onClose={onClose}
      footer={liasse ? <>
        <Button onClick={() => { setLiasse(null); setError(''); }}>Autre fichier</Button>
        <Button variant="primary" disabled={dup.length > 0} onClick={validate}>Valider et reprendre ces valeurs</Button>
      </> : <Button onClick={onClose}>Fermer</Button>}>
      {!liasse || !totals ? (
        <div className="import-start">
          <p>Liasse LMNP déposée l’an dernier (2031 et 2033, en PDF) : celle de decla.fr ou d’un autre service en ligne, ou celle de votre expert-comptable. Immo-Zen y lit le stock d’amortissements reportables de chaque bien, les immobilisations et le résultat, que vous vérifiez avant de les reprendre. Le document est lu sur votre appareil : il n’est ni envoyé ni conservé, seuls les montants validés sont enregistrés.</p>
          <label className="btn btn-primary file-btn">{busy ? 'Lecture…' : 'Choisir la liasse (PDF)'}
            <input type="file" accept=".pdf,application/pdf" aria-label="Liasse fiscale (PDF)" disabled={busy} onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void readFile(f);
            }} />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
      ) : (
        <div className="liasse-import">
          <p role="status">Liasse <strong>{year}</strong> lue dans « {source} » ({liasse.source === 'decla.fr' ? 'decla.fr' : 'imprimés 2031 et 2033'}), {liasse.properties.length ? `${liasse.properties.length} bien(s)` : 'sans détail par bien'}.
            {' '}Vérifiez les montants : ils servent de point de départ à la déclaration des revenus {year + 1}.</p>
          {liasse.warnings.map((w) => <p key={w} className="note note-warn small">{w}</p>)}
          <label className="inline-select">Exercice de la liasse
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Année de la liasse">
              {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>

          <h3>Résultat {year} de la liasse</h3>
          <div className="dt-scroll"><table className="dt-table compact">
            <thead><tr><th>Poste</th><th className="num">Montant lu</th></tr></thead>
            <tbody>{TOTAL_ROWS.map(([k, l]) => (
              <tr key={k}><td>{l}</td><td className="num"><AmountInput label={`${l} (liasse)`} value={totals[k]} onChange={(v) => setTotals({ ...totals, [k]: v })} /></td></tr>
            ))}</tbody>
          </table></div>

          <h3>Stock d’amortissements reportables par bien</h3>
          {liasse.properties.length ? (
            <div className="dt-scroll"><table className="dt-table compact">
              <thead><tr><th>Bien de la liasse</th><th>Bien dans Immo-Zen</th><th className="num">Stock au 1/1/{year}</th><th className="num">Stock au 31/12/{year}</th><th className="num">Amortissement {year} : liasse / Immo-Zen</th></tr></thead>
              <tbody>{liasse.properties.map((lp, i) => {
                const c = mapping[i] ? calc.get(mapping[i]!) : null;
                const gap = c && lp.depreciation != null ? round2(c.dotation - lp.depreciation) : null;
                return (
                  <tr key={lp.label}>
                    <td>{lp.label}</td>
                    <td><select aria-label={`Bien Immo-Zen pour ${lp.label}`} value={mapping[i] ?? ''} onChange={(e) => {
                      const id = e.target.value || null;
                      setMapping(mapping.map((m, j) => (j === i ? id : m)));
                      const prop = properties.find((x) => x.id === id);
                      setWithBreakdown({ ...withBreakdown, [i]: !!prop && !prop.acquisition_breakdown?.price && !!breakdownFromAssets(lp.assets) });
                    }}>
                      <option value="">Ne pas reprendre</option>
                      {properties.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select></td>
                    <td className="num">{money2(lp.deferredStart)}</td>
                    <td className="num"><AmountInput label={`Stock au 31/12/${year} de ${lp.label}`} value={stockEnd[i] ?? null} onChange={(v) => setStockEnd(stockEnd.map((s, j) => (j === i ? v : s)))} /></td>
                    <td className="num">{money2(lp.depreciation)} / {c ? money2(c.dotation) : '—'}{gap !== null && Math.abs(gap) > 1 && <span className="muted small recap-address">écart {money2(gap)}</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          ) : (
            <div className="grid tax-inputs">{properties.map((p) => (
              <NumberInput key={p.id} label={`${p.title} : stock au 31/12/${year}`} suffix="€" value={manual[p.id] ?? null} onChange={(v) => setManual({ ...manual, [p.id]: v == null || Number.isNaN(v) ? null : v })} />
            ))}</div>
          )}
          {dup.length > 0 && <p className="form-error" role="alert">Un même bien d’Immo-Zen est choisi pour deux biens de la liasse.</p>}
          {totals.deferredEnd != null && Math.abs(stockGap) > 1 && <p className="note note-warn small">Stocks repris : {money2(stockSum)}, total de la liasse : {money2(totals.deferredEnd)} (écart {money2(stockGap)}).</p>}

          {liasse.properties.some((lp) => lp.assets.length) && (
            <>
              <h3>Immobilisations et amortissements déjà pratiqués</h3>
              {liasse.properties.map((lp, i) => {
                if (!lp.assets.length) return null;
                const p = properties.find((x) => x.id === mapping[i]);
                const c = p ? calc.get(p.id) : null;
                const cum = round2(lp.assets.reduce((s, a) => s + (a.cumulated ?? 0), 0));
                const b = breakdownFromAssets(lp.assets);
                return (
                  <details key={lp.label} className="tax-lmnp">
                    <summary><strong>{lp.label}</strong> — amortissements cumulés fin {year} : {money2(cum)}{c ? ` (Immo-Zen : ${money2(c.cumulated)})` : ''}</summary>
                    <div className="dt-scroll"><table className="dt-table compact">
                      <thead><tr><th>Immobilisation</th><th className="num">Valeur brute</th><th className="num">Dotation {year}</th><th className="num">Cumul fin {year}</th></tr></thead>
                      <tbody>{lp.assets.map((a) => <tr key={a.label}><td>{a.label}</td><td className="num">{money2(a.gross)}</td><td className="num">{money2(a.dotation)}</td><td className="num">{money2(a.cumulated)}</td></tr>)}</tbody>
                    </table></div>
                    {p && b && (p.acquisition_breakdown?.price
                      ? <p className="muted small">Le coût d’acquisition de « {p.title} » est déjà décomposé dans Mes biens : il n’est pas modifié.</p>
                      : <Checkbox checked={!!withBreakdown[i]} onChange={(v) => setWithBreakdown({ ...withBreakdown, [i]: v })}
                          label={`Compléter « ${p.title} » dans Mes biens : prix ${money2(b.price)} (terrain ${b.land_pct} %), notaire ${money2(b.notary ?? 0)}, agence ${money2(b.agency ?? 0)}${b.building_years ? `, ${b.building_years} ans` : ''}${b.start ? `, à partir du ${fr(b.start)}` : ''}`} />)}
                  </details>
                );
              })}
              <Help>Meubles et travaux restent ceux de vos dépenses (catégories Mobilier et Travaux amortissables) : ils ne sont pas recréés.</Help>
            </>
          )}

          <h3>Ce qui sera repris</h3>
          <ul className="small">
            <li>Le stock de fin {year} de chaque bien devient son stock d’ouverture {year + 1} : il fait foi sur le calcul de la déclaration {year + 1}.</li>
            <li><Checkbox checked={openingN} onChange={setOpeningN} label={`Reprendre aussi le stock d’ouverture ${year} de chaque bien (déclaration ${year} identique à la liasse)`} /></li>
            <li><Checkbox checked={filed} onChange={setFiled} label={`Enregistrer les montants de la liasse ${year} pour les comparer au calcul (Mes chiffres, Contrôles)`} /></li>
          </ul>
        </div>
      )}
    </Modal>
  );
}
