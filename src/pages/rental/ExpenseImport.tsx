import { useMemo, useState } from 'react';
import { useStore } from '../../data/store.tsx';
import type { ExpenseCategory } from '../../data/types.ts';
import { downloadBlob, toXlsx } from '../../domain/exporting.ts';
import { date, money2 } from '../../domain/format.ts';
import { buildImportRows, likelyDuplicates, IMPORT_COLUMNS, parseDelimited, readImportFile, rentRoute, rowStatus, toExpense, toLeasePayment, type Cell, type ImportRow, type RentContext } from '../../domain/importing.ts';
import { leaseIncomeIndex } from '../../domain/incomeOverlap.ts';
import { syncLedgerWith } from './ledgerSync.ts';
import { EXPENSE_CATEGORY_LABELS, MAIN_EXPENSE_CATEGORIES, OTHER_EXPENSE_CATEGORIES } from '../../domain/rental.ts';
import { Button, Help, Modal, NotAvailable } from '../../ui/components.tsx';

/** « Loyer » reste proposé à l'import : la ligne part dans Loyers et paiements (paiement du bail). */
const CATEGORY_OPTIONS: ExpenseCategory[] = [...MAIN_EXPENSE_CATEGORIES, ...OTHER_EXPENSE_CATEGORIES, 'loyer'];
const categoryLabel = (k: ExpenseCategory) => (k === 'loyer' ? 'Loyer (vers Loyers et paiements)' : EXPENSE_CATEGORY_LABELS[k]);
const BATCH = 200;

/** Modèle Excel vide avec les colonnes attendues. */
export async function downloadImportTemplate() {
  const example = [
    { d: '2023-04-27', l: 'VIREMENT A SYNDICAT – appel de charges', c: 'Compte courant', m: -319.35, k: 'Charges de copropriété (dont travaux)', n: '', a: '8 passage ruelle, 75018 Paris' },
    { d: '2023-05-05', l: 'VIR LOYER MAI', c: 'Compte courant', m: 850, k: 'Loyer', n: '', a: '8 passage ruelle, 75018 Paris' },
  ];
  type R = (typeof example)[number];
  const blob = await toXlsx([{ name: 'Relevé', rows: example, columns: [
    { label: IMPORT_COLUMNS[0], value: (r: R) => r.d, kind: 'date' }, { label: IMPORT_COLUMNS[1], value: (r: R) => r.l },
    { label: IMPORT_COLUMNS[2], value: (r: R) => r.c }, { label: IMPORT_COLUMNS[3], value: (r: R) => r.m, kind: 'money' },
    { label: IMPORT_COLUMNS[4], value: (r: R) => r.k }, { label: IMPORT_COLUMNS[5], value: (r: R) => r.n }, { label: IMPORT_COLUMNS[6], value: (r: R) => r.a },
  ] }, { name: 'Catégories', rows: CATEGORY_OPTIONS.map((k) => ({ k })), columns: [{ label: 'Catégories acceptées', value: (r: { k: ExpenseCategory }) => categoryLabel(r.k) }] }]);
  downloadBlob(blob, 'immo-zen-modele-import-depenses.xlsx');
}

export function ExpenseImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const store = useStore();
  const owned = useMemo(() => store.data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif'), [store.data.properties]);
  const existingRefs = useMemo(() => new Set(store.data.expenses.map((e) => e.import_ref).filter((r): r is string => !!r)), [store.data.expenses]);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [source, setSource] = useState('');
  const [paste, setPaste] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [onlyIssues, setOnlyIssues] = useState(false);
  /** Lignes que l'utilisateur choisit de ne pas importer (index dans `rows`). */
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const { leases, payments } = store.data;
  const rent: RentContext = useMemo(() => ({
    idx: leaseIncomeIndex(leases, payments), leases,
    paymentRefs: new Set(payments.map((p) => p.import_ref).filter((r): r is string => !!r)),
  }), [leases, payments]);

  const reset = () => { setRows(null); setSource(''); setPaste(''); setError(null); setOnlyIssues(false); setSkipped(new Set()); };
  const close = () => { reset(); onClose(); };

  function load(cells: Cell[][], name: string) {
    const out = buildImportRows(cells, owned);
    if (out.error) { setError(out.error); return; }
    if (!out.rows.length) { setError('Aucune ligne à importer sous les en-têtes.'); return; }
    setError(null);
    // doublons probables (même ligne plus haut, ou dépense semblable déjà enregistrée) : décochés d'office
    setSkipped(new Set(likelyDuplicates(out.rows, store.data.expenses).keys()));
    setRows(out.rows);
    setSource(name);
  }

  const statuses = rows?.map((r) => rowStatus(r, existingRefs, rent)) ?? [];
  const dupes = useMemo(() => (rows ? likelyDuplicates(rows, store.data.expenses) : new Map<number, string>()), [rows, store.data.expenses]);
  const ready = rows?.filter((_, i) => statuses[i]!.status === 'ok' && !skipped.has(i)) ?? [];
  const routes = new Map(ready.map((r) => [r, rentRoute(r, rent)]));
  const toPayments = ready.filter((r) => routes.get(r)?.kind === 'paiement');
  const toExpenses = ready.filter((r) => routes.get(r)?.kind !== 'paiement');
  const sumOf = (list: ImportRow[]) => list.reduce((a, r) => a + Math.abs(r.signed!), 0);
  const incomeSum = sumOf(toExpenses.filter((r) => r.category === 'loyer'));
  const expenseSum = sumOf(toExpenses.filter((r) => r.category !== 'loyer'));
  const paymentSum = sumOf(toPayments);
  const count = (s: string) => statuses.filter((x, i) => x.status === s && !skipped.has(i)).length;
  // lignes qu'on peut écarter : toutes sauf celles déjà importées ou déjà saisies dans Loyers
  const skippable = statuses.map((x, i) => (x.status === 'doublon' || x.status === 'deja' ? -1 : i)).filter((i) => i >= 0);
  const allSkipped = skippable.length > 0 && skippable.every((i) => skipped.has(i));
  const toggle = (i: number, keep: boolean) => setSkipped((s0) => { const s1 = new Set(s0); if (keep) s1.delete(i); else s1.add(i); return s1; });
  const toggleAll = (keep: boolean) => setSkipped(keep ? new Set() : new Set(skippable));
  // valeurs distinctes de la colonne « Appartement » : un choix s'applique à toutes leurs lignes
  const places = rows ? [...new Map(rows.map((r) => [r.rawProperty ?? '', r])).keys()] : [];

  const patch = (i: number, p: Partial<ImportRow>) => setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const patchPlace = (raw: string, propertyId: string | null) => setRows((rs) => rs && rs.map((r) => ((r.rawProperty ?? '') === raw ? { ...r, propertyId } : r)));

  async function doImport() {
    if (!ready.length) return;
    setBusy(true);
    try {
      const out = await store.call(async (repo) => {
        let n = 0, p = 0;
        for (let i = 0; i < toExpenses.length; i += BATCH) n += (await repo.insertMany('expenses', toExpenses.slice(i, i + BATCH).map(toExpense))).length;
        // loyers des biens loués : paiements sur le bail, puis colonne « Réglé » recalculée
        const byLease = new Map<string, ImportRow[]>();
        for (const r of toPayments) {
          const route = routes.get(r);
          if (route?.kind === 'paiement') byLease.set(route.leaseId, [...(byLease.get(route.leaseId) ?? []), r]);
        }
        for (const [leaseId, list] of byLease) {
          list.sort((a, b) => a.date!.localeCompare(b.date!));
          p += (await repo.insertMany('payments', list.map((r) => toLeasePayment(r, leaseId)))).length;
        }
        if (byLease.size) await syncLedgerWith(repo, { leaseIds: [...byLease.keys()] });
        return { n, p };
      });
      if (out && out.n + out.p) {
        store.notify(`${out.n + out.p} ligne(s) importée(s) depuis ${source}${out.p ? ` (dont ${out.p} loyer(s) enregistré(s) en paiements du bail)` : ''}.`);
        close();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} wide title="Importer un relevé bancaire (dépenses et loyers)" onClose={close}
      footer={rows ? <>
        <Button onClick={reset}>Autre fichier</Button>
        <Button variant="primary" disabled={busy || !ready.length} onClick={() => void doImport()}>{busy ? 'Import…' : `Importer ${ready.length} ligne(s)`}</Button>
      </> : <Button onClick={close}>Fermer</Button>}>
      {!owned.length ? <NotAvailable>Ajoutez d’abord vos logements dans Mes biens : chaque ligne doit être rattachée à un bien.</NotAvailable> : !rows ? (
        <div className="import-start">
          <p>Fichier Excel (.xlsx) ou CSV avec les colonnes : <strong>{IMPORT_COLUMNS.join(' · ')}</strong>. Seules « Date » et « Montant » sont obligatoires ; les montants négatifs sont des dépenses, les positifs des recettes (catégorie Loyer). Colonne facultative « Durée d’amortissement » (en années) pour les meubles et travaux amortissables.</p>
          <div className="row">
            <label className="btn btn-primary file-btn">Choisir un fichier
              <input type="file" accept=".xlsx,.xlsm,.csv,.txt,.xls" aria-label="Fichier à importer" onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try { load(await readImportFile(f), f.name); } catch (x) { setError(x instanceof Error ? x.message : 'Fichier illisible.'); }
              }} />
            </label>
            <Button onClick={() => void downloadImportTemplate()}>Télécharger le modèle Excel</Button>
          </div>
          <div className="field field-full">
            <label htmlFor="import-paste">… ou collez les lignes copiées depuis Excel (en-têtes compris)</label>
            <textarea id="import-paste" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={IMPORT_COLUMNS.join('\t')} />
          </div>
          <Button disabled={!paste.trim()} onClick={() => load(parseDelimited(paste), 'le texte collé')}>Analyser le texte collé</Button>
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
      ) : (
        <>
          <div className="import-summary" role="status">
            <span><strong>{rows.length}</strong> ligne(s) lue(s) dans {source}</span>
            <span className="pill pill-ok">{ready.length} prête(s)</span>
            {count('incomplet') > 0 && <span className="pill pill-warn">{count('incomplet')} à compléter</span>}
            {count('signe') > 0 && <span className="pill pill-warn">{count('signe')} à vérifier</span>}
            {count('doublon') > 0 && <span className="pill pill-neutral">{count('doublon')} déjà importée(s)</span>}
            {count('deja') > 0 && <span className="pill pill-neutral">{count('deja')} loyer(s) déjà saisi(s) dans Loyers</span>}
            {dupes.size > 0 && <span className="pill pill-warn">{dupes.size} doublon(s) probable(s)</span>}
            {skipped.size > 0 && <span className="pill pill-neutral">{skipped.size} écartée(s), non importée(s)</span>}
            {toPayments.length > 0 && <span className="pill pill-ok">dont {toPayments.length} loyer(s) vers Loyers et paiements</span>}
            <span className="muted">Dépenses {money2(expenseSum)}{incomeSum > 0 ? ` · recettes ${money2(incomeSum)}` : ''}{paymentSum > 0 ? ` · loyers vers Loyers et paiements ${money2(paymentSum)}` : ''}</span>
          </div>
          {places.length > 0 && (
            <fieldset className="import-places">
              <legend>Logement de chaque adresse du fichier</legend>
              {places.map((raw) => {
                const current = rows.find((r) => (r.rawProperty ?? '') === raw)?.propertyId ?? '';
                return (
                  <label key={raw} className="inline-select">{raw || '(colonne Appartement vide)'}
                    <select value={current} onChange={(e) => patchPlace(raw, e.target.value || null)}>
                      <option value="">Choisir…</option>
                      {owned.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                  </label>
                );
              })}
            </fieldset>
          )}
          <label className="checkbox"><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /><span>Afficher seulement les lignes à compléter ou vérifier</span></label>
          <div className="dt-scroll tall">
            <table className="dt-table compact import-table">
              <thead><tr><th className="col-check"><input type="checkbox" aria-label="Importer toutes les lignes" title="Tout cocher ou décocher"
                checked={!allSkipped && skipped.size === 0} ref={(el) => { if (el) el.indeterminate = skipped.size > 0 && !allSkipped; }}
                disabled={!skippable.length} onChange={(e) => toggleAll(e.target.checked)} /></th><th>Ligne</th><th>Date</th><th>Libellé</th><th className="num">Montant</th><th>Catégorie</th><th>Logement</th><th className="col-state">État</th></tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  const st = statuses[i]!;
                  const done = st.status === 'doublon' || st.status === 'deja';
                  const off = skipped.has(i);
                  if (onlyIssues && ((st.status === 'ok' && !dupes.has(i)) || done)) return null;
                  return (
                    <tr key={r.ref + i} className={off ? 'muted row-skipped' : st.status === 'ok' ? '' : done ? 'muted' : 'row-warn'}>
                      <td className="col-check"><input type="checkbox" aria-label={`Importer la ligne ${r.line}`} checked={!done && !off} disabled={done} onChange={(e) => toggle(i, e.target.checked)} /></td>
                      <td>{r.line}</td>
                      <td>{r.date ? date(r.date) : '—'}</td>
                      <td className="wrap">{r.label || '—'}{r.notes && <small className="muted"> · {r.notes}</small>}
                        {!done && dupes.has(i) && <small className="dupe-hint">Doublon probable : {dupes.get(i)}</small>}</td>
                      <td className={`num ${r.signed !== null && r.signed > 0 ? 'pos' : ''}`}>{r.signed === null ? '—' : money2(r.signed)}</td>
                      <td>
                        <select aria-label={`Catégorie ligne ${r.line}`} value={r.category ?? ''} disabled={done || off} onChange={(e) => patch(i, { category: (e.target.value || null) as ExpenseCategory | null })}>
                          <option value="">Choisir…</option>
                          {CATEGORY_OPTIONS.map((k) => <option key={k} value={k}>{categoryLabel(k)}</option>)}
                        </select>
                      </td>
                      <td>
                        <select aria-label={`Logement ligne ${r.line}`} value={r.propertyId ?? ''} disabled={done || off} onChange={(e) => patch(i, { propertyId: e.target.value || null })}>
                          <option value="">Choisir…</option>
                          {owned.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                        </select>
                      </td>
                      <td className="col-state">{off ? <span className="pill pill-neutral">Ne pas importer</span> : <span className={`pill pill-${st.status === 'ok' ? 'ok' : done ? 'neutral' : 'warn'}`}>{st.message}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">Décochez une ligne pour ne pas l’importer (virement entre vos comptes, dépense personnelle…) : elle est ignorée et pourra être importée plus tard. Les doublons probables (ligne répétée dans le fichier, ou dépense de même montant déjà enregistrée sur le logement à 3 jours près) sont décochés d’office : recochez-les s’il s’agit bien de deux dépenses.</p>
          <Help>Chaque ligne devient une dépense payée à la date du relevé. Un loyer va dans Loyers et paiements : il devient un paiement du bail, ou n’est pas importé s’il y est déjà saisi (sans bail à sa date, créez d’abord le bail). Un relevé réimporté ne crée pas de doublon. Ajoutez ensuite, si besoin, la part récupérable (ex. taxe d’ordures ménagères) et le justificatif en modifiant la dépense.</Help>
        </>
      )}
    </Modal>
  );
}
