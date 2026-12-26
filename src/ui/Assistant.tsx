import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../data/store.tsx';
import { AssistantUnavailable, demoReply, type ChatMessage } from '../data/platform.ts';
import { describeError } from '../data/repo.ts';
import type { ExpenseCategory, Receipt } from '../data/types.ts';
import { HELP_TOPICS, searchHelp, type HelpTopic } from '../../supabase/functions/_shared/help.ts';
import type { ExpenseProposal, PaymentProposal, PropertyProposal, Proposal, StepProposal } from '../../supabase/functions/_shared/assistantAgent.ts';
import type { ScreenLink } from '../../supabase/functions/_shared/assistantScreens.ts';
import { adviceFor, PAGE_REQUESTS } from '../domain/assistantHints.ts';
import { homeActions } from '../domain/home.ts';
import { ledgerRows, ledgerSettings } from '../domain/ledger.ts';
import { revisionPlan } from '../domain/irl.ts';
import { chatHistory, expenseFromProposal, expenseProblem, propertyFromProposal } from '../domain/assistantProposals.ts';
import { EXPENSE_CATEGORY_LABELS, MAIN_EXPENSE_CATEGORIES, OTHER_EXPENSE_CATEGORIES, monthLabel } from '../domain/rental.ts';
import { STATUS_LABELS } from '../domain/labels.ts';
import { date, money, money2, todayParis } from '../domain/format.ts';
import { ReceiptImportDialog } from '../pages/rental/ReceiptImport.tsx';
import { PaymentDialog, ReceiptDialog, useRental } from '../pages/rental/common.tsx';
import { issueMonthDocs } from '../pages/rental/ledgerSync.ts';
import { href, navigate } from './router.ts';
import { LATE_REQUIRED, LateChoice, useLate, type LateAnswer } from './LateChoice.tsx';

/** Proposition affichée : état (à valider, ajoutée, écartée) et identifiant de la ligne créée. */
interface Card { p: Proposal; state: 'propose' | 'ajoute' | 'ecarte'; createdId?: string }
interface Msg { role: 'user' | 'assistant'; text: string; topics?: HelpTopic[]; source?: 'aide' | 'ia'; note?: string; cards?: Card[]; links?: ScreenLink[] }
const CATS = [...MAIN_EXPENSE_CATEGORIES, ...OTHER_EXPENSE_CATEGORIES].filter((k) => k !== 'loyer');

/** Texte d'aide simplifié : **gras**, listes « - » ou « 1. », retours à la ligne. Aucun HTML injecté. */
function Rich({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>);
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i}>{inline(it)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = null;
  };
  for (const line of text.split('\n')) {
    const m = /^\s*(?:(-|•)|(\d+)\.)\s+(.*)$/.exec(line);
    if (m) {
      const ordered = !!m[2];
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push(m[3]!);
    } else {
      flush();
      if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
    }
  }
  flush();
  return <>{blocks}</>;
}

const PAGE_LABELS: Record<string, string> = {
  dashboard: 'Accueil', prospection: 'Projets d’achat', structures: 'Choisir la structure', 'creer-sci': 'Créer une SCI', societes: 'Sociétés et indivisions',
  candidatures: 'Candidatures', signatures: 'Signatures', gestion: 'Gestion déléguée', simulateur: 'Simulateur', biens: 'Biens détenus', locataires: 'Locataires et baux',
  loyers: 'Loyers et paiements', depenses: 'Dépenses', contacts: 'Contacts', documents: 'Documents', fiscal: 'Déclaration fiscale',
  abonnement: 'Mon abonnement', compte: 'Mon compte', parametres: 'Paramètres', admin: 'Administration',
};

export function suggestions(page: string, ia = false): string[] {
  const qs = HELP_TOPICS.filter((t) => t.pages.includes(page)).flatMap((t) => t.questions ?? []);
  const help = (qs.length ? qs : HELP_TOPICS.find((t) => t.id === 'demarrer')!.questions!);
  if (!ia) return help.slice(0, 4);
  return PAGE_REQUESTS[page] ?? ['Fais-moi le point sur mes biens et mes loyers', ...help.slice(0, 2)];
}

function localAnswer(q: string, page: string): Msg {
  const topics = searchHelp(q, page);
  if (!topics.length) {
    return { role: 'assistant', source: 'aide', text: 'Je n’ai pas trouvé de réponse précise dans l’aide. Reformulez avec les mots de l’écran (ex. « quittance », « import », « bail »), ou choisissez un sujet ci-dessous.',
      topics: HELP_TOPICS.filter((t) => t.pages.includes(page)).slice(0, 3) };
  }
  const [first, ...rest] = topics;
  return { role: 'assistant', source: 'aide', text: `**${first!.title}**\n${first!.body}`, topics: rest };
}

/** Demande venue de la barre unique (`n` change à chaque envoi ; sans texte : ouvrir l'assistant). */
export interface Asked { n: number; text?: string }

export function AssistantPanel({ page, asked, onClose }: { page: string; asked: Asked; onClose: () => void }) {
  const { repo, data } = useStore();
  const today = todayParis();
  /** Prochaine chose utile à faire sur l'écran affiché (mêmes actions que l'Accueil). */
  const advice = useMemo(() => adviceFor(page, homeActions(data, today, ledgerSettings(data.settings?.rental_settings))), [page, data, today]);
  const [pay, setPay] = useState<{ leaseId: string; month: string } | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [receipts, setReceipts] = useState<File[] | null>(null);
  // conversationnel tant que le serveur n'a pas répondu « non configuré »
  const [remote, setRemote] = useState<'inconnu' | 'actif' | 'absent'>(repo.mode === 'demo' && !demoReply() ? 'absent' : 'inconnu');
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !receipts && !document.querySelector('dialog[open]')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, receipts]);

  /** Fiche d'un bien ou d'un bail : bouton gardé seulement si la fiche existe dans le compte. */
  const known = (l: ScreenLink) => {
    const m = /^\/(bien|baux)\/([^/?]+)$/.exec(l.path);
    return !m || m[2] === 'nouveau' || (m[1] === 'bien' ? data.properties : data.leases).some((x) => x.id === m[2]);
  };

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setInput('');
    const history: Msg[] = [...msgs, { role: 'user', text: q }];
    setMsgs(history);
    if (remote === 'absent') { setMsgs([...history, localAnswer(q, page)]); return; }
    setBusy(true);
    try {
      const chat: ChatMessage[] = chatHistory(history);
      const res = await repo.platform.ask(chat, PAGE_LABELS[page] ?? page);
      setRemote('actif');
      setMsgs([...history, { role: 'assistant', source: 'ia', text: res.answer, links: res.links.filter(known), topics: res.proposals.length || res.links.length ? [] : searchHelp(q, page, 2),
        cards: res.proposals.map((p) => ({ p, state: 'propose' as const })) }]);
    } catch (e) {
      if (e instanceof AssistantUnavailable) { setRemote('absent'); setMsgs([...history, localAnswer(q, page)]); }
      else setMsgs([...history, { ...localAnswer(q, page), note: `${describeError(e)} Réponse tirée de l’aide intégrée :` }]);
    } finally {
      setBusy(false);
    }
  }

  // demande tapée dans la barre : envoyée une seule fois, à la suite de la conversation en cours
  const sent = useRef(0);
  useEffect(() => {
    if (busy || sent.current === asked.n) return;
    sent.current = asked.n;
    if (asked.text) void ask(asked.text);
  }, [asked, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Met à jour une proposition ; `say` ajoute une ligne à la conversation (transmise à l'assistant ensuite). */
  const updateCard = (mi: number, ci: number, patch: Partial<Card>, say?: string) => setMsgs((ms) => {
    const next = ms.map((m, i) => (i !== mi ? m : { ...m, cards: m.cards?.map((c, j) => (j === ci ? { ...c, ...patch } : c)) }));
    return say ? [...next, { role: 'assistant', source: 'ia', text: say }] : next;
  });

  function attach(files: FileList | null) {
    const list = [...(files ?? [])];
    if (!list.length) return;
    setMsgs((m) => [...m, { role: 'user', text: list.length > 1 ? `${list.length} factures jointes` : `Facture jointe : ${list[0]!.name}` },
      { role: 'assistant', source: 'aide', text: 'Je lis le document : vérifiez le bien, la date, le montant et la catégorie dans la fenêtre qui s’ouvre, puis cliquez sur **Créer**. Le justificatif est rangé dans Documents.' }]);
    setReceipts(list);
  }

  const showTopic = (t: HelpTopic) => setMsgs((m) => [...m, { role: 'user', text: t.title }, { role: 'assistant', source: 'aide', text: `**${t.title}**\n${t.body}`, topics: [] }]);
  const topicOf = (m: Msg) => (m.source === 'aide' ? HELP_TOPICS.find((t) => m.text.startsWith(`**${t.title}**`)) : undefined);
  const ia = remote !== 'absent';

  return (
    <aside id="assistant" className="assistant" role="dialog" aria-modal="false" aria-label="Assistant Immo-Zen">
      <div className="assistant-head">
        <div>
          <h2>Assistant Immo-Zen</h2>
          <p className="muted small">{ia ? 'Assistant IA (Claude) · ' : 'Aide intégrée · '}rubrique {PAGE_LABELS[page] ?? page}</p>
        </div>
        <button type="button" className="icon-btn" aria-label="Fermer l’assistant" onClick={onClose}>×</button>
      </div>
      <div className="assistant-body" aria-live="polite">
        {advice && (
          <div className="assistant-advice" role="group" aria-label="À faire sur cet écran">
            <p className="assistant-card-kind">À faire maintenant</p>
            <p><strong>{advice.title}</strong></p>
            <p className="small muted">{advice.detail}</p>
            <div className="assistant-chips">
              {advice.pay
                ? <button type="button" className="btn btn-primary btn-sm" onClick={() => setPay(advice.pay!)}>{advice.cta}</button>
                : <a className="btn btn-primary btn-sm" href={href(advice.to)} onClick={onClose}>{advice.cta}</a>}
              {advice.kind === 'loyer' && <a className="btn btn-secondary btn-sm" href={href(`${advice.to}?ouvrir=relance`)} onClick={onClose}>Préparer une relance</a>}
            </div>
          </div>
        )}
        <div className="assistant-msg bot">
          <p>{ia
            ? 'Bonjour ! Je réponds sur vos biens, loyers, crédits et dépenses, et je prépare un paiement, une quittance, une relance, un bail ou une dépense : vous n’avez plus qu’à vérifier. Par exemple :'
            : 'Bonjour ! Je vous explique le fonctionnement d’Immo-Zen. Posez votre question ou choisissez :'}</p>
          <div className="assistant-chips">{suggestions(page, ia).map((q) => <button key={q} type="button" className="chip" onClick={() => void ask(q)}>{q}</button>)}</div>
        </div>
        {msgs.map((m, i) => {
          const t = topicOf(m);
          return (
            <div key={i} className={`assistant-msg ${m.role === 'user' ? 'me' : 'bot'}`}>
              {m.note && <p className="muted small">{m.note}</p>}
              {m.role === 'user' ? <p>{m.text}</p> : <Rich text={m.text} />}
              {m.cards?.map((c, j) => {
                const onChange = (patch: Partial<Card>, say?: string) => updateCard(i, j, patch, say);
                switch (c.p.kind) {
                  case 'bien': return <PropertyCard key={j} card={c as Card & { p: PropertyProposal }} onClose={onClose} onChange={onChange} />;
                  case 'depense': return <ExpenseCard key={j} card={c as Card & { p: ExpenseProposal }} onChange={onChange} />;
                  case 'paiement': return <PaymentCard key={j} card={c as Card & { p: PaymentProposal }} onChange={onChange} />;
                  case 'demarche': return <StepCard key={j} card={c as Card & { p: StepProposal }} onClose={onClose} onChange={onChange} />;
                }
              })}
              {!!m.links?.length && <div className="assistant-chips">{m.links.map((l) => <a key={l.path} className="btn btn-secondary btn-sm" href={href(l.path)} onClick={onClose}>{l.label} →</a>)}</div>}
              {t?.actions && <div className="assistant-chips">{t.actions.map((a) => <a key={a.path} className="chip" href={href(a.path)} onClick={onClose}>{a.label} →</a>)}</div>}
              {m.topics && m.topics.length > 0 && (
                <div className="assistant-more"><span className="muted small">Voir aussi :</span>{m.topics.map((x) => <button key={x.id} type="button" className="chip" onClick={() => showTopic(x)}>{x.title}</button>)}</div>
              )}
            </div>
          );
        })}
        {busy && <div className="assistant-msg bot"><p className="muted">L’assistant rédige sa réponse…</p></div>}
        <div ref={end} />
      </div>
      <form className="assistant-form" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
        <textarea ref={field} rows={2} aria-label="Votre question" placeholder={ia ? 'Ex. J’ai reçu 726 € de loyer' : 'Ex. Comment importer mes loyers ?'} value={input} maxLength={2000}
          onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(input); } }} />
        <button type="submit" className="btn btn-primary" disabled={busy || !input.trim()}>Envoyer</button>
      </form>
      <div className="assistant-tools">
        <label className="btn btn-ghost btn-sm file-btn">📎 Joindre une facture
          <input type="file" multiple accept="application/pdf,image/*,.heic" aria-label="Joindre une facture ou un ticket" onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
        </label>
      </div>
      <p className="assistant-foot muted small">{ia
        ? 'L’assistant IA lit vos données pour vous répondre, sans rien modifier : rien n’est enregistré ni envoyé sans votre clic. Information générale, pas un conseil fiscal ou juridique.'
        : 'L’assistant explique l’application ; il ne voit pas vos données et ne remplace pas un conseil fiscal ou juridique.'}</p>
      <ReceiptImportDialog open={!!receipts} initialFiles={receipts ?? undefined} onClose={() => setReceipts(null)} />
      <PaymentDialog open={!!pay} onClose={() => setPay(null)} leaseId={pay?.leaseId} month={pay?.month} mode="confirmation" />
    </aside>
  );
}

/** Bien proposé par l'assistant : « Ajouter à mes projets d’achat » crée la fiche ; le lien d'annonce peut aussi être lu dans la fiche. */
function PropertyCard({ card, onChange, onClose }: { card: Card & { p: PropertyProposal }; onChange: (patch: Partial<Card>, say?: string) => void; onClose: () => void }) {
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const p = card.p;
  const facts = [p.property_type !== 'appartement' ? p.property_type : null, p.surface ? `${p.surface} m²` : null, p.rooms ? `${p.rooms} p.` : null,
    [p.zip, p.city].filter(Boolean).join(' ') || null, p.dpe ? `DPE ${p.dpe}` : null].filter(Boolean).join(' · ');
  async function add() {
    setBusy(true);
    try {
      const row = await store.create('properties', propertyFromProposal(p));
      if (row) {
        store.notify(`« ${row.title} » ajouté à vos projets d’achat (${STATUS_LABELS.repere}).`);
        onChange({ state: 'ajoute', createdId: row.id }, `Bien « ${row.title} » ajouté aux projets d’achat par l’utilisateur.`);
      }
    } finally { setBusy(false); }
  }
  return (
    <div className="assistant-card" role="group" aria-label={`Bien proposé : ${p.title}`}>
      <p className="assistant-card-kind">Projet d’achat à ajouter</p>
      <p><strong>{p.title}</strong></p>
      {facts && <p className="small">{facts}</p>}
      {(p.asking_price || p.estimated_rent) && <p className="small">{[p.asking_price ? `Prix ${money(p.asking_price)}` : null, p.estimated_rent ? `loyer estimé ${money(p.estimated_rent)} / mois` : null].filter(Boolean).join(' · ')}</p>}
      {p.comments && <p className="small muted">{p.comments}</p>}
      {card.state === 'propose' && (
        <div className="assistant-chips">
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void add()}>{busy ? 'Ajout…' : 'Ajouter à mes projets d’achat'}</button>
          {p.listing_url && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onClose(); navigate(`/bien/nouveau?annonce=${encodeURIComponent(p.listing_url!)}`); }}>Lire l’annonce dans la fiche</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ state: 'ecarte' }, 'Proposition de bien écartée par l’utilisateur.')}>Écarter</button>
        </div>
      )}
      {card.state === 'ajoute' && <p className="small"><span className="pill pill-ok">Ajouté</span> <a href={href(`/bien/${card.createdId}`)} onClick={onClose}>Ouvrir la fiche →</a></p>}
      {card.state === 'ecarte' && <p className="small muted">Écarté.</p>}
    </div>
  );
}

/** Dépense proposée par l'assistant : bien, date et montant modifiables avant l'ajout. */
function ExpenseCard({ card, onChange }: { card: Card & { p: ExpenseProposal }; onChange: (patch: Partial<Card>, say?: string) => void }) {
  const store = useStore();
  const owned = useMemo(() => store.data.properties.filter((x) => x.status === 'acquis' && (x.usage ?? 'locatif') === 'locatif'), [store.data.properties]);
  const [p, setP] = useState<ExpenseProposal>(() => ({ ...card.p, property_id: card.p.property_id && owned.some((o) => o.id === card.p.property_id) ? card.p.property_id : owned.length === 1 ? owned[0]!.id : null }));
  const [busy, setBusy] = useState(false);
  const late = useLate();
  const [answer, setAnswer] = useState<LateAnswer | null>(null);
  const draft = expenseProblem(p) ? null : expenseFromProposal(p);
  const lateYear = draft ? late.question({ property_id: draft.property_id!, category: draft.category!, expense_date: draft.expense_date!, payment_status: draft.payment_status!, paid_on: draft.paid_on ?? null }) : null;
  const problem = expenseProblem(p) ?? (lateYear && !answer ? LATE_REQUIRED : null);
  const set = (patch: Partial<ExpenseProposal>) => setP((x) => ({ ...x, ...patch }));
  async function add() {
    setBusy(true);
    try {
      const row = await store.create('expenses', expenseFromProposal(p));
      if (row) {
        if (lateYear && answer === 'oubliee') await late.mark([row]);
        const what = `${money2(row.amount)} (${EXPENSE_CATEGORY_LABELS[row.category]})`;
        store.notify(`Dépense de ${what} ajoutée.`);
        onChange({ state: 'ajoute', p }, `Dépense de ${what} du ${row.expense_date} ajoutée par l’utilisateur.`);
      }
    } finally { setBusy(false); }
  }
  if (card.state !== 'propose') {
    return (
      <div className="assistant-card" role="group" aria-label="Dépense proposée">
        <p className="assistant-card-kind">Dépense</p>
        <p className="small">{card.state === 'ajoute' ? <><span className="pill pill-ok">Ajoutée</span> {money2(p.amount)} · {EXPENSE_CATEGORY_LABELS[p.category]} <a href={href('/depenses')}>Voir les dépenses →</a></> : 'Écartée.'}</p>
      </div>
    );
  }
  return (
    <div className="assistant-card" role="group" aria-label="Dépense proposée">
      <p className="assistant-card-kind">Dépense à ajouter</p>
      {(p.supplier || p.label) && <p><strong>{[p.supplier, p.label].filter(Boolean).join(' · ')}</strong></p>}
      <div className="assistant-card-fields">
        <label>Bien<select value={p.property_id ?? ''} onChange={(e) => set({ property_id: e.target.value || null })}><option value="">Choisir…</option>{owned.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</select></label>
        <label>Date<input type="date" value={p.expense_date ?? ''} onChange={(e) => set({ expense_date: e.target.value || null })} /></label>
        <label>Montant TTC<input inputMode="decimal" value={p.amount === null ? '' : String(p.amount).replace('.', ',')} placeholder="0,00"
          onChange={(e) => { const n = Number(e.target.value.replace(/[\s€]/g, '').replace(',', '.')); set({ amount: e.target.value.trim() && Number.isFinite(n) ? n : null }); }} /></label>
        <label>Catégorie<select value={p.category} onChange={(e) => set({ category: e.target.value as ExpenseProposal['category'] })}>{CATS.map((k) => <option key={k} value={k}>{EXPENSE_CATEGORY_LABELS[k as ExpenseCategory]}</option>)}</select></label>
        <label>Paiement<select value={p.paid ? 'paye' : 'a_payer'} onChange={(e) => set({ paid: e.target.value === 'paye' })}><option value="paye">Payée</option><option value="a_payer">À payer</option></select></label>
      </div>
      {lateYear && <LateChoice year={lateYear} value={answer} onChange={setAnswer} />}
      {problem && <p className="small form-error">{problem}</p>}
      <div className="assistant-chips">
        <button type="button" className="btn btn-primary btn-sm" disabled={busy || !!problem} onClick={() => void add()}>{busy ? 'Ajout…' : 'Ajouter la dépense'}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ state: 'ecarte' }, 'Proposition de dépense écartée par l’utilisateur.')}>Écarter</button>
      </div>
    </div>
  );
}

/** Bail concerné : bien et locataires, d'après les données affichées dans l'application. */
function useLeaseLabel(leaseId: string | null) {
  const { data } = useStore();
  const { leaseLabel } = useRental();
  const lease = data.leases.find((l) => l.id === leaseId) ?? null;
  return { lease, label: lease ? leaseLabel(lease) : null };
}

/** Loyer reçu : la fenêtre « Enregistrer un paiement » s'ouvre déjà remplie (doublon, excédent et quittance y sont contrôlés). */
function PaymentCard({ card, onChange }: { card: Card & { p: PaymentProposal }; onChange: (patch: Partial<Card>, say?: string) => void }) {
  const p = card.p;
  const { lease, label } = useLeaseLabel(p.lease_id);
  const [open, setOpen] = useState(false);
  const month = p.month ? monthLabel(`${p.month}-01`) : null;
  return (
    <div className="assistant-card" role="group" aria-label="Paiement proposé">
      <p className="assistant-card-kind">Paiement à enregistrer</p>
      <p><strong>{money2(p.amount)}</strong>{label ? `, ${label}` : ''}</p>
      <p className="small">{[month ? `loyer de ${month}` : null, p.paid_on ? `reçu le ${date(p.paid_on)}` : null].filter(Boolean).join(', ')}{lease ? '' : ' (bail à choisir)'}</p>
      {card.state === 'propose' && (
        <div className="assistant-chips">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Vérifier et enregistrer</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ state: 'ecarte' }, 'Proposition de paiement écartée par l’utilisateur.')}>Écarter</button>
        </div>
      )}
      {card.state === 'ajoute' && <p className="small"><span className="pill pill-ok">Enregistré</span> <a href={href('/loyers')}>Voir les loyers →</a></p>}
      {card.state === 'ecarte' && <p className="small muted">Écarté.</p>}
      <PaymentDialog open={open} onClose={() => setOpen(false)} leaseId={lease?.id} month={p.month ?? undefined} initial={{ amount: p.amount, paidOn: p.paid_on }}
        onSaved={() => onChange({ state: 'ajoute' }, `Paiement enregistré par l’utilisateur (proposé : ${money2(p.amount)}).`)} />
    </div>
  );
}

const STEP_TITLES: Record<StepProposal['step'], string> = { quittance: 'Quittance à émettre', relance: 'Relance à relire', revision: 'Révision du loyer', bail: 'Nouveau bail' };

/** Quittance, relance, révision ou bail : résumé avec les montants de l'application, puis l'écran habituel déjà rempli. */
function StepCard({ card, onChange, onClose }: { card: Card & { p: StepProposal }; onChange: (patch: Partial<Card>, say?: string) => void; onClose: () => void }) {
  const store = useStore();
  const { data } = store;
  const p = card.p;
  const today = todayParis();
  const { lease, label } = useLeaseLabel(p.lease_id);
  const property = data.properties.find((x) => x.id === (p.property_id ?? lease?.property_id));
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const rows = useMemo(() => (lease ? ledgerRows(data, ledgerSettings(data.settings?.rental_settings), today).filter((r) => r.lease_id === lease.id) : []), [data, lease, today]);
  const overdue = rows.reduce((s, r) => s + r.overdueRest, 0);
  const plan = lease && p.step === 'revision' ? revisionPlan(lease, today, property?.dpe ?? null) : null;
  const row = p.month ? rows.find((r) => r.month === p.month) : undefined;
  const facts = p.step === 'quittance' ? `${p.month ? monthLabel(`${p.month}-01`) : ''}${row ? `, ${money2(row.due)} réglés` : ''}`
    : p.step === 'relance' ? `${money2(overdue)} en retard. Le message est rédigé d’après votre modèle ; rien ne part sans vous.`
    : p.step === 'revision' ? (plan?.newRent ? `${money2(plan.currentRent)} → ${money2(plan.newRent)} hors charges, à partir du ${date(plan.effective)}` : 'Nouveau loyer calculé avec l’indice publié.')
    : property ? 'Le bien est déjà choisi ; il reste le locataire, les dates et le loyer.' : 'Choisissez le bien, le locataire, les dates et le loyer.';
  async function issue() {
    if (!lease || !p.month) return;
    setBusy(true);
    try {
      const done = await store.call((repo) => issueMonthDocs(repo, [{ lease_id: lease.id, month: p.month!, kind: 'quittance' }]));
      if (!done) return;
      if (done.issued[0]) { setReceipt(done.issued[0]); onChange({ state: 'ajoute' }, `Quittance de ${monthLabel(`${p.month}-01`)} émise par l’utilisateur.`); }
      else store.notify('Aucune quittance à émettre : le mois n’est pas entièrement réglé, ou la quittance existe déjà.');
    } finally { setBusy(false); }
  }
  const to = p.step === 'bail' ? `/baux/nouveau${property ? `?bien=${property.id}` : ''}` : `/baux/${lease?.id}?ouvrir=${p.step}`;
  return (
    <div className="assistant-card" role="group" aria-label={STEP_TITLES[p.step]}>
      <p className="assistant-card-kind">{STEP_TITLES[p.step]}</p>
      <p><strong>{p.step === 'bail' ? property?.title ?? 'Bien à choisir' : label ?? 'Bail introuvable'}</strong></p>
      <p className="small">{facts}</p>
      {card.state === 'propose' && (p.step === 'bail' || lease) && (
        <div className="assistant-chips">
          {p.step === 'quittance'
            ? <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void issue()}>{busy ? 'Émission…' : 'Émettre la quittance'}</button>
            : <button type="button" className="btn btn-primary btn-sm" onClick={() => { onClose(); navigate(to); }}>{p.step === 'relance' ? 'Relire la relance' : p.step === 'revision' ? 'Vérifier le nouveau loyer' : 'Préparer le bail'}</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ state: 'ecarte' }, 'Démarche écartée par l’utilisateur.')}>Écarter</button>
        </div>
      )}
      {card.state === 'ajoute' && <p className="small"><span className="pill pill-ok">Émise</span> Vous pouvez l’envoyer au locataire depuis <a href={href('/loyers')} onClick={onClose}>Loyers et paiements →</a></p>}
      {card.state === 'ecarte' && <p className="small muted">Écartée.</p>}
      <ReceiptDialog receipt={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}
