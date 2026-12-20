import { useEffect, useRef, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { describeError } from '../data/repo.ts';
import type { PublicRequest } from '../data/assurance.ts';
import { todayParis } from '../domain/format.ts';
import { fileMime, validateDeposit } from '../../supabase/functions/_shared/assurance.ts';
import { Button, TextInput } from '../ui/components.tsx';

const frDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);

/** Dépôt de l'attestation d'assurance habitation par le locataire (lien personnel reçu par e-mail, sans compte). */
export function InsuranceUploadPage({ token }: { token: string }) {
  const { repo } = useStore();
  const api = repo.platform.assurance;
  const [req, setReq] = useState<PublicRequest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [validUntil, setValidUntil] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [again, setAgain] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { api.info(token).then(setReq, (e) => setLoadError(describeError(e))); }, [api, token]);

  async function submit() {
    const e = validateDeposit(file ? { name: file.name, type: fileMime(file.name, file.type) ?? file.type, size: file.size } : null, validUntil || null, todayParis());
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true); setError(null);
    try {
      await api.submit(token, file!, validUntil || null);
      setDone(true);
    } catch (err) { setError(describeError(err)); } finally { setBusy(false); }
  }

  const header = (
    <div className="sign-page-brand">
      <svg viewBox="0 0 32 32" aria-hidden="true" className="brand-mark"><path d="M4 17 16 6l12 11" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/><path d="M9 26h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"/><circle cx="16" cy="19" r="2.4" fill="currentColor"/></svg>
      <span>Immo-Zen · Attestation d’assurance habitation</span>
    </div>
  );
  if (loadError) return <main className="sign-page">{header}<h1>Attestation d’assurance</h1><p className="form-error" role="alert">{loadError}</p></main>;
  if (!req) return <main className="sign-page">{header}<p className="muted">Chargement…</p></main>;
  if (done) {
    return (
      <main className="sign-page">{header}
        <h1>Attestation envoyée</h1>
        <div className="note" role="status">
          <p><strong>Merci, votre attestation a bien été transmise à {req.landlord === 'Votre bailleur' ? 'votre bailleur' : req.landlord}.</strong></p>
          <p className="small">Elle est conservée dans son espace privé, avec votre bail. Vous n’avez rien d’autre à faire.</p>
        </div>
      </main>
    );
  }
  if (req.status === 'recue' && !again) {
    return (
      <main className="sign-page">{header}
        <h1>Attestation déjà reçue</h1>
        <div className="note" role="status">
          <p>Votre attestation a été transmise{req.received_at ? ` le ${frDate(req.received_at)}` : ''}{req.valid_until ? `, valable jusqu’au ${frDate(req.valid_until)}` : ''}. Vous n’avez rien d’autre à faire.</p>
        </div>
        <Button onClick={() => setAgain(true)}>Envoyer une autre attestation</Button>
      </main>
    );
  }

  return (
    <main className="sign-page apply-page">
      {header}
      <h1>Votre attestation d’assurance habitation</h1>
      <p>Bonjour {req.tenant},</p>
      <p>{req.landlord} vous demande votre attestation d’assurance habitation (risques locatifs) pour le logement : <strong>{req.place}</strong>.</p>
      <p className="muted small">Pas besoin de créer de compte : choisissez le PDF envoyé par votre assureur ou prenez l’attestation en photo, puis envoyez. Ce lien est valable jusqu’au {frDate(req.expires_at)}.</p>

      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        <fieldset className="apply-person">
          <legend>Attestation</legend>
          <div className="field">
            <span className="field-label"><label htmlFor="insurance-file">Fichier ou photo de l’attestation *</label></span>
            <input id="insurance-file" ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/*"
              onChange={(e) => { setFile(e.target.files?.[0] ?? null); setErrors(({ file: _f, ...rest }) => rest); }} />
            {file && <p className="muted small">{file.name} ({size(file.size)}{fileMime(file.name, file.type) ? '' : ', format non accepté'})</p>}
            <p className="muted small">PDF, JPEG, PNG, WebP ou HEIC, 20 Mo au plus.</p>
            {errors.file && <p className="field-error" role="alert">{errors.file}</p>}
          </div>
          <div className="grid">
            <TextInput label="Valable jusqu’au (facultatif)" type="date" value={validUntil} onChange={setValidUntil} error={errors.valid_until}
              hint="Date de fin de la période couverte, indiquée sur l’attestation." />
          </div>
        </fieldset>
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Envoi en cours…' : 'Envoyer mon attestation'}</Button>
      </form>
      <p className="muted small">Votre attestation n’est transmise qu’à votre bailleur, dans son espace privé. Une question sur votre logement ? Contactez votre bailleur. Sur le service : contact@immo-zen.fr</p>
    </main>
  );
}
