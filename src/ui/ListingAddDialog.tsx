import { useEffect, useRef, useState } from 'react';
import { bookmarkletCode, cleanListingUrl } from '../domain/listingHandoff.ts';
import { EXTENSION_STORE_URL, extensionVersion, isTouchDevice } from '../domain/extensionBridge.ts';
import { Button, Modal, TextInput } from './components.tsx';
import { navigate } from './router.ts';

/**
 * « Ajouter depuis une annonce » : le lien collé ouvre une nouvelle fiche, remplie dès l'ouverture.
 * Propose aussi le favori « Envoyer à Immo-Zen » pour les portails qui refusent la lecture par le serveur.
 */
export function ListingAddDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const go = () => {
    const u = cleanListingUrl(url);
    if (!u) { setError('Collez le lien complet de l’annonce, commençant par https://.'); return; }
    onClose();
    setUrl(''); setError(null);
    navigate(`/bien/nouveau?annonce=${encodeURIComponent(u)}`);
  };
  return (
    <Modal open={open} title="Ajouter depuis une annonce" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" onClick={go}>Lire l’annonce</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); go(); }}>
        <TextInput label="Lien de l’annonce" type="url" full value={url} onChange={(v) => { setUrl(v); setError(null); }} error={error ?? undefined}
          placeholder="https://" hint="Immo-Zen lit l’annonce et remplit la fiche : prix, surface, pièces, adresse, DPE, charges, taxe foncière. Vérifiez ensuite chaque valeur." />
      </form>
      {extensionVersion()
        ? <p className="muted small">Extension Immo-Zen installée : SeLoger, Leboncoin et les autres portails sont lus dans votre navigateur.</p>
        : isTouchDevice()
          ? <div className="bookmarklet-help">
              <h3>Sur téléphone : une capture d’écran suffit</h3>
              <p className="small">SeLoger, Leboncoin et quelques sites refusent la lecture automatique. Faites une capture d’écran de l’annonce (prix, surface, pièces visibles), puis déposez-la : Immo-Zen remplit la fiche.</p>
              <p><Button size="sm" onClick={() => { onClose(); navigate('/bien/nouveau?depuis=capture'); }}>Ajouter depuis une capture d’écran</Button></p>
            </div>
          : <BookmarkletHelp />}
    </Modal>
  );
}

/** Lien à glisser dans la barre de favoris (ordinateur). */
export function BookmarkletHelp() {
  const ref = useRef<HTMLAnchorElement>(null);
  // React bloque les liens « javascript: » écrits dans le rendu : l'adresse du favori est posée après coup
  useEffect(() => { ref.current?.setAttribute('href', bookmarkletCode(location.origin + location.pathname)); }, []);
  return (
    <div className="bookmarklet-help">
      {EXTENSION_STORE_URL && <p className="extension-promo small"><strong>Le plus simple : l’extension Immo-Zen</strong> pour Chrome et Edge. Une fois installée, coller le lien suffit, même pour SeLoger et Leboncoin.{' '}
        <a className="btn btn-primary btn-sm" href={EXTENSION_STORE_URL} target="_blank" rel="noopener noreferrer">Installer l’extension</a></p>}
      <h3>{EXTENSION_STORE_URL ? 'Sans extension : le favori « Envoyer à Immo-Zen »' : 'SeLoger, Leboncoin… : le favori « Envoyer à Immo-Zen »'}</h3>
      <p className="small">Certains sites refusent la lecture automatique. Sur ordinateur, glissez ce bouton dans votre barre de favoris, une seule fois :</p>
      <p><a ref={ref} className="btn btn-secondary btn-sm bookmarklet" onClick={(e) => e.preventDefault()} draggable
        title="Glissez ce bouton dans la barre de favoris (ne cliquez pas ici)">Envoyer à Immo-Zen</a></p>
      <p className="muted small">Ensuite, sur la page d’une annonce, cliquez sur ce favori : Immo-Zen s’ouvre avec une nouvelle fiche remplie. La page est lue par votre navigateur, comme vous la voyez, puis analysée par Immo-Zen. Sans favori, déposez une capture d’écran de l’annonce ou collez son texte dans la fiche.</p>
    </div>
  );
}
