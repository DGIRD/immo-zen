/**
 * Administration › Dossiers SCI : créations clé en main envoyées et payées. L'administrateur relit le dossier,
 * ouvre les pièces, copie le texte de l'annonce légale, reporte les informations sur le guichet unique (fiche PDF)
 * et fait avancer le dossier ; le client est prévenu par e-mail à chaque étape.
 */
import { useCallback, useEffect, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { describeError } from '../data/repo.ts';
import { SCI_STATUS_LABELS, type SciDossierRow, type SciDossierStatus, type SciMessage } from '../data/sciDossiers.ts';
import { buildDocPdf } from '../domain/docPdf.ts';
import { downloadBlob } from '../domain/exporting.ts';
import { dateTime } from '../domain/format.ts';
import { dossierErrors, dossierSheet, legalNotice, requiredPieces, type SciDossier } from '../domain/sciDossier.ts';
import { pendingClauses } from '../domain/sciStatutes.ts';
import { LegalNoticeOrder } from './LegalNoticeOrder.tsx';
import { Button, EmptyState, Help, Pill, Section, Select, TextArea, TextInput } from '../ui/components.tsx';

type Run = <T>(fn: () => Promise<T>, ok?: string) => Promise<T | null>;
const NEXT: [SciDossierStatus, string][] = [
  ['annonce', 'Annonce légale commandée'], ['depose', 'Déposé au guichet unique'], ['regularisation', 'Complément demandé par le greffe'],
  ['immatricule', 'Immatriculée (SIREN)'], ['annule', 'Clos (annulé ou remboursé)'],
];

export function SciDossiersAdmin({ run }: { run: Run }) {
  const { repo, notify } = useStore();
  const api = repo.platform.sciDossiers;
  const [rows, setRows] = useState<SciDossierRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const reload = useCallback(() => { void run(() => api.list()).then(setRows); }, [api, run]);
  useEffect(reload, [reload]);

  if (!rows) return <p className="muted">Chargement…</p>;
  if (!rows.length) return <EmptyState title="Aucun dossier envoyé">Les créations de SCI clé en main payées apparaissent ici, avec leurs pièces.</EmptyState>;
  const todo = rows.filter((r) => !['immatricule', 'annule', 'brouillon'].includes(r.status)).length;
  return (
    <Section title={`Dossiers SCI (${todo} en cours)`}>
      <Help>Relisez le dossier, commandez l’annonce légale chez Pappers Services (texte prêt, attestation rangée chez le client), puis déposez sur formalites.entreprises.gouv.fr comme mandataire avec la fiche PDF et les pièces. Chaque étape enregistrée envoie un e-mail au client.</Help>
      <div className="dt-scroll"><table className="dt-table compact">
        <thead><tr><th>SCI</th><th>Compte</th><th>Envoyé le</th><th>Statut</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td><td>{r.email ?? '—'}</td><td>{r.submitted_at ? dateTime(r.submitted_at) : 'pas encore envoyé'}</td>
              <td><Pill tone={r.status === 'regularisation' ? 'warn' : r.status === 'immatricule' ? 'ok' : 'neutral'}>{SCI_STATUS_LABELS[r.status]}</Pill></td>
              <td><Button size="sm" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Fermer' : 'Ouvrir'}</Button></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {rows.filter((r) => r.id === open).map((r) => <DossierDetail key={r.id} row={r} run={run} onSaved={reload} notify={notify} />)}
    </Section>
  );
}

function DossierDetail({ row, run, onSaved, notify }: { row: SciDossierRow; run: Run; onSaved: () => void; notify: (m: string, t?: 'error') => void }) {
  const { repo } = useStore();
  const d = row.data as unknown as SciDossier;
  const [status, setStatus] = useState<SciDossierStatus>(row.status === 'envoye' ? 'annonce' : row.status === 'annonce' ? 'depose' : row.status === 'depose' ? 'immatricule' : row.status);
  const [note, setNote] = useState('');
  const [siren, setSiren] = useState(row.siren ?? '');
  const [messages, setMessages] = useState<SciMessage[]>([]);
  const [answer, setAnswer] = useState('');
  const loadMessages = useCallback(() => { void repo.platform.sciDossiers.messages(row.id).then(setMessages).catch(() => setMessages([])); }, [repo, row.id]);
  useEffect(loadMessages, [loadMessages]);
  const pieces = requiredPieces(d);
  const errs = Object.values(dossierErrors(d)).flat();
  const pending = pendingClauses(d);

  async function sheet() {
    const doc = dossierSheet(d);
    const lib = await import('pdf-lib');
    const bytes = await buildDocPdf(lib as never, { title: doc.title, subtitle: doc.subtitle, sections: doc.sections, footer: `${row.name} – dossier d’immatriculation – Immo-Zen` });
    downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), doc.fileName);
  }
  const openFile = (path: string) => void repo.fileUrl(path, 120).then((u) => window.open(u, '_blank')).catch((e) => notify(describeError(e), 'error'));

  return (
    <div className="section sci-admin-detail">
      <h3>{row.name}</h3>
      {errs.length > 0 && <div className="note note-warn"><p><strong>Informations à compléter avec le client :</strong></p><ul>{errs.map((e) => <li key={e}>{e}</li>)}</ul></div>}
      {pending.length > 0 && <p className="note note-warn">Statuts avec clauses en cours de validation par l’avocat : {pending.join(', ')}.</p>}
      <div className="actions-row">
        <Button onClick={() => void sheet()}>Fiche du dossier (PDF)</Button>
        <Button onClick={() => void navigator.clipboard?.writeText(legalNotice(d)).then(() => notify('Texte de l’annonce copié.'))}>Copier le texte de l’annonce</Button>
      </div>
      {['envoye', 'annonce'].includes(row.status) && (
        <>
          <h4>Annonce légale</h4>
          <LegalNoticeOrder dossierId={row.id} text={legalNotice(d)} run={run} onOrdered={onSaved} />
        </>
      )}
      <h4>Messages du client</h4>
      {messages.length ? (
        <ol className="sci-chat">
          {messages.map((m) => <li key={m.id} className={m.author === 'immozen' ? 'from-client' : ''}><small className="muted">{m.author === 'immozen' ? 'Immo-Zen' : 'Client'} · {dateTime(m.created_at)}</small><p>{m.body}</p></li>)}
        </ol>
      ) : <p className="muted small">Aucun message.</p>}
      <TextArea label="Répondre au client (envoyé par e-mail)" value={answer} onChange={setAnswer} rows={3} />
      <Button disabled={!answer.trim()} onClick={() => void run(() => repo.platform.sciDossiers.reply(row.id, answer.trim()), 'Réponse envoyée au client.').then((r) => { if (r !== null) { setAnswer(''); loadMessages(); } })}>Envoyer la réponse</Button>
      {row.status === 'brouillon' ? <p className="note">Dossier pas encore envoyé : seule la messagerie est disponible.</p> : <>
      <h4>Pièces</h4>
      <ul>
        {pieces.map((p) => {
          const f = row.pieces[p.key];
          return <li key={p.key}>{p.label} : {f ? <button type="button" className="link" onClick={() => openFile(f.path)}>{f.title}</button> : <span className="muted">{p.optional ? 'non fournie (facultative)' : 'manquante'}</span>}</li>;
        })}
      </ul>
      <h4>Historique</h4>
      <ol className="timeline">{row.events.map((e, k) => <li key={k}><time>{dateTime(e.at)}</time><div><strong>{SCI_STATUS_LABELS[e.status]}</strong>{e.note && <p className="small">{e.note}</p>}</div></li>)}</ol>
      <h4>Étape suivante</h4>
      <div className="grid">
        <Select label="Nouveau statut" value={status} onChange={(v) => setStatus(v ?? 'annonce')} options={NEXT} />
        {status === 'immatricule' && <TextInput label="SIREN" value={siren} onChange={setSiren} maxLength={11} />}
      </div>
      <TextArea label="Note pour le client (envoyée par e-mail)" value={note} onChange={setNote} rows={3} hint="Ex. numéro de dépôt, journal de l’annonce, pièce demandée par le greffe." />
      <Button variant="primary" onClick={() => void run(() => repo.platform.sciDossiers.step(row.id, status, note.trim() || null, status === 'immatricule' ? siren : null), 'Étape enregistrée, client prévenu.').then((r) => { if (r !== null) { setNote(''); onSaved(); } })}>Enregistrer l’étape</Button>
      </>}
    </div>
  );
}
