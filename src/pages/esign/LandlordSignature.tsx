import { useEffect, useState } from 'react';
import { useStore } from '../../data/store.tsx';
import { describeError } from '../../data/repo.ts';
import type { LandlordSignature } from '../../data/esign.ts';
import { dateTime } from '../../domain/format.ts';
import { Button, TextInput } from '../../ui/components.tsx';
import { imageFileToSignature, SignaturePad } from '../../ui/SignaturePad.tsx';

/** Signature du bailleur : affichée, remplacée ou supprimée ; apposée sur chaque bail envoyé en signature électronique. */
export function LandlordSignatureEditor({ onSaved, compact }: { onSaved?: (s: LandlordSignature | null) => void; compact?: boolean }) {
  const { repo, notify } = useStore();
  const api = repo.platform.esign;
  const [current, setCurrent] = useState<LandlordSignature | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.landlordSignature().then((s) => { if (!live) return; setCurrent(s); setName(s?.signer_name ?? ''); if (!s) setEditing(true); onSaved?.(s); })
      .catch((e) => { if (live) { setCurrent(null); setError(describeError(e)); } });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  async function save() {
    if (!png) return;
    setBusy(true); setError(null);
    try {
      await api.saveLandlordSignature(png, name);
      const s = await api.landlordSignature();
      setCurrent(s); setEditing(false); setPng(null); onSaved?.(s);
      notify('Signature enregistrée : elle sera apposée sur les baux que vous envoyez en signature électronique.');
    } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true); setError(null);
    try { await api.removeLandlordSignature(); setCurrent(null); setEditing(true); onSaved?.(null); notify('Signature supprimée.'); }
    catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  }
  async function importFile(f: File | undefined) {
    if (!f) return;
    setError(null);
    try { const s = await imageFileToSignature(f); if (!s) setError('Aucune signature détectée dans l’image (fond clair et trait foncé attendus).'); else setPng(s); }
    catch (e) { setError((e as Error).message); }
  }

  if (current === undefined) return <p className="muted small">Chargement de votre signature…</p>;
  return (
    <div className="landlord-signature">
      {current && !editing ? (
        <>
          <div className="sign-preview"><img src={current.image} alt="Votre signature enregistrée" /></div>
          <p className="muted small">Signature {current.signer_name ? `de ${current.signer_name}, ` : ''}enregistrée le {dateTime(current.updated_at)}.</p>
          <div className="row-actions">
            <Button size="sm" onClick={() => setEditing(true)}>Remplacer</Button>
            {!compact && <Button size="sm" variant="ghost" onClick={() => void remove()} disabled={busy}>Supprimer</Button>}
          </div>
        </>
      ) : (
        <>
          {!compact && <p className="muted small">Signez une fois dans le cadre (au doigt sur téléphone ou tablette, à la souris sur ordinateur), ou importez une image de votre signature sur fond blanc. Elle sera apposée, avec la date et l’heure, sur chaque bail que vous envoyez en signature électronique.</p>}
          {png ? <div className="sign-preview"><img src={png} alt="Aperçu de la signature" /></div> : <SignaturePad onChange={setPng} />}
          <div className="grid">
            <TextInput label="Nom du signataire (facultatif)" value={name} onChange={setName} maxLength={200} hint="Par défaut, le nom du bailleur indiqué sur le bail." />
          </div>
          <div className="row-actions">
            <Button variant="primary" size="sm" onClick={() => void save()} disabled={!png || busy}>Enregistrer ma signature</Button>
            {png && <Button size="sm" variant="ghost" onClick={() => setPng(null)}>Recommencer</Button>}
            <Button size="sm" variant="ghost" onClick={() => {
              // champ de fichier créé à la demande (aucun champ caché permanent dans la page)
              const input = document.createElement('input');
              input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp';
              input.onchange = () => void importFile(input.files?.[0]);
              input.click();
            }}>Importer une image</Button>
            {current && <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setPng(null); }}>Annuler</Button>}
          </div>
        </>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}
