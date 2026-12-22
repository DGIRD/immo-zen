import { useState } from 'react';
import { useStore } from '../data/store.tsx';
import { describeError } from '../data/repo.ts';
import type { LandlordSignature, SignBox, SignLink, SignRequestView } from '../data/esign.ts';
import { buildDocPdf } from '../domain/docPdf.ts';
import { Button, Checkbox, Modal, Select, TextInput } from '../ui/components.tsx';
import { LandlordSignatureEditor } from './esign/LandlordSignature.tsx';
import { SignRequestCard } from './esign/SignRequests.tsx';

type Doc = { title: string; subtitle: string; sections: Parameters<typeof buildDocPdf>[1]['sections']; fileName: string };
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Signature électronique d'un document du dossier de création de SCI (statuts, pouvoir, déclaration du gérant).
 * Le titulaire du compte peut signer tout de suite avec « Ma signature » ; les autres signataires reçoivent un lien
 * personnel par e-mail, puis un code. Le document signé (avec son dossier de preuve) est rangé dans les documents.
 */
export function SciESign({ docKey, kind, title, build, footer, airy, ensureSaved, ownerName, emails, onEmails, beforeBuild, disabled, requests, reload, outdated, onCreated }: {
  docKey: string; kind: 'statuts' | 'pouvoir' | 'dnc'; title: string; build: () => Doc; footer: string; airy?: boolean;
  ensureSaved: () => Promise<string>; ownerName: string;
  /** Adresses des signataires déjà saisies (par nom), réutilisées d'un document à l'autre. */
  emails: Record<string, string>; onEmails: (m: Record<string, string>) => void;
  /** Contrôle avant la préparation (paiement des statuts) ; false : rien n'est préparé. */
  beforeBuild?: () => Promise<boolean>;
  disabled?: boolean; requests: SignRequestView[]; reload: () => void;
  /** Le dossier a changé depuis la signature (ou l'envoi en signature) : le document est à régénérer. */
  outdated?: boolean;
  /** Procédure créée (version du document envoyée en signature). */
  onCreated?: () => void;
}) {
  const { repo, notify, session } = useStore();
  const api = repo.platform.esign;
  const [prep, setPrep] = useState<{ pdf: Uint8Array; boxes: SignBox[]; doc: Doc } | null>(null);
  const [me, setMe] = useState<string>('');
  const [mail, setMail] = useState<Record<string, string>>({});
  const [sig, setSig] = useState<LandlordSignature | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SignLink[] | null>(null);

  const mine = requests.filter((r) => r.doc_key === docKey);
  const pending = mine.find((r) => r.status === 'en_cours');
  const signed = mine.find((r) => r.status === 'signe');

  async function open() {
    setBusy(true); setError(null);
    try {
      if (beforeBuild && !(await beforeBuild())) return;
      const doc = build();
      const boxes: SignBox[] = [];
      const pdf = await buildDocPdf(await import('pdf-lib') as never, { title: doc.title, subtitle: doc.subtitle, sections: doc.sections, footer, airy, signBoxes: boxes, initials: true });
      if (!boxes.length) throw new Error('Cadres de signature du document introuvables.');
      setPrep({ pdf, boxes, doc });
      setMail(Object.fromEntries(boxes.map((b) => [b.label ?? '', emails[b.label ?? ''] ?? ''])));
      setMe(boxes.length === 1 ? boxes[0]!.label ?? '' : '');
    } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); }
  }
  /** Version à jour : la signature en cours est annulée (les liens envoyés ne marchent plus), puis le document est reconstruit. */
  async function regenerate() {
    if (pending) {
      setBusy(true);
      try { await api.cancel(pending.id); reload(); } catch (e) { notify(describeError(e), 'error'); setBusy(false); return; }
      setBusy(false);
    }
    await open();
  }
  const close = () => { setPrep(null); setResult(null); setAgree(false); setError(null); };

  const labels = prep?.boxes.map((b) => b.label ?? '') ?? [];
  const others = labels.filter((l) => l !== me);
  const bad = others.filter((l) => !EMAIL.test((mail[l] ?? '').trim()));
  const dup = new Set(others.map((l) => (mail[l] ?? '').trim().toLowerCase())).size !== others.length;
  const canSend = !!prep && !busy && agree && !bad.length && !dup && (!me || !!sig);

  async function send() {
    if (!prep) return;
    setBusy(true); setError(null);
    try {
      const dossierId = await ensureSaved();
      onEmails({ ...emails, ...Object.fromEntries(others.map((l) => [l, mail[l]!.trim()])) });
      const res = await api.createDoc({
        dossier_id: dossierId, doc_key: docKey, kind, title, file_name: prep.doc.fileName, owner_name: ownerName, pdf: prep.pdf, boxes: prep.boxes,
        self: me ? { email: session?.email ?? '', box: labels.indexOf(me) } : null,
        signers: others.map((l) => ({ name: l, email: mail[l]!.trim(), box: labels.indexOf(l) })),
      });
      setResult(res.links);
      onCreated?.();
      notify(res.finalized ? 'Document signé : il est rangé dans vos documents et ajouté au dossier.'
        : res.links.every((l) => l.emailed) ? 'Invitations à signer envoyées par e-mail.' : 'Transmettez les liens de signature aux signataires.');
      reload();
    } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  }

  return (
    <div className="sci-esign">
      {mine.filter((r) => r.status === 'en_cours' || r.status === 'signe').slice(0, 1).map((r) => <SignRequestCard key={r.id} r={r} onChange={reload} />)}
      {outdated && (pending || signed) && (
        <div className="note sci-outdated" role="alert">
          <p className="small">Le dossier a été modifié depuis {pending ? 'l’envoi en signature' : 'la signature'} : ce document ne correspond plus. Régénérez-le et faites-le signer à nouveau{signed ? ' (la version signée reste dans vos documents)' : ''}.</p>
          <Button size="sm" variant="primary" disabled={disabled || busy} onClick={() => void regenerate()}>{busy && !prep ? 'Préparation…' : pending ? 'Annuler la signature en cours et régénérer' : 'Régénérer et faire signer la version à jour'}</Button>
        </div>
      )}
      {!pending && !signed && <Button size="sm" variant="primary" disabled={disabled || busy} onClick={() => void open()}>{busy && !prep ? 'Préparation…' : 'Signer électroniquement'}</Button>}
      <Modal open={!!prep} title={`Signature électronique : ${title}`} onClose={close} wide
        footer={result ? <Button variant="primary" onClick={close}>Terminer</Button> : <>
          <Button onClick={close}>Annuler</Button>
          <Button variant="primary" disabled={!canSend} onClick={() => void send()}>{busy ? 'Envoi…' : me && !others.length ? 'Signer' : me ? 'Signer et envoyer' : 'Envoyer pour signature'}</Button>
        </>}>
        {result ? (
          result.length ? (
            <>
              <p>{me ? 'Votre signature est apposée. ' : ''}Chaque signataire signe maintenant depuis son lien personnel, après un code reçu par e-mail :</p>
              <ul className="sign-signers">
                {result.map((l) => (
                  <li key={l.signer_id}>
                    <span className="sign-wait" aria-hidden="true">…</span>
                    <span><strong>{l.name}</strong> <span className="muted small">({l.email})</span><br />
                      <span className="small">{l.emailed ? 'Invitation envoyée par e-mail.' : 'E-mail non envoyé : copiez ce lien et transmettez-le.'}</span><br />
                      <span className="small sign-link"><input readOnly value={l.url} aria-label={`Lien de signature de ${l.name}`} onFocus={(e) => e.currentTarget.select()} /></span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="muted small">Une fois toutes les signatures recueillies, le document signé et son dossier de preuve sont rangés dans vos documents et ajoutés au dossier de la SCI.</p>
            </>
          ) : <p>Document signé. Il est rangé dans vos documents, avec son dossier de preuve, et ajouté au dossier de la SCI.</p>
        ) : prep && (
          <>
            <p className="small">Signature électronique simple (règlement eIDAS, articles 1366 et 1367 du Code civil) : date et heure du serveur sous chaque signature, dossier de preuve joint au document signé.</p>
            <h3>1. Signataires</h3>
            <Select label="Vous signez en tant que" value={me || null} onChange={(v) => setMe(v ?? '')} allowEmpty="Je ne signe pas ce document"
              options={labels.map((l) => [l, l] as const)} />
            {others.length > 0 && (
              <div className="grid">
                {others.map((l) => (
                  <TextInput key={l} label={`E-mail de ${l}`} type="email" value={mail[l] ?? ''} onChange={(v) => setMail((m) => ({ ...m, [l]: v }))}
                    error={(mail[l] ?? '').trim() && !EMAIL.test(mail[l]!.trim()) ? 'Adresse e-mail invalide.' : undefined} />
                ))}
              </div>
            )}
            {dup && <p className="field-error small">Chaque signataire doit avoir sa propre adresse e-mail.</p>}
            {me && (
              <>
                <h3>2. Votre signature</h3>
                <LandlordSignatureEditor compact onSaved={setSig} />
              </>
            )}
            <h3>{me ? '3' : '2'}. Avant d’envoyer</h3>
            <ul className="small">
              <li>Chaque lien est valable 30 jours. Pour modifier le document, annulez la signature en cours puis relancez-la.</li>
            </ul>
            <Checkbox label={me ? 'J’ai relu le document et je le signe électroniquement avec ma signature enregistrée.' : 'J’ai relu le document avant de l’envoyer en signature.'} checked={agree} onChange={setAgree} />
            {error && <p className="form-error" role="alert">{error}</p>}
          </>
        )}
      </Modal>
    </div>
  );
}
