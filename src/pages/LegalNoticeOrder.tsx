/**
 * Administration › Dossiers et achats › Dossiers SCI › un dossier : commande de l'annonce légale de constitution chez Pappers Services.
 * Texte prérempli (legalNotice), journal du département du siège, devis, commande (débit du solde Pappers en
 * production), suivi du statut. L'attestation et le justificatif sont rangés dans les documents du client.
 */
import { useEffect, useState } from 'react';
import type { LegalNoticeInput, LegalNoticeOrder as Order, LegalNoticePrep, LegalNoticeQuote } from '../data/legalNotices.ts';
import { useStore } from '../data/store.tsx';
import { Button, Help, Pill, Select, TextArea, TextInput } from '../ui/components.tsx';

type Run = <T>(fn: () => Promise<T>, ok?: string) => Promise<T | null>;
const frDate = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : iso || '—');
const euros = (c: number | null) => (c == null ? '—' : `${(c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} € HT`);
const tone = (s: string) => (s === 'Publiée' ? 'ok' : s === 'Échec' || s === 'Annulée' ? 'bad' : 'neutral') as 'ok' | 'bad' | 'neutral';

export function LegalNoticeOrder({ dossierId, text, run, onOrdered }: { dossierId: string; text: string; run: Run; onOrdered: () => void }) {
  const { repo } = useStore();
  const api = repo.platform.legalNotices;
  const [prep, setPrep] = useState<LegalNoticePrep | null>(null);
  const [failed, setFailed] = useState(false);
  const [journal, setJournal] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [content, setContent] = useState(text);
  const [date, setDate] = useState('');
  const [quote, setQuote] = useState<LegalNoticeQuote | null>(null);

  useEffect(() => {
    void run(() => api.prepare(dossierId)).then((p) => {
      if (!p) { setFailed(true); return; }
      setPrep(p); setJournal(p.journaux[0]?.id ?? null); setType(p.type?.id ?? p.types[0]?.id ?? null);
    });
  }, [api, dossierId, run]);
  useEffect(() => setQuote(null), [journal, type, content, date]);

  if (failed) return <p className="muted small">Commande en ligne indisponible : copiez le texte et commandez sur services.pappers.fr.</p>;
  if (!prep) return <p className="muted small">Connexion à Pappers Services…</p>;

  const live = prep.orders.find((o) => o.mode === prep.mode && !['Annulée', 'Échec'].includes(o.status));
  const input = (): LegalNoticeInput => ({
    id_journal: journal ?? '', journal: prep.journaux.find((j) => j.id === journal)?.nom ?? null,
    id_annonce: type ?? '', type_label: prep.types.find((t) => t.id === type)?.nom ?? null, contenu: content, date_publication: date || null,
  });
  const update = (o: Order | null) => o && setPrep({ ...prep, orders: [o, ...prep.orders.filter((x) => x.id !== o.id)] });
  const modeLabel = prep.mode === 'production' ? 'production : la commande débite le solde Pappers' : prep.mode === 'test' ? 'préproduction : essai sans débit, le client n’est pas prévenu' : 'démonstration';

  return (
    <div className="legal-notice">
      <p><Pill tone={prep.mode === 'production' ? 'warn' : 'neutral'}>Pappers Services, {modeLabel}</Pill></p>
      {prep.orders.length > 0 && (
        <ul>
          {prep.orders.map((o) => (
            <li key={o.id}>
              <Pill tone={tone(o.status)}>{o.status}</Pill>{' '}
              {o.mode !== 'production' && <span className="muted small">[{o.mode === 'test' ? 'essai' : 'démo'}] </span>}
              n° {o.id_commande ?? '—'} · {o.journal ?? '—'} · parution {frDate(o.publication_date)} · {euros(o.price_cents)}
              {o.notice_number && <> · annonce {o.notice_number}</>}
              {o.attestation_doc && <> · attestation rangée</>}{o.justificatif_doc && <> · justificatif rangé</>}
              {o.error && <span className="small muted"> ({o.error})</span>}
            </li>
          ))}
        </ul>
      )}
      {live ? (
        <Button onClick={() => void run(() => api.refresh(dossierId), 'Annonce mise à jour.').then(update)}>Suivre l’annonce</Button>
      ) : (
        <>
          {prep.journaux.length === 0 && <p className="note note-warn">Aucun journal proposé par Pappers pour le département {prep.departement}.</p>}
          <div className="grid">
            <Select label={`Journal (département ${prep.departement})`} value={journal} onChange={setJournal} options={prep.journaux.map((j) => [j.id, j.nom] as const)} />
            <Select label="Type d’annonce" value={type} onChange={setType} options={prep.types.map((t) => [t.id, t.nom] as const)} />
            <TextInput label="Parution souhaitée (facultatif)" type="date" value={date} onChange={setDate} />
          </div>
          <TextArea label="Texte de l’annonce" value={content} onChange={setContent} rows={10} hint="Une ligne par paragraphe ; « Intitulé : » passe en gras. Relisez-le : c’est le texte publié." />
          <Help>Le prix est le tarif réglementé (191 € HT pour une SCI en 2026), couvert par le forfait de frais légaux payé par le client.</Help>
          <div className="actions-row">
            <Button disabled={!journal || !type} onClick={() => void run(() => api.quote(dossierId, input())).then((q) => q && setQuote(q))}>Calculer le devis</Button>
            <Button variant="primary" disabled={!quote} onClick={() => void run(() => api.order(dossierId, input()), prep.mode === 'production' ? 'Annonce commandée, client prévenu.' : 'Annonce d’essai commandée.').then((o) => { if (o) { update(o); if (prep.mode === 'production') onOrdered(); } })}>
              Commander l’annonce (Pappers)
            </Button>
          </div>
          {quote && <p className="small">Devis : <strong>{quote.prix_total_ht} € HT</strong> · {quote.journal_publication} · parution le {frDate(quote.date_publication)} (bouclage le {frDate(quote.date_bouclage)}).</p>}
        </>
      )}
    </div>
  );
}
