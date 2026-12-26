import { readSimpleEntry } from '../../ui/entryMode.tsx';
import { useMemo, useState } from 'react';
import { usePersistentState } from '../../ui/usePersistentState.ts';
import { useStore } from '../../data/store.tsx';
import type { Expense, ExpenseCategory, ExpenseNature, Insert } from '../../data/types.ts';
import { downloadBlob, stamp, toCsv, toXlsx, type ExportColumn } from '../../domain/exporting.ts';
import { date, money2, todayParis } from '../../domain/format.ts';
import { defaultNature, monthLabel, EXPENSE_CATEGORY_LABELS, EXPENSE_NATURE_LABELS, expenseTotals, isIncome, MAIN_EXPENSE_CATEGORIES, OTHER_EXPENSE_CATEGORIES } from '../../domain/rental.ts';
import { ExpenseImportDialog } from './ExpenseImport.tsx';
import { ReceiptImportDialog } from './ReceiptImport.tsx';
import { IncomeCleanupDialog } from './IncomeCleanup.tsx';
import { ExpensePie } from './ExpensePie.tsx';
import { inPeriod, PERIOD_RE, periodLabel, PeriodSelect } from './PeriodSelect.tsx';
import { breakdown, inCategory, namedCategories, othersLabels, OTHERS, type BreakdownKey } from '../../domain/expenseBreakdown.ts';
import { coveredIncomeIds, incomeDuplicates } from '../../domain/incomeOverlap.ts';
import { expenseYears, isDepreciable } from '../../domain/fiscal.ts';
import { round2 } from '../../domain/simulator.ts';
import { expenseYear, lateStatus } from '../../domain/regularisation.ts';
import { LATE_REQUIRED, LateChoice, useLate, type LateAnswer } from '../../ui/LateChoice.tsx';
import { href } from '../../ui/router.ts';
import { DataTable, type Column } from '../../ui/DataTable.tsx';
import { GridEditor, type GridColumn } from '../../ui/GridEditor.tsx';
import { expenseDuplicates, findDuplicates, sameExpense } from '../../domain/duplicates.ts';
import { Button, EmptyState, Help, MobileFold, Modal, NumberInput, PageHeader, Select, TextArea, TextInput, useConfirm, useNarrow, ExportMenu } from '../../ui/components.tsx';
import { checkFile, openDocument, useUpload } from './Documents.tsx';
import { readReceiptFile } from './receiptRead.ts';
import { matchProperty } from '../../../supabase/functions/_shared/receipt.ts';

const CATS = [...MAIN_EXPENSE_CATEGORIES, ...OTHER_EXPENSE_CATEGORIES].map((k) => [k, EXPENSE_CATEGORY_LABELS[k]] as [ExpenseCategory, string]);
/** Ancienne recette « Loyer » : catégorie gardée pour l'afficher, plus proposée à la saisie (loyers dans Loyers et paiements). */
const LEGACY_LOYER: [ExpenseCategory, string] = ['loyer', 'Loyer (ancienne recette, à saisir dans Loyers et paiements)'];
const NATURES = Object.entries(EXPENSE_NATURE_LABELS) as [ExpenseNature, string][];
const NATURE_HINT: Record<ExpenseNature, string> = {
  charge: 'Dépense courante de l’année (entretien, taxe, assurance, intérêts…).',
  immobilisation: 'Dépense durable qui augmente la valeur du bien (amélioration, mobilier) ; son traitement fiscal dépend du régime.',
  remboursement_capital: 'Part de capital d’une échéance de prêt : sortie de trésorerie, jamais une charge.',
  tresorerie: 'Mouvement de trésorerie sans incidence sur le résultat (avance, dépôt…).',
};

export function ExpensesPage({ propertyId }: { propertyId?: string }) {
  const store = useStore();
  const { data } = store;
  const { ask, dialog } = useConfirm();
  const late = useLate();
  const toFix = data.expenses.filter((e) => lateStatus(e, late.inputs) === 'a_regulariser');
  const [edit, setEdit] = useState<Expense | 'new' | null>(() => (!propertyId && new URLSearchParams(location.hash.split('?')[1] ?? '').get('ajout') === 'depense' ? 'new' : null));
  // ?ajout=releve (barre du haut, tableau de bord) : ouvre directement l'import du relevé bancaire
  const [importing, setImporting] = useState(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('ajout') === 'releve');
  // ?ajout=justificatif : ouvre directement le scan des tickets et factures
  const [scanning, setScanning] = useState(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('ajout') === 'justificatif');
  // filtres de l'écran Dépenses retrouvés au prochain passage (pas dans la fiche d'un bien)
  const narrow = useNarrow();
  const remember = propertyId ? null : 'depenses';
  const str = (v: unknown) => typeof v === 'string';
  const [property, setProperty] = usePersistentState<string>(remember && `${remember}-bien`, propertyId ?? '', str, !propertyId && /[?&]mois=\d{4}-\d{2}/.test(location.hash) ? '' : undefined);
  // ?mois=AAAA-MM (clic sur le graphique du tableau de bord) : dépenses payées de ce mois, tous biens, toutes catégories
  const askedMonth = propertyId ? null : new URLSearchParams(location.hash.split('?')[1] ?? '').get('mois');
  const fromChart = !!askedMonth && /^\d{4}-\d{2}$/.test(askedMonth);
  // Période (comme Loyers et paiements) ; ancien filtre « Année » (AAAA) repris en « annee:AAAA »
  const [storedPeriod, setPeriod] = usePersistentState<string>(remember && `${remember}-annee`, `annee:${todayParis().slice(0, 4)}`, (v) => typeof v === 'string' && (PERIOD_RE.test(v) || /^\d{4}$/.test(v)), fromChart ? askedMonth! : undefined);
  const period = /^\d{4}$/.test(storedPeriod) ? `annee:${storedPeriod}` : storedPeriod;
  const today = todayParis();
  const inPer = (e: Expense) => inPeriod(e.expense_date.slice(0, 7), period, today);
  const [status, setStatus] = usePersistentState<'' | 'paye' | 'a_payer' | 'doublons'>(remember && `${remember}-statut`, '', str, fromChart ? 'paye' : undefined);
  const [category, setCategory] = usePersistentState<'' | BreakdownKey>(remember && `${remember}-categorie`, '', str, fromChart ? '' : undefined);
  const [grid, setGrid] = useState(false);
  const dups = useMemo(() => expenseDuplicates(data.expenses), [data.expenses]);
  // recettes de relevé déjà saisies en paiements sur le bail : affichées, non additionnées (ANO-013)
  const covered = useMemo(() => coveredIncomeIds(data.expenses, data.leases, data.payments), [data.expenses, data.leases, data.payments]);
  const incomeDups = useMemo(() => incomeDuplicates(data.expenses, data.leases, data.payments), [data.expenses, data.leases, data.payments]);
  const [cleanup, setCleanup] = useState(false);
  const titles = new Map(data.properties.map((p) => [p.id, p.title]));
  const owned = data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif');
  const months = useMemo(() => [...new Set([todayParis().slice(0, 7), ...data.expenses.map((e) => e.expense_date.slice(0, 7))])].sort().reverse(), [data.expenses]);
  const hasLegacyRent = data.expenses.some(isIncome);
  const catFilter = hasLegacyRent ? [...CATS, LEGACY_LOYER] : CATS;
  // parts du camembert : catégories et couleurs fixées sur toutes les dépenses ; parts selon les autres filtres
  const named = useMemo(() => namedCategories(data.expenses), [data.expenses]);
  const base = data.expenses.filter((e) => (!property || e.property_id === property) && inPer(e)
    && (!status || (status === 'doublons' ? dups.ids.has(e.id) : e.payment_status === status)));
  const slices = breakdown(base, named);
  const othersHint = othersLabels(base, named).join(', ');
  const rows = base.filter((e) => inCategory(e, category, named));
  const extraShown = dups.extra.filter((e) => (!property || e.property_id === property) && inPer(e));
  const t = expenseTotals(rows, covered);

  const columns: Column<Expense>[] = [
    { id: 'date', label: 'Date', value: (e) => e.expense_date, kind: 'date', render: (e) => date(e.expense_date), primary: true },
    { id: 'property', label: 'Bien', value: (e) => titles.get(e.property_id) ?? '—', mobile: true, summary: true },
    { id: 'category', label: 'Catégorie', value: (e) => EXPENSE_CATEGORY_LABELS[e.category], mobile: true },
    { id: 'nature', label: 'Nature', value: (e) => EXPENSE_NATURE_LABELS[e.nature] },
    { id: 'amort', label: 'Amortissement', value: (e) => (isDepreciable(e) ? expenseYears(e, data.settings?.tax_inputs?.params?.[e.property_id] ?? {}) : null),
      render: (e) => (isDepreciable(e) ? `${String(expenseYears(e, data.settings?.tax_inputs?.params?.[e.property_id] ?? {})).replace('.', ',')} ans${e.amortization_years ? '' : ' (défaut)'}` : '—'), defaultHidden: false },
    { id: 'late', label: 'Déclaration', value: (e) => (lateStatus(e, late.inputs) === 'a_regulariser' ? `à régulariser ${expenseYear(e)}` : null), mobile: true,
      render: (e) => (lateStatus(e, late.inputs) === 'a_regulariser' ? <a className="pill pill-warn" href={href('/declaration')} title="Oubliée d’une année déjà déclarée : hors des calculs jusqu’à la rectification">à régulariser {expenseYear(e)}</a> : '') },
    { id: 'supplier', label: 'Fournisseur', value: (e) => e.supplier },
    { id: 'label', label: 'Libellé', value: (e) => e.label, defaultHidden: true },
    { id: 'dup', label: 'Doublon', value: (e) => (dups.ids.has(e.id) ? 'doublon possible' : null), mobile: true,
      render: (e) => (dups.ids.has(e.id) ? <span className="pill pill-warn dup-flag" title="Même bien, même montant, même date (ou même catégorie à quelques jours)">doublon possible</span> : '') },
    { id: 'amount', label: 'Montant', value: (e) => (isIncome(e) ? e.amount : -e.amount), kind: 'money', align: 'right', mobile: true, summary: true,
      render: (e) => (!isIncome(e) ? money2(e.amount) : covered.has(e.id)
        ? <span className="muted counted-elsewhere" title="Déjà comptée dans Loyers et paiements : non additionnée">+{money2(e.amount)} <span className="pill pill-neutral">déjà dans les loyers</span></span>
        : <span className="pos">+{money2(e.amount)}</span>) },
    { id: 'account', label: 'Compte', value: (e) => e.account ?? null, defaultHidden: true },
    { id: 'recoverable', label: 'Récupérable', value: (e) => e.recoverable_amount, kind: 'money', align: 'right', render: (e) => (e.recoverable_amount ? money2(e.recoverable_amount) : '—') },
    { id: 'status', label: 'Paiement', value: (e) => (e.payment_status === 'paye' ? `Payée le ${date(e.paid_on)}` : 'À payer'),
      render: (e) => (e.payment_status === 'paye' ? <span className="muted">payée le {date(e.paid_on)}</span> : <span className="pill pill-warn">à payer</span>), mobile: true },
    { id: 'delete', label: 'Supprimer', value: () => null, sortable: false, align: 'right',
      render: (e) => <button type="button" className="icon-btn row-delete" aria-label={`Supprimer la dépense du ${date(e.expense_date)} (${money2(e.amount)})`} title="Supprimer" onClick={() => void del([e])}>🗑</button> },
    { id: 'proof', label: 'Justificatif', value: (e) => (e.document_id ? 'oui' : null), sortable: false,
      render: (e) => { const d = data.documents.find((x) => x.id === e.document_id); return d ? <button type="button" className="link" onClick={() => void openDocument(store.repo, d).catch((x: Error) => store.notify(x.message, 'error'))}>Voir</button> : '—'; } },
  ];
  /** Suppression : immédiate pour une ligne, confirmée pour plusieurs ; « Annuler » rétablit les lignes pendant 10 secondes. */
  async function del(list: Expense[]) {
    if (list.length > 1 && !(await ask('Supprimer les dépenses', `${list.length} lignes seront supprimées. Les justificatifs restent dans Documents.`, 'Supprimer'))) return false;
    const gone: Expense[] = [];
    for (const e of list) if (await store.remove('expenses', e.id)) gone.push(e);
    if (!gone.length) return false;
    const restore = () => void store.createMany('expenses', gone.map(({ user_id: _u, version: _v, created_at: _c, updated_at: _m, ...rest }) => rest))
      .then((r) => { if (r) store.notify(gone.length > 1 ? `${gone.length} lignes rétablies.` : 'Dépense rétablie.'); });
    store.notify(gone.length > 1 ? `${gone.length} lignes supprimées.` : `Dépense de ${money2(gone[0]!.amount)} du ${date(gone[0]!.expense_date)} supprimée.`, 'ok', { label: 'Annuler', run: restore });
    return true;
  }
  const gridCols: GridColumn<Expense>[] = [
    { id: 'expense_date', label: 'Date', type: 'date', get: (e) => e.expense_date, validate: (x) => (x ? null : 'Date obligatoire') },
    { id: 'property_id', label: 'Bien', type: 'select', options: owned.map((p) => [p.id, p.title] as const), get: (e) => e.property_id },
    { id: 'category', label: 'Catégorie', type: 'select', options: rows.some(isIncome) ? [...CATS, LEGACY_LOYER] : CATS, get: (e) => e.category },
    { id: 'label', label: 'Libellé', type: 'text', get: (e) => e.label, width: '10rem', validate: (x) => (String(x ?? '').length > 300 ? '300 caractères au plus' : null) },
    { id: 'supplier', label: 'Fournisseur', type: 'text', get: (e) => e.supplier, validate: (x) => (String(x ?? '').length > 200 ? '200 caractères au plus' : null) },
    { id: 'amount', label: 'Montant', type: 'money', get: (e) => e.amount, validate: (x) => (x === null || !((x as number) > 0) ? 'Montant positif' : null) },
    { id: 'recoverable_amount', label: 'Récupérable', type: 'money', get: (e) => e.recoverable_amount,
      validate: (x, _e, all) => { const r = (x as number | null) ?? 0; return r < 0 || r > Number(all.amount ?? 0) ? 'Entre 0 et le montant' : null; } },
    { id: 'payment_status', label: 'Paiement', type: 'select', options: [['paye', 'Payée'], ['a_payer', 'À payer']] as const, get: (e) => e.payment_status },
    { id: 'paid_on', label: 'Payée le', type: 'date', get: (e) => e.paid_on, validate: (x, _e, all) => (all.payment_status === 'paye' && !x ? 'Date de paiement' : null) },
  ];
  async function saveGrid(changes: { row: Expense; values: Record<string, string | number | null> }[]) {
    let n = 0;
    for (const { row, values } of changes) {
      const patch: Partial<Expense> = { ...(values as Partial<Expense>) };
      if ('amount' in values) patch.amount = round2(Number(values.amount));
      if ('recoverable_amount' in values) patch.recoverable_amount = round2(Number(values.recoverable_amount ?? 0));
      // nouvelle catégorie : la nature suit, sauf si elle avait été choisie à la main
      if (values.category && row.nature === defaultNature(row.category)) patch.nature = defaultNature(values.category as ExpenseCategory);
      if ((patch.payment_status ?? row.payment_status) === 'a_payer') patch.paid_on = null;
      // payée le jour même : la date de paiement suit la date modifiée
      else if (patch.expense_date && !('paid_on' in values) && row.paid_on === row.expense_date) patch.paid_on = patch.expense_date;
      else if (!(patch.paid_on ?? row.paid_on)) patch.paid_on = (patch.expense_date ?? row.expense_date);
      if (await store.update('expenses', row, patch, `La dépense du ${date(row.expense_date)}`)) n++;
    }
    if (n) store.notify(`${n} ligne${n > 1 ? 's' : ''} modifiée${n > 1 ? 's' : ''}.`);
    return n;
  }
  const exportCols: ExportColumn<Expense>[] = columns.filter((c) => c.id !== 'proof' && c.id !== 'delete').map((c) => ({ label: c.label, value: c.value, kind: c.kind }));
  const exp = async (f: 'xlsx' | 'csv') => {
    const name = `immo-zen-depenses-${(period.replace('annee:', '') || 'toutes').replace(/\s/g, '-')}-${stamp()}`;
    if (f === 'csv') downloadBlob(new Blob([toCsv(exportCols, rows)], { type: 'text/csv;charset=utf-8' }), `${name}.csv`);
    else downloadBlob(await toXlsx([{ name: 'Dépenses', columns: exportCols, rows }]), `${name}.xlsx`);
  };
  async function duplicate(e: Expense) {
    const { id: _i, user_id: _u, version: _v, created_at: _c, updated_at: _up, import_ref: _r, document_id: _d, ...rest } = e;
    const copy = await store.create('expenses', { ...rest, document_id: null, import_ref: null });
    if (copy && (lateStatus(e, late.inputs) !== 'a_regulariser' || await late.mark([copy]))) store.notify('Ligne dupliquée.');
  }

  return (
    <>
      <PageHeader title="Dépenses" subtitle="Dépenses par bien, avec justificatif, part récupérable et nature (charge, immobilisation, capital, trésorerie)."
        actions={<>
          <Button disabled={!owned.length} onClick={() => setScanning(true)} title="Photo d’un ticket de caisse ou factures (PDF, photos), plusieurs à la fois : une ligne de dépense par document">Scanner un ticket ou une facture</Button>
          {owned.length > 0 && <Button onClick={() => setImporting(true)} title="Dépenses et loyers du même relevé, en une fois">Importer un relevé (Excel, CSV)</Button>}
          <Button variant="primary" disabled={!owned.length} title={owned.length ? undefined : 'Ajoutez d’abord un bien dans Mes biens'} onClick={() => setEdit('new')}>Ajouter une dépense</Button>
        </>} />
      <div className="figures">
        <div className="figure"><span className="figure-label">Total {periodLabel(period)}</span><span className="figure-value">{money2(t.total)}</span><span className="figure-hint">dont à payer {money2(t.toPay)}</span></div>
        <div className="figure"><span className="figure-label">Charges</span><span className="figure-value">{money2(t.byNature.charge)}</span><span className="figure-hint">récupérables {money2(t.recoverable)}</span></div>
        <div className="figure"><span className="figure-label">Immobilisations</span><span className="figure-value">{money2(t.byNature.immobilisation)}</span></div>
        <div className="figure"><span className="figure-label">Capital et trésorerie</span><span className="figure-value">{money2(round2(t.byNature.remboursement_capital + t.byNature.tresorerie))}</span><span className="figure-hint">hors charges</span></div>
        {(t.income > 0 || t.incomeCovered > 0) && <div className="figure"><span className="figure-label">Recettes importées</span><span className="figure-value pos">{money2(t.income)}</span>
          <span className="figure-hint">{t.incomeCovered > 0 ? `hors ${money2(t.incomeCovered)} déjà dans les loyers` : 'catégorie Loyer, hors dépenses'}</span></div>}
      </div>
      {!grid && slices.length > 1 && <MobileFold title="Répartition par catégorie"><ExpensePie slices={slices} selected={category} othersHint={othersHint} onSelect={setCategory} /></MobileFold>}
      {/* sur téléphone, l'ajout passe par « Ajouter une dépense » ou le bouton + */}
      {owned.length > 0 && !narrow && <QuickAdd owned={owned} defaultProperty={property || propertyId || (owned.length === 1 ? owned[0]!.id : '')} />}
      {incomeDups.length > 0 && !grid && (
        <p className="note note-info income-dup-note">{incomeDups.length} recette{incomeDups.length > 1 ? 's' : ''} importée{incomeDups.length > 1 ? 's' : ''} d’un relevé {incomeDups.length > 1 ? 'sont' : 'est'} aussi saisie{incomeDups.length > 1 ? 's' : ''} en paiement{incomeDups.length > 1 ? 's' : ''} sur le bail : elles ne sont comptées qu’une fois, depuis Loyers et paiements.{' '}
          <button type="button" className="link" onClick={() => setCleanup(true)}>Voir et nettoyer ces doublons</button></p>
      )}
      {toFix.length > 0 && !grid && (
        <p className="note note-warn">{toFix.length} dépense{toFix.length > 1 ? 's' : ''} oubliée{toFix.length > 1 ? 's' : ''} d’une année déjà déclarée ({money2(round2(toFix.reduce((a, e) => a + e.amount, 0)))}), hors de la déclaration pour l’instant.{' '}
          <a href={href('/declaration')}>Régulariser</a></p>
      )}
      {extraShown.length > 0 && !grid && status !== 'doublons' && (
        <p className="note note-warn">{extraShown.length} ligne{extraShown.length > 1 ? 's semblent' : ' semble'} en double (même bien, même montant, même date ou même catégorie à quelques jours).{' '}
          <button type="button" className="link" onClick={() => setStatus('doublons')}>Afficher les doublons</button>{' · '}
          <button type="button" className="link" onClick={() => void del(extraShown)}>Supprimer les doublons (garder la première ligne)</button></p>
      )}
      {grid ? (
        <GridEditor rows={[...rows].sort((a, b) => b.expense_date.localeCompare(a.expense_date))} columns={gridCols} rowKey={(e) => e.id}
          rowLabel={(e) => `dépense du ${date(e.expense_date)}`}
          flag={(e) => (dups.ids.has(e.id) ? <span className="pill pill-warn dup-flag">doublon possible</span> : null)}
          note="Lignes affichées selon les filtres (bien, période, catégorie, paiement). La nature suit la catégorie, sauf si vous l’aviez choisie à la main ; justificatifs, notes et amortissement se modifient dans la fiche."
          onSave={saveGrid} onClose={() => setGrid(false)} />
      ) : (
      <DataTable id="depenses" rows={rows} columns={columns} rowKey={(e) => e.id} initialSort={{ id: 'date', dir: 'desc' }} onOpen={(e) => setEdit(e)}
        toolbar={<>
          <label className="inline-select">Bien<select value={property} onChange={(e) => setProperty(e.target.value)}><option value="">Tous</option>{owned.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
          <PeriodSelect value={period} onChange={setPeriod} months={months} />
          <label className="inline-select">Catégorie<select value={category} onChange={(e) => setCategory(e.target.value as '' | BreakdownKey)}><option value="">Toutes</option>{catFilter.map(([k, l]) => <option key={k} value={k}>{k === 'loyer' ? 'Loyer (anciennes recettes)' : l}</option>)}{slices.some((s) => s.key === OTHERS) && <option value={OTHERS}>Autres (regroupées)</option>}</select></label>
          <label className="inline-select">Afficher<select value={status} onChange={(e) => setStatus(e.target.value as '' | 'paye' | 'a_payer' | 'doublons')}><option value="">Toutes</option><option value="paye">Payées</option><option value="a_payer">À payer</option><option value="doublons">Doublons possibles ({dups.ids.size})</option></select></label>
          <Button size="sm" className="desktop-only" onClick={() => setGrid(true)} disabled={!rows.length}>Modifier en grille</Button>
        </>}
        rowActions={(e) => [
          { label: 'Modifier', onSelect: () => setEdit(e) },
          ...(e.payment_status === 'a_payer' ? [{ label: 'Marquer payée aujourd’hui', onSelect: () => void store.update('expenses', e, { payment_status: 'paye', paid_on: todayParis() }, 'La dépense') }] : []),
          ...(lateStatus(e, late.inputs) === 'a_regulariser'
            ? [{ label: `Déjà dans la déclaration ${expenseYear(e)}`, onSelect: () => void late.unmark([e.id]) }]
            : !lateStatus(e, late.inputs) && late.question(e) ? [{ label: `Oubliée de la déclaration ${expenseYear(e)}`, onSelect: () => void late.mark([e]) }] : []),
          { label: 'Dupliquer', onSelect: () => void duplicate(e) },
          { label: 'Supprimer', danger: true, onSelect: () => void del([e]) },
        ]}
        bulkActions={(sel, clear) => {
          const forgotten = sel.filter((e) => !lateStatus(e, late.inputs) && late.question(e));
          return <>
            {forgotten.length > 0 && <Button size="sm" onClick={async () => { if (await late.mark(forgotten)) clear(); }}>Oubliées de la déclaration ({forgotten.length})</Button>}
            <Button size="sm" variant="danger" onClick={async () => { if (await del(sel)) clear(); }}>Supprimer ({sel.length})</Button>
          </>;
        }}
        empty={<EmptyState title="Aucune dépense" action={owned.length > 0 && <Button variant="primary" onClick={() => setEdit('new')}>Ajouter une dépense</Button>}>
          {owned.length ? 'Copropriété, taxe foncière, assurances, intérêts, travaux, mobilier, entretien, gestion…' : <>Ajoutez d’abord un bien dans <a href="#/biens">Mes biens</a>.</>}
        </EmptyState>} />
      )}
      <ExportMenu items={[['Excel (.xlsx)', () => void exp('xlsx')], ['CSV', () => void exp('csv')]]} />
      <Help>La nature d’une dépense sert au suivi ; elle ne vaut pas qualification fiscale. Faites valider les cas particuliers (travaux, mobilier) par un professionnel.</Help>
      <ExpenseDialog expense={edit} onClose={() => setEdit(null)} propertyId={property || propertyId} />
      <ExpenseImportDialog open={importing} onClose={() => setImporting(false)} />
      <ReceiptImportDialog open={scanning} onClose={() => setScanning(false)} propertyId={property || propertyId} />
      <IncomeCleanupDialog open={cleanup} items={incomeDups} titles={titles} onClose={() => setCleanup(false)} />
      {dialog}
    </>
  );
}

export function ExpenseDialog({ expense, onClose, propertyId }: { expense: Expense | 'new' | null; onClose: () => void; propertyId?: string }) {
  const store = useStore();
  const upload = useUpload();
  const existing = expense && expense !== 'new' ? expense : null;
  const owned = store.data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif');
  const blank = (): Insert<Expense> => ({ property_id: propertyId ?? (owned.length === 1 ? owned[0]!.id : ''), expense_date: todayParis(), amount: undefined, category: 'copropriete', nature: 'charge', recoverable_amount: 0, payment_status: 'paye', paid_on: todayParis(), supplier: '', label: '' });
  const [d, setD] = useState<Insert<Expense>>(blank);
  const [key, setKey] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dups, setDups] = useState<Expense[] | null>(null);
  const [reading, setReading] = useState(false);
  const late = useLate();
  const [answer, setAnswer] = useState<LateAnswer | null>(null);
  const k = existing?.id ?? (expense === 'new' ? 'new' : null);
  if (k !== key) { setKey(k); setD(existing ? { ...existing } : blank()); setFile(null); setErr(null); setDups(null); setAnswer(existing && lateStatus(existing, late.inputs) === 'a_regulariser' ? 'oubliee' : null); }
  const status = existing ? lateStatus(existing, late.inputs) : null;
  const asked = d.category && d.expense_date && d.property_id ? late.question({ property_id: d.property_id, category: d.category, expense_date: d.expense_date, payment_status: d.payment_status ?? 'paye', paid_on: d.paid_on ?? null }) : null;
  // déjà classée, ou enregistrée avant cette année-là : la question ne se repose que si l'année change
  const lateYear = asked && !(existing && status !== 'a_regulariser' && expenseYear(existing) === asked) ? asked : null;

  /** Montant, date, fournisseur et catégorie lus sur le justificatif choisi (nouvelle dépense) ; les champs restent modifiables. */
  async function fillFromFile(f: File) {
    setReading(true); setErr(null);
    try {
      const res = await readReceiptFile(f, store.repo.mode === 'demo' ? null : store.repo.platform.readReceipt.bind(store.repo.platform));
      const r = res.receipt;
      setFile(res.file);
      const prop = matchProperty(r.address, owned);
      setD((x) => ({ ...x,
        ...(prop ? { property_id: prop } : {}),
        ...(r.date ? { expense_date: r.date, paid_on: r.paid === false ? null : r.date } : {}),
        ...(r.amount !== null && !x.amount ? { amount: r.amount } : {}),
        ...(r.category ? { category: r.category, nature: defaultNature(r.category) } : {}),
        ...(r.supplier && !x.supplier ? { supplier: r.supplier } : {}),
        ...(r.label && !x.label ? { label: r.label } : {}),
        ...(r.paid === false ? { payment_status: 'a_payer' as const, paid_on: null } : {}),
      }));
      if (res.how === 'manuel') setErr(res.note ?? 'Justificatif non lu : complétez la saisie.');
      else store.notify('Saisie préremplie depuis le justificatif : vérifiez-la avant d’enregistrer.');
    } finally { setReading(false); }
  }
  const set = <K extends keyof Expense>(f: K, v: Expense[K] | null | undefined) => { setDups(null); setD((x) => ({ ...x, [f]: v })); };

  async function save() {
    setErr(null);
    if (!d.property_id) return setErr('Choisissez le bien.');
    if (!d.expense_date) return setErr('Indiquez la date.');
    if (!(d.amount && d.amount > 0)) return setErr('Indiquez un montant positif.');
    if ((d.recoverable_amount ?? 0) < 0 || (d.recoverable_amount ?? 0) > d.amount) return setErr('La part récupérable doit être comprise entre 0 et le montant.');
    if (d.amortization_years != null && !(d.amortization_years > 0 && d.amortization_years <= 50)) return setErr('Durée d’amortissement entre 1 et 50 ans.');
    if (d.payment_status === 'paye' && !d.paid_on) return setErr('Indiquez la date de paiement.');
    if (lateYear && !answer) return setErr(LATE_REQUIRED);
    if (!dups) {
      const same = findDuplicates({ id: existing?.id, property_id: d.property_id, amount: round2(d.amount), expense_date: d.expense_date, category: d.category!, label: d.label ?? null, supplier: d.supplier ?? null }, store.data.expenses, sameExpense);
      if (same.length) { setDups(same); return; }
    }
    setBusy(true);
    try {
      let documentId = d.document_id ?? null;
      if (file) {
        const doc = await upload(file, { title: `Justificatif – ${d.supplier || EXPENSE_CATEGORY_LABELS[d.category!]} ${date(d.expense_date)}`, category: 'facture', property_id: d.property_id });
        if (!doc) return;
        documentId = doc.id;
      }
      const { id: _i, user_id: _u, version: _v, created_at: _c, updated_at: _up, ...rest } = d as Partial<Expense>;
      if (rest.amortization_years == null) delete rest.amortization_years; // compatibilité avant migration
      const payload: Insert<Expense> = { ...rest, amount: round2(d.amount), recoverable_amount: round2(d.recoverable_amount ?? 0), supplier: d.supplier?.trim() || null, label: d.label?.trim() || null,
        paid_on: d.payment_status === 'paye' ? d.paid_on : null, document_id: documentId };
      const row = existing ? await store.update('expenses', existing, payload, 'La dépense') : await store.create('expenses', payload);
      if (!row) return;
      if (lateYear && answer === 'oubliee') await late.mark([row]);
      else if (status === 'a_regulariser') await late.unmark([row.id]);
      store.notify(lateYear && answer === 'oubliee' ? `Dépense enregistrée, à régulariser dans la déclaration ${lateYear}.` : 'Dépense enregistrée.');
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={!!expense} wide title={existing ? 'Modifier la dépense' : 'Ajouter une dépense'} onClose={onClose}
      footer={<><Button onClick={onClose}>Annuler</Button><Button variant="primary" disabled={busy || reading} onClick={() => void save()}>{busy ? 'Enregistrement…' : dups ? 'Enregistrer quand même' : 'Enregistrer'}</Button></>}>
      <div className="receipt-first">
        <label htmlFor="exp-file"><strong>{existing ? `Justificatif ${d.document_id && !file ? '(déjà joint, remplacer ?)' : ''}` : 'Photo ou PDF du justificatif'}</strong></label>
        <input id="exp-file" type="file" accept="application/pdf,image/*,.heic" onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            const m = f ? checkFile(f) : null;
            setErr(m);
            setFile(f && !m ? f : null);
            if (f && !m && !existing) void fillFromFile(f);
          }} />
          <small className="muted">{reading ? 'Lecture du justificatif…' : existing ? 'Enregistré dans Documents (catégorie Facture), 20 Mo maximum.' : 'Photo ou PDF : montant, date et fournisseur sont lus pour préremplir la saisie. Enregistré dans Documents (catégorie Facture), 20 Mo maximum.'}</small>
      </div>
      <div className="grid">
        <NumberInput label={d.category === 'loyer' ? 'Montant reçu' : 'Montant TTC'} suffix="€" value={d.amount ?? null} onChange={(v) => set('amount', v ?? undefined)} />
        <TextInput label="Date" type="date" value={d.expense_date} onChange={(v) => { setDups(null); if (v.slice(0, 4) !== d.expense_date?.slice(0, 4)) setAnswer(null); setD((x) => ({ ...x, expense_date: v, ...(x.payment_status === 'paye' && x.paid_on === x.expense_date ? { paid_on: v } : {}) })); }} />
        <Select label="Bien" value={d.property_id || null} onChange={(v) => set('property_id', v ?? '')} allowEmpty="Choisir…" options={owned.map((p) => [p.id, p.title] as const)} />
        <Select label="Catégorie" value={d.category!} onChange={(v) => setD((x) => ({ ...x, category: v ?? 'autre', nature: existing ? x.nature : defaultNature(v ?? 'autre') }))} options={existing?.category === 'loyer' ? [...CATS, LEGACY_LOYER] : CATS} />
      </div>
      <details className="more-fields" key={k ?? 'aucune'} open={!!existing || !readSimpleEntry() || undefined}>
        <summary>Plus de détails <span className="muted small">fournisseur, nature, part récupérable, paiement, notes</span></summary>
        <div className="grid">
          <TextInput label="Fournisseur" value={d.supplier} onChange={(v) => set('supplier', v)} maxLength={200} />
          <TextInput label="Libellé" value={d.label} onChange={(v) => set('label', v)} maxLength={300} />
          <Select label="Nature" value={d.nature!} onChange={(v) => set('nature', v ?? 'charge')} options={NATURES} hint={NATURE_HINT[d.nature!]} />
          <NumberInput label="Part récupérable sur le locataire" suffix="€" value={d.recoverable_amount ?? 0} onChange={(v) => set('recoverable_amount', v ?? 0)} />
          {(d.nature === 'immobilisation' || d.category === 'mobilier' || d.category === 'entretien_amortissable' || (d.amortization_years ?? 0) > 0) && (
          <NumberInput label="Durée d’amortissement" suffix="ans" value={d.amortization_years ?? null} onChange={(v) => set('amortization_years', v)}
            hint={`Vide : durée par défaut (${d.category === 'mobilier' ? 'meubles 7 ans' : 'travaux 10 ans'}, réglable dans la déclaration fiscale). Les amortissements de l’année s’ajoutent à la déclaration (LMNP au réel).`} />
        )}
          <Select label="Statut" value={d.payment_status!} onChange={(v) => set('payment_status', v ?? 'paye')} options={[['paye', 'Payée'], ['a_payer', 'À payer']] as const} />
          {d.payment_status === 'paye' && <TextInput label="Payée le" type="date" value={d.paid_on} onChange={(v) => set('paid_on', v || null)} />}
          <TextArea label="Notes" value={d.notes} onChange={(v) => set('notes', v || null)} rows={2} />
        </div>
      </details>
      {lateYear && <LateChoice year={lateYear} value={answer} onChange={(v) => { setErr(null); setAnswer(v); }} />}
      {dups && <DupWarning dups={dups} titles={new Map(store.data.properties.map((p) => [p.id, p.title]))} />}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Modal>
  );
}

/** Ajout d'une ligne en une fois, sans ouvrir de fenêtre : date, bien, catégorie, libellé, montant. */
function QuickAdd({ owned, defaultProperty }: { owned: { id: string; title: string }[]; defaultProperty: string }) {
  const store = useStore();
  const today = todayParis();
  const [d, setD] = useState({ property_id: defaultProperty, expense_date: today, category: 'copropriete' as ExpenseCategory, label: '', amount: '' });
  const [busy, setBusy] = useState(false);
  const [dups, setDups] = useState<Expense[] | null>(null);
  const late = useLate();
  const [answer, setAnswer] = useState<LateAnswer | null>(null);
  const [asking, setAsking] = useState(false);
  const lateYear = d.property_id && d.expense_date ? late.question({ ...d, payment_status: 'paye', paid_on: d.expense_date }) : null;
  const amount = Number(d.amount.replace(/\s/g, '').replace(',', '.'));
  const ok = d.property_id && d.expense_date && Number.isFinite(amount) && amount > 0;
  async function add() {
    if (!ok) { store.notify('Indiquez le bien, la date et un montant positif.', 'error'); return; }
    if (lateYear && !answer) { setAsking(true); return; }
    if (!dups) {
      const same = findDuplicates({ property_id: d.property_id, amount: round2(amount), expense_date: d.expense_date, category: d.category, label: d.label.trim() || null, supplier: null }, store.data.expenses, sameExpense);
      if (same.length) { setDups(same); return; }
    }
    setBusy(true);
    try {
      const row = await store.create('expenses', { property_id: d.property_id, expense_date: d.expense_date, category: d.category, nature: defaultNature(d.category),
        label: d.label.trim() || null, amount: round2(amount), recoverable_amount: 0, payment_status: 'paye', paid_on: d.expense_date, supplier: null });
      if (row) {
        if (lateYear && answer === 'oubliee') await late.mark([row]);
        store.notify(lateYear && answer === 'oubliee' ? `Ligne ajoutée, à régulariser dans la déclaration ${lateYear}.` : 'Ligne ajoutée.');
        setD((x) => ({ ...x, label: '', amount: '' })); setDups(null);
      }
    } finally { setBusy(false); }
  }
  const upd = (patch: Partial<typeof d>) => { setDups(null); if (patch.expense_date !== undefined && patch.expense_date.slice(0, 4) !== d.expense_date.slice(0, 4)) { setAnswer(null); setAsking(false); } setD({ ...d, ...patch }); };
  return (
    <>
    <form className="quick-add" onSubmit={(e) => { e.preventDefault(); void add(); }} aria-label="Ajout rapide d’une dépense">
      <input type="date" aria-label="Date" value={d.expense_date} onChange={(e) => upd({ expense_date: e.target.value })} />
      <select aria-label="Bien" value={d.property_id} onChange={(e) => upd({ property_id: e.target.value })}>
        <option value="">Bien…</option>{owned.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
      </select>
      <select aria-label="Catégorie" value={d.category} onChange={(e) => upd({ category: e.target.value as ExpenseCategory })}>
        {CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <input aria-label="Libellé" placeholder="Libellé" maxLength={300} value={d.label} onChange={(e) => upd({ label: e.target.value })} />
      <input aria-label="Montant" placeholder="Montant €" inputMode="decimal" value={d.amount} onChange={(e) => upd({ amount: e.target.value })} />
      <Button type="submit" variant="primary" disabled={busy}>{dups ? 'Ajouter quand même' : '+ Ajouter'}</Button>
    </form>
    {asking && lateYear && <LateChoice year={lateYear} value={answer} onChange={setAnswer}><p className="small">Choisissez, puis cliquez de nouveau sur « + Ajouter ».</p></LateChoice>}
    {dups && <DupWarning dups={dups} titles={new Map(owned.map((p) => [p.id, p.title]))} onCancel={() => setDups(null)} />}
    </>
  );
}

function DupWarning({ dups, titles, onCancel }: { dups: Expense[]; titles: Map<string, string>; onCancel?: () => void }) {
  return (
    <div className="note note-warn" role="alert">
      <strong>Doublon probable.</strong> {dups.length > 1 ? 'Des lignes semblables existent déjà' : 'Une ligne semblable existe déjà'} :
      <ul>{dups.slice(0, 5).map((e) => <li key={e.id}>{date(e.expense_date)} · {titles.get(e.property_id) ?? '—'} · {EXPENSE_CATEGORY_LABELS[e.category]}{e.label ? ` · ${e.label}` : ''} · {money2(e.amount)}</li>)}</ul>
      S’il s’agit bien d’une autre dépense, enregistrez quand même{onCancel ? <>, ou <button type="button" className="link" onClick={onCancel}>modifiez la saisie</button></> : ''}.
    </div>
  );
}
