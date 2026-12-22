import { useCallback, useEffect, useState } from 'react';
import { useStore } from '../../data/store.tsx';
import { describeError } from '../../data/repo.ts';
import { SIGN_STATUS_LABELS, type SignRequestView, type SignerView } from '../../data/esign.ts';
import { EVENT_LABELS, parisDateTime } from '../../../supabase/functions/_shared/esignPdf.ts';
import { Button, EmptyState, PageHeader, Pill, Section, useConfirm } from '../../ui/components.tsx';
import { href } from '../../ui/router.ts';

/** Ouvre un fichier dans un nouvel onglet (lien signé, ou fichier local en démonstration). */
export async function openFile(url: string) {
  const w = window.open('', '_blank');
  const target = url.startsWith('data:') ? URL.createObjectURL(await (await fetch(url)).blob()) : url;
  if (w) w.location.href = target; else location.href = target;
}

/** Procédures de signature du bailleur (toutes, ou celles d'un bail), rechargées à la demande. */
export function useSignRequests(leaseId?: string) {
  const { repo } = useStore();
  const [list, setList] = useState<SignRequestView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const all = await repo.platform.esign.list();
      setList(leaseId ? all.filter((r) => r.lease_id === leaseId) : all);
      setError(null);
    } catch (e) { setError(describeError(e)); setList([]); }
  }, [repo, leaseId]);
  useEffect(() => { void reload(); }, [reload]);
  return { list, error, reload };
}

const tone = (s: SignRequestView['status']) => (s === 'signe' ? 'ok' : s === 'en_cours' ? 'warn' : 'neutral') as 'ok' | 'warn' | 'neutral';

function signerState(s: SignerView, r: SignRequestView): string {
  if (s.signed_at) return `Signé le ${parisDateTime(s.signed_at)}`;
  if (r.status !== 'en_cours') return 'Non signé';
  if (s.otp_sent_at) return `Code demandé le ${parisDateTime(s.otp_sent_at)}`;
  if (s.viewed_at) return `${(r.kind ?? 'bail') === 'bail' ? 'Bail' : 'Document'} ouvert le ${parisDateTime(s.viewed_at)}`;
  return s.invited_at ? `Invitation envoyée le ${parisDateTime(s.invited_at)}` : 'En attente';
}

/** Une procédure : signataires, dates et heures, actions (relancer, copier le lien, annuler, ouvrir le bail signé). */
export function SignRequestCard({ r, onChange, showLease }: { r: SignRequestView; onChange: () => void; showLease?: boolean }) {
  const { repo, notify, data, refresh } = useStore();
  const api = repo.platform.esign;
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [journal, setJournal] = useState(false);
  const { ask, dialog } = useConfirm();
  const lease = r.lease_id ? data.leases.find((l) => l.id === r.lease_id) : undefined;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); onChange(); }
  };
  const allSigned = r.signers.every((s) => s.signed_at);
  const isLease = (r.kind ?? 'bail') === 'bail';
  const docWord = isLease ? 'le bail' : 'le document';
  const names = new Map(r.signers.map((s) => [s.id, s.name]));

  return (
    <div className="sign-request">
      <div className="sign-request-head">
        <div>
          <strong>{r.title}</strong> <Pill tone={tone(r.status)}>{SIGN_STATUS_LABELS[r.status]}</Pill>
          <div className="muted small">
            Envoyé le {parisDateTime(r.created_at)}
            {r.status === 'en_cours' && <>, lien valable jusqu’au {parisDateTime(r.expires_at).split(' à ')[0]}</>}
            {r.completed_at && <>, terminé le {parisDateTime(r.completed_at)}</>}
            {r.status === 'annule' && r.cancelled_at && <>, annulé le {parisDateTime(r.cancelled_at)}</>}
            {showLease && lease && <> · <a href={href(`/baux/${lease.id}/contrat`)}>contrat du bail</a></>}
          </div>
        </div>
        <div className="row-actions">
          {r.status === 'signe' && r.signed_path && <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(async () => openFile(await api.fileUrl(r.signed_path!)))}>Ouvrir {docWord} signé</Button>}
          {r.status === 'en_cours' && allSigned && <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(async () => { await api.retryFinalize(r.id); notify(`${isLease ? 'Bail' : 'Document'} signé scellé et envoyé à chacun.`); void refresh(); })}>Finaliser {docWord} signé</Button>}
          {r.status === 'en_cours' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => {
            if (!(await ask('Annuler la signature ?', `Les liens envoyés aux ${isLease ? 'locataires' : 'signataires'} ne fonctionneront plus. Les signatures déjà apposées restent au journal mais ${docWord} ne sera pas signé. Vous pourrez relancer une nouvelle signature.`, 'Annuler la signature'))) return;
            await api.cancel(r.id); notify('Signature annulée.');
          })}>Annuler</Button>}
        </div>
      </div>
      <ul className="sign-signers">
        {r.signers.map((s) => (
          <li key={s.id}>
            <span className={s.signed_at ? 'sign-ok' : 'sign-wait'} aria-hidden="true">{s.signed_at ? '✓' : '…'}</span>
            <span><strong>{s.name}</strong> <span className="muted small">({s.role === 'signataire' ? '' : `${s.role}, `}{s.email})</span><br />
              <span className="small">{signerState(s, r)}{s.signed_at ? ' (heure de Paris)' : ''}</span>
              {links[s.id] && <><br /><span className="small sign-link"><input readOnly value={links[s.id]} aria-label={`Lien de signature de ${s.name}`} onFocus={(e) => e.currentTarget.select()} /></span></>}
            </span>
            {r.status === 'en_cours' && !s.signed_at && (
              <span className="row-actions">
                <Button size="sm" disabled={busy} onClick={() => void run(async () => {
                  const res = await api.remind(s.id);
                  setLinks((l) => ({ ...l, [s.id]: res.url }));
                  try { await navigator.clipboard.writeText(res.url); } catch { /* presse-papiers indisponible */ }
                  notify(res.emailed ? `Nouveau lien envoyé à ${s.email} (et copié). L’ancien lien ne fonctionne plus.` : `Nouveau lien copié : transmettez-le ${isLease ? 'au locataire' : 'au signataire'} (SMS, messagerie). L’ancien lien ne fonctionne plus.`);
                })}>Relancer</Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="link-btn small" onClick={() => setJournal(!journal)}>{journal ? 'Masquer le journal' : `Journal horodaté (${r.events.length})`}</button>
      {journal && (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Date et heure (Paris)</th><th>Événement</th><th>Signataire</th><th>Adresse IP</th></tr></thead>
          <tbody>{r.events.map((e, i) => <tr key={i}><td>{parisDateTime(e.at)}</td><td>{EVENT_LABELS[e.event] ?? e.event}</td><td>{e.signer_id ? names.get(e.signer_id) ?? '' : ''}</td><td>{e.ip ?? ''}</td></tr>)}</tbody>
        </table></div>
      )}
      {r.signed_sha256 && <p className="muted small">Empreinte SHA-256 {isLease ? 'du bail' : 'du document'} signé : <code>{r.signed_sha256}</code></p>}
      {dialog}
    </div>
  );
}

/** Page « Signatures » : suivi de toutes les signatures électroniques. */
export function SignaturesPage() {
  const { list, error, reload } = useSignRequests();
  const open = list?.filter((r) => r.status === 'en_cours') ?? [];
  const done = list?.filter((r) => r.status !== 'en_cours') ?? [];
  return (
    <>
      <PageHeader title="Signatures électroniques" subtitle="Baux et documents de création de SCI envoyés en signature : qui a signé, quand, et ce qui reste à faire."
        actions={<Button onClick={() => void reload()}>Actualiser</Button>} />
      {error && <p className="form-error" role="alert">{error}</p>}
      {list === null ? <p className="muted">Chargement…</p> : !list.length ? (
        <EmptyState title="Aucun bail envoyé en signature">
          Ouvrez le contrat d’un bail (Locataires et baux, puis « Contrat de bail ») et choisissez « Signer et envoyer pour signature électronique ». Votre signature s’enregistre dans les <a href={href('/parametres')}>Paramètres</a>.
        </EmptyState>
      ) : (
        <>
          <Section title={`En cours (${open.length})`}>
            {open.length ? open.map((r) => <SignRequestCard key={r.id} r={r} onChange={() => void reload()} showLease />) : <p className="muted small">Aucune signature en attente.</p>}
          </Section>
          {done.length > 0 && (
            <Section title={`Terminées (${done.length})`} collapsible defaultOpen={open.length === 0}>
              {done.map((r) => <SignRequestCard key={r.id} r={r} onChange={() => void reload()} showLease />)}
            </Section>
          )}
        </>
      )}
    </>
  );
}
