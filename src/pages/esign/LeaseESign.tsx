import { useState } from 'react';
import { useStore } from '../../data/store.tsx';
import { describeError } from '../../data/repo.ts';
import type { LandlordSignature, SignBox, SignLink } from '../../data/esign.ts';
import type { LeaseContract } from '../../data/types.ts';
import { buildDocPdf } from '../../domain/docPdf.ts';
import { buildContract, type ContractContext } from '../../domain/leaseContract.ts';
import { Button, Checkbox, Modal, Section } from '../../ui/components.tsx';
import { href } from '../../ui/router.ts';
import { LandlordSignatureEditor } from './LandlordSignature.tsx';
import { SignRequestCard, useSignRequests } from './SignRequests.tsx';

const fullName = (t: { first_name: string | null; last_name: string }) => [t.first_name, t.last_name].filter(Boolean).join(' ');

/** Bloc « Signature électronique » de la page du contrat de bail. */
export function LeaseESignSection({ c, ctx, blocked, save }: { c: LeaseContract; ctx: ContractContext; blocked: boolean; save: () => Promise<boolean> }) {
  const { repo, notify, session } = useStore();
  const api = repo.platform.esign;
  const { list, error, reload } = useSignRequests(ctx.lease.id);
  const [open, setOpen] = useState(false);
  const [sig, setSig] = useState<LandlordSignature | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [result, setResult] = useState<SignLink[] | null>(null);

  const pending = list?.find((r) => r.status === 'en_cours');
  const tenants = ctx.tenants;
  const missingEmail = tenants.filter((t) => !t.email?.trim());
  const reasons = [
    ...(blocked ? ['corrigez d’abord les points bloquants du contrat'] : []),
    ...(c.kind === 'civil_societe' ? ['bail à une société : signature électronique non proposée pour l’instant'] : []),
    ...(!tenants.length ? ['aucun locataire rattaché au bail'] : []),
    ...(missingEmail.length ? [`adresse e-mail manquante pour ${missingEmail.map(fullName).join(', ')} (fiche du locataire)`] : []),
    ...(!ctx.lease.landlord_name?.trim() ? ['nom du bailleur à renseigner'] : []),
  ];

  async function send() {
    setBusy(true); setSendError(null);
    try {
      if (!(await save())) return;
      const ectx: ContractContext = { ...ctx, electronic: true };
      const doc = buildContract(c, ectx);
      if (doc.errors.length) throw new Error(doc.errors[0]);
      const boxes: SignBox[] = [];
      const pdf = await buildDocPdf(await import('pdf-lib') as never, { title: doc.title, subtitle: doc.subtitle, sections: doc.sections, footer: doc.title, signBoxes: boxes });
      if (boxes.length !== tenants.length + 1) throw new Error('Cadres de signature du contrat introuvables.');
      const res = await api.create({
        lease_id: ctx.lease.id, title: `${doc.title} – ${ctx.property.title}`, file_name: doc.fileName, landlord_name: ctx.lease.landlord_name!.trim(), pdf, boxes,
        landlord: { email: c.landlord_email?.trim() || session?.email || '', box: 0 },
        tenants: tenants.map((t, i) => ({ tenant_id: t.id, name: fullName(t), email: t.email!.trim(), box: i + 1 })),
      });
      setResult(res.links);
      notify(res.links.every((l) => l.emailed) ? 'Bail signé de votre côté et envoyé aux locataires.' : 'Bail signé de votre côté : transmettez les liens aux locataires.');
      void reload();
    } catch (e) { setSendError(describeError(e)); } finally { setBusy(false); }
  }
  const close = () => { setOpen(false); setResult(null); setAgree(false); setSendError(null); };

  return (
    <Section title="Signature électronique" info="Signature électronique simple (règlement eIDAS, articles 1366 et 1367 du Code civil) : chaque locataire signe depuis un lien personnel, après un code reçu par e-mail. Date et heure du serveur, dossier de preuve joint au bail signé.">
      {error && <p className="form-error" role="alert">{error}</p>}
      {list === null ? <p className="muted small">Chargement…</p> : (
        <>
          {list.map((r) => <SignRequestCard key={r.id} r={r} onChange={() => void reload()} />)}
          {!pending && (
            <>
              <p className="muted small">Vous signez avec la signature enregistrée dans vos paramètres, puis chaque locataire reçoit par e-mail un lien pour lire et signer le bail. La date et l’heure de chaque signature figurent sous la signature et dans le dossier de preuve. Le bail signé est rangé dans les documents du bail et partagé dans l’espace locataire. <a href={href('/signatures')}>Toutes les signatures</a></p>
              {reasons.length > 0 && <p className="small">Signature électronique indisponible : {reasons.join(' ; ')}.</p>}
              <Button variant="primary" disabled={reasons.length > 0} onClick={() => setOpen(true)}>Signer et envoyer pour signature électronique</Button>
            </>
          )}
        </>
      )}
      <Modal open={open} title="Signer et envoyer le bail" onClose={close} wide
        footer={result ? <Button variant="primary" onClick={close}>Terminer</Button> : <>
          <Button onClick={close}>Annuler</Button>
          <Button variant="primary" disabled={!sig || !agree || busy} onClick={() => void send()}>{busy ? 'Envoi…' : 'Signer et envoyer'}</Button>
        </>}>
        {result ? (
          <>
            <p>Votre signature est apposée. Chaque locataire doit maintenant signer depuis son lien personnel :</p>
            <ul className="sign-signers">
              {result.map((l) => (
                <li key={l.signer_id}>
                  <span className="sign-wait" aria-hidden="true">…</span>
                  <span><strong>{l.name}</strong> <span className="muted small">({l.email})</span><br />
                    <span className="small">{l.emailed ? 'Invitation envoyée par e-mail.' : 'E-mail non envoyé : copiez ce lien et transmettez-le au locataire.'}</span><br />
                    <span className="small sign-link"><input readOnly value={l.url} aria-label={`Lien de signature de ${l.name}`} onFocus={(e) => e.currentTarget.select()} /></span>
                  </span>
                  <span className="row-actions"><Button size="sm" onClick={() => void navigator.clipboard?.writeText(l.url).then(() => notify('Lien copié.'), () => undefined)}>Copier le lien</Button></span>
                </li>
              ))}
            </ul>
            <p className="muted small">Suivez l’avancement ici ou dans <a href={href('/signatures')}>Signatures</a>. Le lien est valable 30 jours ; « Relancer » en génère un nouveau.</p>
          </>
        ) : (
          <>
            <h3>1. Votre signature</h3>
            <LandlordSignatureEditor compact onSaved={setSig} />
            <h3>2. Signataires</h3>
            <ul>
              <li>Bailleur : {ctx.lease.landlord_name} (vous, maintenant)</li>
              {tenants.map((t) => <li key={t.id}>Locataire : {fullName(t)}, {t.email}</li>)}
            </ul>
            <h3>3. Avant d’envoyer</h3>
            <ul className="small">
              <li>Le contrat envoyé est celui affiché dans l’aperçu, dans sa version pour signature électronique (sans date ni mention manuscrite).</li>
              <li>Remettez aussi les annexes au locataire (notice d’information, diagnostics{c.kind === 'meuble' ? ', inventaire du mobilier' : ''}) ; l’état des lieux se fait sur place.</li>
              <li>Le lien de signature est valable 30 jours. Une signature électronique en cours empêche de modifier le contrat envoyé : annulez-la pour en relancer une.</li>
            </ul>
            <Checkbox label="J’ai relu le contrat et je le signe électroniquement avec ma signature enregistrée." checked={agree} onChange={setAgree} />
            {sendError && <p className="form-error" role="alert">{sendError}</p>}
          </>
        )}
      </Modal>
    </Section>
  );
}
