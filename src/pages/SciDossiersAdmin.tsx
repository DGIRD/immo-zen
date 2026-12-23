/**
 * Administration › Dossiers et achats › Dossiers SCI : créations clé en main envoyées et payées. L'administrateur relit le dossier,
 * ouvre les pièces, copie le texte de l'annonce légale, reporte les informations sur le guichet unique (fiche PDF)
 * et fait avancer le dossier ; le client est prévenu par e-mail à chaque étape.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { describeError } from '../data/repo.ts';
import { SCI_STATUS_LABELS, type SciDossierRow, type SciDossierStatus, type SciMessage } from '../data/sciDossiers.ts';
import { buildDocPdf } from '../domain/docPdf.ts';
import { downloadBlob } from '../domain/exporting.ts';
import { dateTime } from '../domain/format.ts';
import { dossierErrors, dossierSheet, legalNotice, managerPeople, requiredPieces, type SciDossier } from '../domain/sciDossier.ts';
import { pendingClauses } from '../domain/sciStatutes.ts';
import { InpiPreparation } from './InpiPreparation.tsx';
import { LegalNoticeOrder } from './LegalNoticeOrder.tsx';
import { useRoute } from '../ui/router.ts';
import { checkablePiece, checkPiece, checkSummary, type PieceCheck } from '../domain/pieceCheck.ts';
import { base64 } from './rental/receiptRead.ts';
import { RECEIPT_MAX_BYTES, type ReceiptMedia } from '../../supabase/functions/_shared/receipt.ts';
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
  // dossier ouvert d'emblée depuis le lien des e-mails au support (rien n'est commandé ni enregistré à l'ouverture)
  const wanted = useRoute().query.get('dossier');
  const [open, setOpen] = useState<string | null>(wanted);
  useEffect(() => { if (wanted && rows?.some((r) => r.id === wanted)) document.getElementById(`dossier-${wanted}`)?.scrollIntoView({ block: 'start' }); }, [wanted, rows]);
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
  const [checks, setChecks] = useState<Record<string, PieceCheck>>({});
  const [refusing, setRefusing] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [working, setWorking] = useState<string | null>(null);
  const kbisRef = useRef<HTMLInputElement>(null);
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
  const fileOf = async (path: string, name: string) => {
    const blob = await (await fetch(await repo.fileUrl(path, 120))).blob();
    return new File([blob], name, { type: blob.type || (/\.pdf$/i.test(path) ? 'application/pdf' : 'image/jpeg') });
  };

  /** Contrôle automatique de toutes les pièces lisibles (lecture assistée, sans rien enregistrer). */
  async function checkAll() {
    setWorking('check');
    const today = new Date().toISOString().slice(0, 10);
    const out: Record<string, PieceCheck> = {};
    for (const [key, f] of Object.entries(row.pieces)) {
      if (!checkablePiece(key)) continue;
      try {
        const file = await fileOf(f.path, f.title);
        if (file.size > RECEIPT_MAX_BYTES) throw new Error('trop lourd');
        const pdf = file.type === 'application/pdf';
        const p = await repo.platform.readPiece({ data: await base64(file), media_type: (pdf ? 'application/pdf' : file.type) as ReceiptMedia });
        out[key] = checkPiece(key, p, { today, seatType: d.seatType, managers: managerPeople(d).map((g) => g.name) });
      } catch { out[key] = { ok: null, notes: ['Lecture automatique impossible : à relire à la main.'], at: today }; }
      setChecks({ ...out });
    }
    setWorking(null);
    notify(Object.values(out).some((c) => c.ok === false) ? 'Contrôle terminé : des pièces sont à vérifier.' : 'Contrôle terminé.');
  }

  /** Dossier pour le guichet unique (INPI) : fiche préremplie, texte de l'annonce et toutes les pièces, en un zip. */
  async function inpiZip() {
    setWorking('zip');
    try {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      const doc = dossierSheet(d);
      const lib = await import('pdf-lib');
      zip.file(`00-${doc.fileName}`, await buildDocPdf(lib as never, { title: doc.title, subtitle: doc.subtitle, sections: doc.sections, footer: `${row.name} – dossier d’immatriculation – Immo-Zen` }));
      zip.file('00-annonce-legale.txt', legalNotice(d));
      let i = 1;
      const missing: string[] = [];
      for (const p of requiredPieces(d)) {
        const f = row.pieces[p.key];
        if (!f) { if (!p.optional) missing.push(p.label); continue; }
        const file = await fileOf(f.path, f.title);
        const ext = (f.path.match(/\.([a-z0-9]+)$/i)?.[1] ?? 'pdf').toLowerCase();
        const safe = p.label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
        zip.file(`${String(i++).padStart(2, '0')}-${safe}.${ext}`, await file.arrayBuffer());
      }
      for (const [key, f] of Object.entries(row.pieces)) {
        if (requiredPieces(d).some((p) => p.key === key) || key === 'kbis') continue;
        zip.file(`${String(i++).padStart(2, '0')}-${f.title.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 80)}.pdf`, await (await fileOf(f.path, f.title)).arrayBuffer());
      }
      if (missing.length) zip.file('PIECES-MANQUANTES.txt', missing.join('\n'));
      const slug = row.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'sci';
      downloadBlob(await zip.generateAsync({ type: 'blob' }), `dossier-inpi-${slug}.zip`);
      notify(missing.length ? `Zip prêt, mais ${missing.length} pièce(s) manquante(s).` : 'Dossier INPI prêt : fiche, annonce et pièces.');
    } catch (e) { notify(describeError(e), 'error'); } finally { setWorking(null); }
  }

  async function sendKbis(f: File) {
    setWorking('kbis');
    try {
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') throw new Error('Le Kbis doit être un PDF.');
      await repo.platform.legalNotices.kbis(row.id, new Uint8Array(await f.arrayBuffer()));
      notify('Kbis rangé dans les documents du client et dans le dossier.');
      onSaved();
    } catch (e) { notify(describeError(e), 'error'); } finally { setWorking(null); if (kbisRef.current) kbisRef.current.value = ''; }
  }

  const openFile = (path: string) => void repo.fileUrl(path, 120).then((u) => window.open(u, '_blank')).catch((e) => notify(describeError(e), 'error'));

  return (
    <div className="section sci-admin-detail" id={`dossier-${row.id}`}>
      <h3>{row.name}</h3>
      {errs.length > 0 && <div className="note note-warn"><p><strong>Informations à compléter avec le client :</strong></p><ul>{errs.map((e) => <li key={e}>{e}</li>)}</ul></div>}
      {pending.length > 0 && <p className="note note-warn">Statuts avec clauses en cours de validation par l’avocat : {pending.join(', ')}.</p>}
      <div className="actions-row">
        <Button onClick={() => void sheet()}>Fiche du dossier (PDF)</Button>
        <Button onClick={() => void navigator.clipboard?.writeText(legalNotice(d)).then(() => notify('Texte de l’annonce copié.'))}>Copier le texte de l’annonce</Button>
        {row.status !== 'brouillon' && <Button disabled={!!working} onClick={() => void inpiZip()}>{working === 'zip' ? 'Préparation…' : 'Dossier INPI (zip)'}</Button>}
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
          const c = checks[p.key] ?? f?.check;
          return (
            <li key={p.key}>{p.label} : {f ? <button type="button" className="link" onClick={() => openFile(f.path)}>{f.title}</button> : <span className="muted">{p.optional ? 'non fournie (facultative)' : 'manquante'}</span>}
              {f && checkablePiece(p.key) && <span className={`small ${c?.ok === false ? 'field-error' : 'muted'}`}> · {checkSummary(c)}</span>}
              {row.refused?.[p.key] && <span className="field-error small"> · refusée : {row.refused[p.key]!.reason}</span>}
              {f && !row.refused?.[p.key] && !['immatricule', 'annule'].includes(row.status) && refusing !== p.key && <> <button type="button" className="link small" onClick={() => { setRefusing(p.key); setReason(c?.ok === false ? c.notes.join(' ') : ''); }}>Refuser</button></>}
              {refusing === p.key && (
                <div className="sci-refuse">
                  <TextInput label="Motif du refus (envoyé au client)" value={reason} onChange={setReason} full maxLength={1000} />
                  <div className="actions-row">
                    <Button size="sm" onClick={() => setRefusing(null)}>Annuler</Button>
                    <Button size="sm" variant="primary" disabled={reason.trim().length < 3} onClick={() => void run(() => repo.platform.sciDossiers.refuse(row.id, p.key, reason.trim()), 'Pièce refusée : client prévenu, nouveau dépôt possible.').then((r) => { if (r !== null) { setRefusing(null); onSaved(); loadMessages(); } })}>Refuser la pièce</Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
        {row.pieces.kbis && <li>Kbis : <button type="button" className="link" onClick={() => openFile(row.pieces.kbis!.path)}>{row.pieces.kbis.title}</button></li>}
      </ul>
      <div className="actions-row">
        <Button size="sm" disabled={!!working} onClick={() => void checkAll()}>{working === 'check' ? 'Contrôle en cours…' : 'Contrôler les pièces automatiquement'}</Button>
        {['depose', 'regularisation', 'immatricule'].includes(row.status) && <>
          <Button size="sm" disabled={!!working} onClick={() => kbisRef.current?.click()}>{working === 'kbis' ? 'Envoi…' : row.pieces.kbis ? 'Remplacer le Kbis (PDF)' : 'Déposer le Kbis reçu (PDF)'}</Button>
          <input ref={kbisRef} type="file" hidden accept="application/pdf" aria-label="Kbis reçu" onChange={(e) => { const f = e.target.files?.[0]; if (f) void sendKbis(f); }} />
        </>}
      </div>
      {['envoye', 'annonce', 'regularisation'].includes(row.status) && <><h4>Dépôt à l’INPI</h4><InpiPreparation row={row} /></>}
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
