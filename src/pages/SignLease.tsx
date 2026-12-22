import { useEffect, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { describeError } from '../data/repo.ts';
import type { PublicView } from '../data/esign.ts';
import { parisDateTime } from '../../supabase/functions/_shared/esignPdf.ts';
import { Button, Checkbox, TextInput } from '../ui/components.tsx';
import { SignaturePad } from '../ui/SignaturePad.tsx';
import { openFile } from './esign/SignRequests.tsx';

/** Page publique de signature d'un bail ou d'un document de création de SCI : le locataire n'a pas besoin de compte (lien personnel + code par e-mail). */
export function SignLeasePage({ token }: { token: string }) {
  const { repo } = useStore();
  const api = repo.platform.esign;
  const [view, setView] = useState<PublicView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [codeInfo, setCodeInfo] = useState<{ email: string; demoCode?: string } | null>(null);
  const [code, setCode] = useState('');
  const [png, setPng] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try { setView(await api.view(token)); setLoadError(null); } catch (e) { setLoadError(describeError(e)); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [token]);

  async function read() {
    if (!view?.pdf_url) return;
    setOpened(true);
    try { await openFile(view.pdf_url); } catch { /* onglet bloqué : le lien reste disponible */ }
  }
  async function askCode() {
    setBusy(true); setError(null);
    try { setCodeInfo(await api.sendCode(token)); } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  }
  async function sign() {
    if (!png) return;
    setBusy(true); setError(null);
    try { await api.sign(token, { code, image: png, consent }); await load(); } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  }

  const header = (
    <div className="sign-page-brand">
      <svg viewBox="0 0 32 32" aria-hidden="true" className="brand-mark"><path d="M4 17 16 6l12 11" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/><path d="M9 26h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"/><circle cx="16" cy="19" r="2.4" fill="currentColor"/></svg>
      <span>Immo-Zen · Signature électronique</span>
    </div>
  );
  if (loadError) return <main className="sign-page">{header}<h1>Lien de signature</h1><p className="form-error" role="alert">{loadError}</p></main>;
  if (!view) return <main className="sign-page">{header}<p className="muted">Chargement du document…</p></main>;
  const r = view.request;
  const lease = (r.kind ?? 'bail') === 'bail';
  const others = view.signers.filter((s) => s.role !== 'bailleur' && s.name !== view.signer.name);
  const W = lease
    ? { doc: 'le bail', Doc: 'Bail', from: 'Bailleur', by: 'le bailleur', others: 'les autres locataires', read: 'Lisez l’intégralité du contrat avant de le signer.' }
    : { doc: 'le document', Doc: 'Document', from: 'Envoyé par', by: 'l’expéditeur', others: 'les autres signataires', read: 'Lisez l’intégralité du document avant de le signer.' };

  return (
    <main className="sign-page">
      {header}
      <h1>{r.title}</h1>
      <p className="muted">{W.from} : {r.landlord_name} · Signataire : <strong>{view.signer.name}</strong></p>

      <ul className="sign-signers">
        {view.signers.map((s, i) => (
          <li key={i}>
            <span className={s.signed_at ? 'sign-ok' : 'sign-wait'} aria-hidden="true">{s.signed_at ? '✓' : '…'}</span>
            <span>{s.name} <span className="muted small">{s.role === 'signataire' ? '' : `(${s.role})`}</span><br />
              <span className="small">{s.signed_at ? `Signé le ${parisDateTime(s.signed_at)} (heure de Paris)` : 'En attente de signature'}</span></span>
          </li>
        ))}
      </ul>

      {r.status === 'signe' ? (
        <div className="note" role="status">
          <p><strong>{W.Doc} signé par {lease ? 'toutes les parties' : 'tous les signataires'}</strong>{r.completed_at ? ` le ${parisDateTime(r.completed_at)} (heure de Paris)` : ''}. Un exemplaire vous a été envoyé par e-mail, avec le dossier de preuve.</p>
          {view.pdf_url && <Button variant="primary" onClick={() => void openFile(view.pdf_url!)}>Télécharger {W.doc} signé</Button>}
        </div>
      ) : r.status === 'annule' ? (
        <p className="form-error" role="alert">{lease ? 'Le bailleur' : 'L’expéditeur'} a annulé cette signature. Rapprochez-vous de lui si besoin.</p>
      ) : r.status === 'expire' ? (
        <p className="form-error" role="alert">Ce lien a expiré : demandez à {W.by} de vous renvoyer {W.doc} à signer.</p>
      ) : view.signed ? (
        <div className="note" role="status">
          <p><strong>Vous avez signé {W.doc} le {parisDateTime(view.signer.signed_at!)} (heure de Paris).</strong> {others.some((s) => !s.signed_at) ? `${W.Doc} sera complet quand ${W.others} auront signé : vous recevrez alors ${W.doc} signé par e-mail.` : ''}</p>
        </div>
      ) : (
        <ol className="sign-steps">
          <li>
            <h2>Lire {W.doc}</h2>
            <p className="small">{W.read} Il s’ouvre dans un nouvel onglet (PDF).</p>
            <Button variant={opened ? 'secondary' : 'primary'} onClick={() => void read()} disabled={!view.pdf_url}>{opened ? `Relire ${W.doc}` : `Ouvrir ${W.doc}`}</Button>
          </li>
          <li>
            <h2>Recevoir votre code</h2>
            <p className="small">Un code à usage unique est envoyé à votre adresse e-mail ({view.signer.email}). Il confirme que c’est bien vous qui signez.</p>
            {codeInfo ? (
              <>
                <p className="small" role="status">Code envoyé à {codeInfo.email}. Il est valable 10 minutes.{codeInfo.demoCode ? ` Mode démonstration : votre code est ${codeInfo.demoCode}.` : ''}</p>
                <div className="grid"><TextInput label="Code reçu par e-mail" value={code} onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} autoComplete="one-time-code" /></div>
                <Button size="sm" variant="ghost" onClick={() => void askCode()} disabled={busy}>Renvoyer un code</Button>
              </>
            ) : <Button onClick={() => void askCode()} disabled={busy || !opened} title={!opened ? `Ouvrez d’abord ${W.doc}` : undefined}>Recevoir mon code</Button>}
          </li>
          <li>
            <h2>Signer</h2>
            <SignaturePad onChange={setPng} label="Signez dans le cadre avec le doigt ou la souris" />
            <Checkbox label={view.consent_text} checked={consent} onChange={setConsent} />
            <Button variant="primary" onClick={() => void sign()} disabled={busy || !opened || !png || !consent || code.length !== 6}>{busy ? 'Signature…' : `Signer ${W.doc}`}</Button>
            <p className="muted small">La date et l’heure de votre signature sont enregistrées par le serveur Immo-Zen et figurent sur {W.doc} signé, avec un dossier de preuve (signature électronique simple, règlement eIDAS et article 1367 du Code civil).</p>
          </li>
        </ol>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="muted small">{lease ? 'Une question sur le bail ? Contactez votre bailleur.' : 'Une question sur le document ? Contactez la personne qui vous l’a envoyé.'} Sur le service de signature : contact@immo-zen.fr</p>
    </main>
  );
}
