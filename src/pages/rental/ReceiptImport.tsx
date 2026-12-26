import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../data/store.tsx';
import type { Expense, ExpenseCategory, Insert } from '../../data/types.ts';
import { date, money2, todayParis } from '../../domain/format.ts';
import { defaultNature, EXPENSE_CATEGORY_LABELS, MAIN_EXPENSE_CATEGORIES, OTHER_EXPENSE_CATEGORIES } from '../../domain/rental.ts';
import { round2 } from '../../domain/simulator.ts';
import { findDuplicates, sameExpense } from '../../domain/duplicates.ts';
import { matchProperty } from '../../../supabase/functions/_shared/receipt.ts';
import { Button, Modal } from '../../ui/components.tsx';
import { checkFile, fileType, size, useUpload } from './Documents.tsx';
import { readReceiptFile } from './receiptRead.ts';
import { LateChoice, useLate, type LateAnswer } from '../../ui/LateChoice.tsx';

const CATS = [...MAIN_EXPENSE_CATEGORIES, ...OTHER_EXPENSE_CATEGORIES].map((k) => [k, EXPENSE_CATEGORY_LABELS[k]] as [ExpenseCategory, string]);
/** Nombre de justificatifs lus en même temps (la lecture assistée prend quelques secondes chacune). */
const PARALLEL = 3;
/** Nombre de documents ajoutés en une fois. */
export const MAX_RECEIPTS = 30;

export interface ReceiptRow {
  key: string;
  original: File;
  file: File;
  state: 'lecture' | 'pret' | 'erreur' | 'cree';
  how?: 'texte' | 'assistee' | 'manuel';
  note?: string;
  /** Choix de l'utilisateur (case cochée ou non) ; absent : coché, sauf doublon probable. */
  keep?: boolean;
  property_id: string;
  expense_date: string;
  category: ExpenseCategory;
  supplier: string;
  label: string;
  amount: string;
  paid: boolean;
  /** Bien trouvé grâce à l'adresse du justificatif. */
  matched?: boolean;
}

type DupInput = Pick<ReceiptRow, 'key' | 'state' | 'property_id' | 'expense_date' | 'amount' | 'category' | 'label' | 'supplier'> & { original: Pick<File, 'name' | 'size' | 'lastModified'> };
const asExpense = (r: DupInput) => ({ property_id: r.property_id, amount: round2(toNumber(r.amount)), expense_date: r.expense_date, category: r.category, label: r.label.trim() || null, supplier: r.supplier.trim() || null });

/**
 * Doublons à l'intérieur d'un même lot : même fichier ajouté deux fois, ou même dépense (même bien, même montant, même date
 * ou même catégorie à quelques jours) qu'une ligne placée plus haut. Renvoie, pour chaque ligne en double, le nom du document d'origine.
 */
export function batchDuplicates(rows: DupInput[]): Map<string, string> {
  const out = new Map<string, string>();
  rows.forEach((r, i) => {
    if (r.state === 'cree') return;
    for (const o of rows.slice(0, i)) {
      if (o.state === 'cree') continue;
      const sameFile = o.original.name === r.original.name && o.original.size === r.original.size && o.original.lastModified === r.original.lastModified;
      const sameLine = r.state === 'pret' && o.state === 'pret' && !rowProblem(r) && !rowProblem(o) && sameExpense(asExpense(r), asExpense(o));
      if (sameFile || sameLine) { out.set(r.key, o.original.name); return; }
    }
  });
  return out;
}

const toNumber = (s: string) => { const n = Number(s.replace(/[\s\u00a0\u202f€]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
export const rowProblem = (r: Pick<ReceiptRow, 'property_id' | 'expense_date' | 'amount'>): string | null =>
  !r.property_id ? 'Choisissez le bien' : !/^\d{4}-\d{2}-\d{2}$/.test(r.expense_date) ? 'Indiquez la date' : !(toNumber(r.amount) > 0) ? 'Indiquez le montant' : null;

/**
 * Tickets de caisse et factures → lignes de dépense : photo prise avec l'appareil (téléphone) ou fichiers choisis (plusieurs à la fois),
 * lus automatiquement, vérifiés puis enregistrés avec le justificatif rangé dans Documents.
 */
export function ReceiptImportDialog({ open, onClose, propertyId, initialFiles }: { open: boolean; onClose: () => void; propertyId?: string;
  /** Fichiers à lire dès l'ouverture (facture jointe dans l'assistant). */
  initialFiles?: File[] }) {
  const store = useStore();
  const upload = useUpload();
  const owned = useMemo(() => store.data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif'), [store.data.properties]);
  const fallback = propertyId || (owned.length === 1 ? owned[0]!.id : '');
  const [defaultProp, setDefaultProp] = useState(fallback);
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const late = useLate();
  const [answers, setAnswers] = useState<Record<number, LateAnswer>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const queue = useRef<string[]>([]);
  const running = useRef(0);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const defaultRef = useRef(defaultProp);
  defaultRef.current = defaultProp;
  const assisted = store.repo.mode === 'demo' ? null : store.repo.platform.readReceipt.bind(store.repo.platform);

  useEffect(() => { if (open) setDefaultProp(fallback); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && initialFiles?.length) add(initialFiles); }, [open, initialFiles]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (key: string, p: Partial<ReceiptRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  function pump() {
    while (running.current < PARALLEL && queue.current.length) {
      const key = queue.current.shift()!;
      const row = rowsRef.current.find((r) => r.key === key);
      if (!row) continue;
      running.current++;
      void readReceiptFile(row.original, assisted).then((res) => {
        const r = res.receipt;
        const prop = matchProperty(r.address, owned);
        setRows((rs) => rs.map((x) => {
          if (x.key !== key) return x;
          const label = r.label ?? '';
          return {
            ...x, state: 'pret', how: res.how, note: res.note, file: res.file,
            property_id: prop ?? x.property_id, matched: !!prop,
            expense_date: r.date ?? x.expense_date,
            category: r.category ?? x.category,
            supplier: r.supplier ?? '', label,
            amount: r.amount !== null ? String(r.amount).replace('.', ',') : '',
            paid: r.paid ?? true,
          };
        }));
      }).catch((e: unknown) => patch(key, { state: 'erreur', note: e instanceof Error ? e.message : String(e) }))
        .finally(() => { running.current--; pump(); });
    }
  }

  function add(files: FileList | File[] | null) {
    setError(null);
    const list = [...(files ?? [])];
    if (!list.length) return;
    const room = MAX_RECEIPTS - rowsRef.current.filter((r) => r.state !== 'cree').length;
    if (list.length > room) setError(`${MAX_RECEIPTS} documents au plus à la fois : ${list.length - Math.max(0, room)} fichier(s) non ajouté(s).`);
    const fresh: ReceiptRow[] = [];
    const refused: string[] = [];
    for (const f of list.slice(0, Math.max(0, room))) {
      const bad = checkFile(f);
      const t = fileType(f);
      if (bad || !t || !(t.startsWith('image/') || t === 'application/pdf')) { refused.push(bad && t ? bad : `${f.name} : photo ou PDF attendu.`); continue; }
      fresh.push({ key: crypto.randomUUID(), original: f, file: f, state: 'lecture', property_id: defaultRef.current, expense_date: todayParis(),
        category: 'entretien', supplier: '', label: '', amount: '', paid: true });
    }
    if (refused.length) setError(refused.join(' '));
    if (!fresh.length) return;
    rowsRef.current = [...rowsRef.current, ...fresh];
    setRows(rowsRef.current);
    queue.current.push(...fresh.map((r) => r.key));
    pump();
  }

  const pending = rows.filter((r) => r.state !== 'cree');
  const reading = pending.filter((r) => r.state === 'lecture').length;
  const dupOf = (r: ReceiptRow): Expense[] => (r.state !== 'pret' || rowProblem(r) ? [] : findDuplicates(asExpense(r), store.data.expenses, sameExpense));
  const inBatch = batchDuplicates(pending);
  // doublon probable (déjà enregistré, ou plus haut dans le lot) : décoché d'office, recochable
  const kept = (r: ReceiptRow) => r.keep ?? !(inBatch.has(r.key) || dupOf(r).length > 0);
  const ready = pending.filter((r) => kept(r) && r.state === 'pret' && !rowProblem(r));
  const dupCount = pending.filter((r) => r.state === 'pret' && (inBatch.has(r.key) || dupOf(r).length > 0)).length;
  const total = round2(ready.reduce((a, r) => a + toNumber(r.amount), 0));

  // lignes d'une année déjà déclarée : une réponse par année pour tout le lot
  const lateOf = (r: ReceiptRow) => late.question({ property_id: r.property_id, category: r.category, expense_date: r.expense_date, payment_status: r.paid ? 'paye' : 'a_payer', paid_on: r.paid ? r.expense_date : null });
  const lateCounts = new Map<number, number>();
  for (const r of ready) { const y = lateOf(r); if (y) lateCounts.set(y, (lateCounts.get(y) ?? 0) + 1); }
  const unanswered = [...lateCounts.keys()].some((y) => !answers[y]);

  async function create() {
    const forgotten: Expense[] = [];
    setBusy(true);
    let n = 0;
    try {
      for (const r of ready) {
        const doc = await upload(r.file, { title: `Justificatif – ${r.supplier.trim() || EXPENSE_CATEGORY_LABELS[r.category]} ${date(r.expense_date)}`, category: 'facture', property_id: r.property_id });
        if (!doc) { patch(r.key, { note: 'Justificatif non enregistré : dépense non créée.' }); continue; }
        const payload: Insert<Expense> = { property_id: r.property_id, expense_date: r.expense_date, category: r.category, nature: defaultNature(r.category),
          amount: round2(toNumber(r.amount)), recoverable_amount: 0, payment_status: r.paid ? 'paye' : 'a_payer', paid_on: r.paid ? r.expense_date : null,
          supplier: r.supplier.trim() || null, label: r.label.trim() || null, document_id: doc.id };
        const row = await store.create('expenses', payload);
        if (!row) continue;
        n++; patch(r.key, { state: 'cree' });
        const y = lateOf(r);
        if (y && answers[y] === 'oubliee') forgotten.push(row);
      }
      if (forgotten.length) await late.mark(forgotten);
    } finally { setBusy(false); }
    if (n) {
      store.notify(`${n} dépense${n > 1 ? 's' : ''} créée${n > 1 ? 's' : ''}, justificatif${n > 1 ? 's' : ''} rangé${n > 1 ? 's' : ''} dans Documents.`);
      if (n === ready.length) close();
    }
  }

  const close = () => { if (busy) return; queue.current = []; rowsRef.current = []; setRows([]); setAnswers({}); setError(null); onClose(); };

  const pick = (capture: boolean) => (
    <input type="file" multiple={!capture} accept={capture ? 'image/*' : 'application/pdf,image/*,.heic'} {...(capture ? { capture: 'environment' } : {})}
      aria-label={capture ? 'Prendre une photo du ticket ou de la facture' : 'Choisir des tickets ou factures'}
      onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
  );

  return (
    <Modal open={open} wide title="Scanner des tickets et factures" onClose={close}
      footer={<>
        <Button onClick={close} disabled={busy}>{pending.length ? 'Annuler' : 'Fermer'}</Button>
        <Button variant="primary" disabled={busy || !ready.length || reading > 0 || unanswered} onClick={() => void create()}>
          {busy ? 'Création…' : reading ? `Lecture en cours (${reading})…` : `Créer ${ready.length} dépense${ready.length > 1 ? 's' : ''}${ready.length ? ` (${money2(total)})` : ''}`}
        </Button>
      </>}>
      {!owned.length ? <p className="note note-warn">Ajoutez d’abord vos logements dans <a href="#/biens">Mes biens</a> : chaque dépense est rattachée à un bien.</p> : <>
        <div className={`receipt-drop${drag ? ' receipt-drop-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}>
          <div className="row">
            <label className="btn btn-primary file-btn receipt-camera">📷 Prendre une photo{pick(true)}</label>
            <label className="btn btn-secondary file-btn">Choisir des fichiers (photos, PDF){pick(false)}</label>
          </div>
          <p className="muted small">Un document = une ligne de dépense. Ajoutez-en plusieurs à la fois (jusqu’à {MAX_RECEIPTS}), ou prenez plusieurs photos à la suite ; sur ordinateur, vous pouvez aussi les glisser ici.
            {assisted ? ' Montant, date, fournisseur et catégorie sont lus automatiquement : vérifiez-les avant de créer.' : ' Mode démonstration : seuls les PDF contenant du texte sont lus, complétez les autres lignes.'}</p>
          {owned.length > 1 && (
            <label className="inline-select">Bien par défaut
              <select value={defaultProp} onChange={(e) => { const v = e.target.value; setDefaultProp(v); setRows((rs) => rs.map((r) => (r.state !== 'cree' && !r.matched && !r.property_id ? { ...r, property_id: v } : r))); }}>
                <option value="">Choisir…</option>{owned.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </label>
          )}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {dupCount > 0 && <p className="note note-warn" role="status">{dupCount} ligne{dupCount > 1 ? 's ressemblent' : ' ressemble'} à une dépense déjà enregistrée ou à un autre document du lot : décochée{dupCount > 1 ? 's' : ''} d’office. Recochez s’il s’agit bien d’une autre dépense.</p>}
        {pending.length > 0 && (
          <ul className="receipt-list" aria-label="Justificatifs ajoutés">
            {pending.map((r, i) => {
              const problem = r.state === 'pret' ? rowProblem(r) : null;
              const dups = dupOf(r);
              const twin = inBatch.get(r.key);
              return (
                <li key={r.key} className={`receipt-item${kept(r) ? '' : ' receipt-off'}`}>
                  <div className="receipt-head">
                    <label className="checkbox"><input type="checkbox" checked={kept(r)} onChange={(e) => patch(r.key, { keep: e.target.checked })} aria-label={`Créer la dépense pour ${r.original.name}`} />
                      <span className="receipt-name">{r.original.name}</span></label>
                    <span className="muted small">{size(r.file.size)}</span>
                    {r.state === 'lecture' && <span className="pill pill-neutral" role="status">lecture…</span>}
                    {r.state === 'pret' && r.how === 'assistee' && <span className="pill pill-ok">lu automatiquement</span>}
                    {r.state === 'pret' && r.how === 'texte' && <span className="pill pill-ok">lu dans le PDF</span>}
                    {r.state === 'pret' && r.how === 'manuel' && <span className="pill pill-warn">à compléter</span>}
                    {r.matched && <span className="pill pill-neutral" title="Adresse du justificatif reconnue">bien reconnu</span>}
                    {dups.length > 0 && <span className="pill pill-warn dup-flag" title={dups.map((d) => `Déjà enregistrée : ${date(d.expense_date)} · ${money2(d.amount)}${d.supplier ? ` · ${d.supplier}` : ''}`).join('\n')}>doublon possible</span>}
                    {twin && <span className="pill pill-warn dup-flag" title={`Même document ou même dépense que ${twin}, plus haut`}>en double dans le lot</span>}
                    <button type="button" className="icon-btn" aria-label={`Retirer ${r.original.name}`} title="Retirer" disabled={busy}
                      onClick={() => { queue.current = queue.current.filter((k) => k !== r.key); setRows((rs) => rs.filter((x) => x.key !== r.key)); }}>✕</button>
                  </div>
                  {r.state !== 'lecture' && (
                    <div className="receipt-fields">
                      <label>Bien<select value={r.property_id} onChange={(e) => patch(r.key, { property_id: e.target.value, matched: false })}><option value="">Choisir…</option>{owned.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
                      <label>Date<input type="date" value={r.expense_date} onChange={(e) => patch(r.key, { expense_date: e.target.value })} /></label>
                      <label>Montant TTC<input inputMode="decimal" value={r.amount} placeholder="0,00" aria-label={`Montant TTC (document ${i + 1})`} onChange={(e) => patch(r.key, { amount: e.target.value })} /></label>
                      <label>Catégorie<select value={r.category} onChange={(e) => patch(r.key, { category: e.target.value as ExpenseCategory })}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                      <label>Fournisseur<input value={r.supplier} maxLength={200} onChange={(e) => patch(r.key, { supplier: e.target.value })} /></label>
                      <label>Libellé<input value={r.label} maxLength={300} onChange={(e) => patch(r.key, { label: e.target.value })} /></label>
                      <label>Paiement<select value={r.paid ? 'paye' : 'a_payer'} onChange={(e) => patch(r.key, { paid: e.target.value === 'paye' })}><option value="paye">Payée</option><option value="a_payer">À payer</option></select></label>
                    </div>
                  )}
                  {(problem || r.note) && <p className={`small ${problem ? 'form-error' : 'muted'}`}>{[r.note, problem].filter(Boolean).join(' · ')}</p>}
                </li>
              );
            })}
          </ul>
        )}
        {!reading && [...lateCounts].sort(([a], [b]) => a - b).map(([y, n]) => <LateChoice key={y} year={y} many={n > 1} value={answers[y] ?? null} onChange={(v) => setAnswers((x) => ({ ...x, [y]: v }))} />)}
      </>}
    </Modal>
  );
}
