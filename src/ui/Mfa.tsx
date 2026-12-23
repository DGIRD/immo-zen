/** Double authentification : code demandé à l'entrée de l'administration et réglage dans « Mon compte », onglet « Sécurité ». */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { describeError } from '../data/repo.ts';
import { cleanCode, DEMO_CODE, MAX_DEVICES, type MfaEnrollment, type MfaStatus } from '../data/mfa.ts';
import { useStore } from '../data/store.tsx';
import { date, dateTime } from '../domain/format.ts';
import { Button, Modal, NotAvailable, PageHeader, Pill, Section, TextInput } from './components.tsx';

function useMfaStatus() {
  const { repo, notify } = useStore();
  const [status, setStatus] = useState<MfaStatus | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    setFailed(false);
    try { setStatus(await repo.platform.mfa.status()); } catch (e) { setFailed(true); notify(describeError(e), 'error'); }
  }, [repo, notify]);
  useEffect(() => { void reload(); }, [reload]);
  return { api: repo.platform.mfa, status, failed, reload };
}

/** Champ « code à 6 chiffres » et son bouton. `onCode` lève une erreur si le code est refusé. */
function CodeForm({ label, submit, danger, onCode, onCancel }: { label: string; submit: string; danger?: boolean; onCode: (code: string) => Promise<void>; onCancel?: () => void }) {
  const { repo } = useStore();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // après l'ouverture de la fenêtre, qui place d'abord le curseur sur son bouton « Fermer »
  useEffect(() => { const t = setTimeout(() => input.current?.focus(), 0); return () => clearTimeout(t); }, []);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (code.length !== 6) { setError('Le code comporte 6 chiffres.'); return; }
    setBusy(true); setError(undefined);
    try { await onCode(code); } catch (err) { setError(describeError(err)); setCode(''); } finally { setBusy(false); }
  }
  return (
    <form className="mfa-code" noValidate onSubmit={(e) => void send(e)}>
      <label>
        <span>{label}</span>
        <input ref={input} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} aria-invalid={!!error} onChange={(e) => setCode(cleanCode(e.target.value))} />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {repo.mode === 'demo' && <p className="muted small">Démonstration : le code est {DEMO_CODE}.</p>}
      <div className="row">
        {onCancel && <Button onClick={onCancel}>Annuler</Button>}
        <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={busy}>{busy ? 'Vérification…' : submit}</Button>
      </div>
    </form>
  );
}

/** N'affiche son contenu qu'une fois le code vérifié (la base refuse de toute façon les données sans lui). */
export function MfaGate({ title, children }: { title: string; children: ReactNode }) {
  const { api, status, failed, reload } = useMfaStatus();
  if (failed) return <><PageHeader title={title} /><p className="note note-warn">Vérification impossible pour le moment. <Button size="sm" onClick={() => void reload()}>Réessayer</Button></p></>;
  if (status === undefined) return <PageHeader title={title} subtitle="Chargement…" />;
  if (status && !status.ok) {
    return (
      <>
        <PageHeader title={title} />
        <section className="section mfa-gate">
          <h2>Code de vérification</h2>
          <p>Ouvrez votre application de codes et saisissez le code affiché pour Immo-Zen.</p>
          <CodeForm label="Code à 6 chiffres" submit="Continuer" onCode={async (c) => { await api.verify(c); await reload(); }} />
          <p className="muted small">Demandé une fois par appareil, jusqu’à la déconnexion. Vos autres appareils pas encore vérifiés seront déconnectés.</p>
        </section>
      </>
    );
  }
  return (
    <>
      {status && !status.enabled && <p className="note note-warn">L’administration n’est protégée que par votre mot de passe. <a href="#/compte/securite">Activer la double authentification</a></p>}
      {status?.suspended_at && <p className="note note-warn">Double authentification suspendue depuis le {dateTime(status.suspended_at)}. <a href="#/compte/securite">La réactiver</a></p>}
      {children}
    </>
  );
}

type Step = { kind: 'name' } | { kind: 'code-first' } | { kind: 'scan'; enrollment: MfaEnrollment } | { kind: 'suspend' } | { kind: 'remove'; id: string; name: string };

/** Réglage de la double authentification, dans « Mon compte », onglet « Sécurité ». */
export function MfaSettings() {
  const { notify } = useStore();
  const { api, status, reload } = useMfaStatus();
  const [step, setStep] = useState<Step | null>(null);
  const [name, setName] = useState('Mon téléphone');
  const [busy, setBusy] = useState(false);
  if (status === undefined) return <p className="muted">Chargement…</p>;
  if (!status) return <NotAvailable>Mise à jour de la base requise pour la double authentification.</NotAvailable>;
  const { enabled, suspended_at, devices } = status;

  async function done(message: string) { setStep(null); await reload(); notify(message); }
  async function enroll() {
    setBusy(true);
    try { setStep({ kind: 'scan', enrollment: await api.enroll(name.trim() || 'Mon téléphone') }); } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); }
  }
  async function resume() {
    setBusy(true);
    try { await api.resume(); await done('Double authentification réactivée.'); } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(false); }
  }
  const addDevice = () => { setName(enabled ? 'Appareil de secours' : 'Mon téléphone'); setStep({ kind: enabled ? 'code-first' : 'name' }); };

  const titles: Record<Step['kind'], string> = {
    name: enabled ? 'Ajouter un appareil de secours' : 'Activer la double authentification', 'code-first': 'Ajouter un appareil de secours',
    scan: 'Enregistrer l’application de codes', suspend: 'Suspendre la double authentification', remove: 'Retirer un appareil',
  };
  return (
    <Section title={<>Double authentification <Pill tone={!enabled ? 'neutral' : suspended_at ? 'warn' : 'ok'}>{!enabled ? 'Non activée' : suspended_at ? 'Suspendue' : 'Active'}</Pill></>}>
      <p>{!enabled ? 'Un code affiché par votre téléphone est demandé pour ouvrir l’administration, en plus de votre mot de passe.'
        : suspended_at ? `Suspendue depuis le ${dateTime(suspended_at)} : l’administration s’ouvre avec votre seul mot de passe.`
          : 'Un code de votre application est demandé pour ouvrir l’administration.'}</p>
      {enabled && (
        <ul className="plain mfa-devices">{devices.map((d) => (
          <li key={d.id}><span><strong>{d.name}</strong> <span className="muted small">enregistré le {date(d.created_at)}</span></span>
            <Button size="sm" variant="ghost" onClick={() => setStep({ kind: 'remove', id: d.id, name: d.name })}>Retirer</Button></li>
        ))}</ul>
      )}
      <div className="row">
        {!enabled && <Button variant="primary" onClick={addDevice}>Activer</Button>}
        {enabled && suspended_at && <Button variant="primary" disabled={busy} onClick={() => void resume()}>Réactiver</Button>}
        {enabled && !suspended_at && <Button onClick={() => setStep({ kind: 'suspend' })}>Suspendre</Button>}
        {enabled && devices.length < MAX_DEVICES && <Button onClick={addDevice}>Ajouter un appareil de secours</Button>}
      </div>
      {enabled && devices.length === 1 && !suspended_at && <p className="muted small">Un seul appareil : si vous le perdez, l’administration reste fermée jusqu’à une intervention dans Supabase. Ajoutez un appareil de secours.</p>}

      <Modal open={!!step} title={step ? titles[step.kind] : ''} onClose={() => setStep(null)}>
        {step?.kind === 'code-first' && <><p>Saisissez d’abord un code d’un appareil déjà enregistré.</p>
          <CodeForm key="first" label="Code à 6 chiffres" submit="Continuer" onCancel={() => setStep(null)} onCode={async (c) => { await api.verify(c); setStep({ kind: 'name' }); }} /></>}
        {step?.kind === 'name' && (
          <form onSubmit={(e) => { e.preventDefault(); void enroll(); }}>
            <p>Installez une application de codes sur l’appareil : Google Authenticator, Microsoft Authenticator ou votre gestionnaire de mots de passe.</p>
            <TextInput label="Nom de l’appareil" value={name} onChange={setName} maxLength={40} />
            <div className="row mfa-actions"><Button onClick={() => setStep(null)}>Annuler</Button><Button type="submit" variant="primary" disabled={busy}>Afficher le code QR</Button></div>
          </form>
        )}
        {step?.kind === 'scan' && (
          <>
            <ol className="mfa-steps">
              <li>Dans l’application, ajoutez un compte et scannez ce code QR.
                <img className="mfa-qr" src={step.enrollment.qr} alt="Code QR à scanner avec l’application de codes" width={180} height={180} />
                <details><summary>Impossible de scanner ?</summary><p className="small">Saisissez cette clé dans l’application : <code className="mfa-secret">{step.enrollment.secret}</code></p></details></li>
              <li>Saisissez le code qu’elle affiche.</li>
            </ol>
            <CodeForm key={step.enrollment.id} label="Code à 6 chiffres" submit="Enregistrer cet appareil" onCancel={() => setStep(null)}
              onCode={async (c) => { await api.confirm(step.enrollment.id, c); await done(enabled ? 'Appareil de secours enregistré.' : 'Double authentification activée.'); }} />
          </>
        )}
        {step?.kind === 'suspend' && <><p>L’administration s’ouvrira avec votre seul mot de passe, jusqu’à la réactivation. Vos appareils restent enregistrés.</p>
          <CodeForm key="suspend" label="Code à 6 chiffres" submit="Suspendre" danger onCancel={() => setStep(null)} onCode={async (c) => { await api.suspend(c); await done('Double authentification suspendue.'); }} /></>}
        {step?.kind === 'remove' && <><p>« {step.name} » ne donnera plus de code valable.{devices.length === 1 ? ' C’est votre seul appareil : la double authentification sera désactivée.' : ''}</p>
          <CodeForm key="remove" label="Code à 6 chiffres" submit="Retirer" danger onCancel={() => setStep(null)} onCode={async (c) => { await api.remove(step.id, c); await done('Appareil retiré.'); }} /></>}
      </Modal>
    </Section>
  );
}
