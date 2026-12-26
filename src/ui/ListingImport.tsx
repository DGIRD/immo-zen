import { useEffect, useRef, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { FunctionUnavailable } from '../data/platform.ts';
import { htmlToText, listingScore, mergeListing, parseListing, type ListingData, type ListingField } from '../../supabase/functions/_shared/listing.ts';
import { TYPE_LABELS } from '../domain/labels.ts';
import { money } from '../domain/format.ts';
import { Button, Checkbox, Help } from './components.tsx';
import { BookmarkletHelp } from './ListingAddDialog.tsx';
import { extensionVersion, readViaExtension } from '../domain/extensionBridge.ts';
import { base64, sliceForReading } from '../pages/rental/receiptRead.ts';
import { emptyListing, LISTING_MAX_IMAGES, type ListingImage } from '../../supabase/functions/_shared/listing.ts';
import { firstUrl, takeSharedListing } from '../domain/sharedListing.ts';

/** Caractéristiques proposées au remplissage, dans l'ordre d'affichage. */
export const LISTING_APPLY_FIELDS: [ListingField, string][] = [
  ['title', 'Titre'], ['property_type', 'Type'], ['price', 'Prix affiché, frais d’agence inclus'], ['surface', 'Surface'], ['rooms', 'Pièces'],
  ['address', 'Adresse'], ['zip', 'Code postal'], ['city', 'Ville'], ['dpe', 'DPE'], ['copro_charges_annual', 'Charges de copropriété'],
  ['property_tax_annual', 'Taxe foncière'], ['agency_fees', 'Honoraires d’agence (acquéreur)'], ['bedrooms', 'Chambres'], ['floor', 'Étage'], ['furnished', 'Meublé'],
];

/** Paramètre de l'adresse lu une fois (sans abonnement au routeur). */
function readQueryOnce(k: string): string | null {
  const raw = location.hash.split('?')[1] ?? '';
  return new URLSearchParams(raw).get(k);
}

export function listingDisplay(k: ListingField, v: unknown): string {
  if (v === null || v === undefined || v === '' || v === 0 && k !== 'floor') return '—';
  switch (k) {
    case 'price': case 'agency_fees': return money(Number(v));
    case 'copro_charges_annual': case 'property_tax_annual': return `${money(Number(v))} / an`;
    case 'surface': return `${String(v).replace('.', ',')} m²`;
    case 'property_type': return TYPE_LABELS[v as keyof typeof TYPE_LABELS] ?? String(v);
    case 'floor': return Number(v) === 0 ? 'rez-de-chaussée' : `${v}e étage`;
    case 'furnished': return v ? 'oui' : 'non';
    default: return String(v);
  }
}

/**
 * Remplissage d'une fiche de bien depuis une annonce : lecture du lien par la fonction serveur « annonce »,
 * ou analyse d'un texte collé (dans le navigateur, complétée par la lecture assistée si elle est disponible).
 * Rien n'est appliqué sans validation : chaque valeur trouvée est proposée, avec la valeur actuelle en regard.
 */
export function ListingImport({ url, current, onApply, auto }: {
  url: string | null;
  /** Valeurs actuelles de la fiche, pour signaler ce qui serait remplacé. */
  current: Partial<Record<ListingField, unknown>>;
  onApply: (l: ListingData, fields: ListingField[], url: string | null) => void;
  /**
   * Lecture lancée dès l'ouverture (« Ajouter depuis une annonce » ou favori « Envoyer à Immo-Zen ») : lien à lire
   * par le serveur, ou extrait de page déjà lu dans le navigateur de l'utilisateur. Avec `apply`, les valeurs
   * trouvées pour des champs vides sont reprises sans attendre (nouvelle fiche) ; `done` est appelé à la fin.
   */
  auto?: { url: string | null; html: string | null; apply: boolean; done?: () => void } | null;
}) {
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ouverte d'emblée depuis « Ajouter depuis une capture d'écran » (téléphone)
  const [paste, setPaste] = useState(() => readQueryOnce('depuis') === 'capture' || readQueryOnce('depuis') === 'partage');
  const shotsRef = useRef<HTMLDivElement>(null);
  // ouverte pour une capture : la zone de dépôt est amenée à l'écran
  useEffect(() => {
    if (readQueryOnce('depuis') !== 'capture') return;
    // après la remise en haut de page faite au changement d'écran
    const t = setTimeout(() => shotsRef.current?.scrollIntoView({ block: 'center' }), 250);
    return () => clearTimeout(t);
  }, []);
  const [text, setText] = useState('');
  /** Captures d'écran de l'annonce (réduites en JPEG), lues par la lecture assistée. */
  const [shots, setShots] = useState<{ name: string; img: ListingImage; preview: string }[]>([]);
  // lien refusé par le site : la capture devient l'action principale
  const refused = !!error && /refuse la lecture automatique/.test(error);
  useEffect(() => { if (refused) setTimeout(() => shotsRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 100); }, [refused]);
  const [found, setFound] = useState<{ l: ListingData; url: string | null; assisted: boolean } | null>(null);
  const [chosen, setChosen] = useState<Set<ListingField>>(new Set());
  const empty = (v: unknown) => v === null || v === undefined || v === '' || v === 0;

  /** Cochées par défaut : les valeurs trouvées pour des champs encore vides ; décochées si elles remplaceraient une saisie. */
  const defaults = (l: ListingData) => LISTING_APPLY_FIELDS.map(([k]) => k).filter((k) => l[k] !== null && (empty(current[k]) || current[k] === l[k]));
  const nothing = (l: ListingData) => listingScore(l) === 0 && !l.title;
  const NOTHING_MSG = 'Aucune caractéristique reconnue dans cette annonce. Vérifiez le lien ou collez le texte complet de l’annonce.';

  const show = (l: ListingData, finalUrl: string | null, assisted: boolean) => {
    if (nothing(l)) { setError(NOTHING_MSG); return; }
    setFound({ l, url: finalUrl, assisted });
    setChosen(new Set(defaults(l)));
  };

  /** Texte ou page déjà lus dans le navigateur ; lecture assistée par le serveur si des informations clés manquent. */
  async function analyse(input: { text?: string; html?: string }): Promise<{ l: ListingData; assisted: boolean }> {
    let l = parseListing(input);
    let assisted = false;
    if ((l.price === null || l.surface === null || listingScore(l) < 5) && store.repo.mode !== 'demo') {
      const text = input.text ?? htmlToText(input.html ?? '');
      try { const r = await store.repo.platform.readListing({ text: text.slice(0, 50_000) }); l = mergeListing(l, r.listing, 'lecture assistée'); assisted = r.assisted; }
      catch (e) { if (!(e instanceof FunctionUnavailable)) console.warn('lecture assistée', e); }
    }
    return { l, assisted };
  }

  /**
   * Lecture d'un lien : par l'extension Immo-Zen si elle est installée (la page est ouverte dans le navigateur de
   * l'utilisateur, comme dans une visite normale), sinon, ou pour un site qu'elle ne couvre pas, par le serveur.
   */
  async function readLink(u: string): Promise<{ l: ListingData; url: string | null; assisted: boolean }> {
    if (extensionVersion()) {
      const r = await readViaExtension(u);
      if (r.ok) { const a = await analyse({ html: r.html }); if (!nothing(a.l)) return { ...a, url: r.url }; }
      else if (r.reason === 'captcha') throw new Error('Le site de l’annonce a demandé une vérification qui n’a pas été faite. Réessayez, ou collez le texte de l’annonce.');
    }
    const r = await store.repo.platform.readListing({ url: u });
    return { l: r.listing, url: r.url ?? u, assisted: r.assisted };
  }

  // lecture automatique à l'ouverture (une seule fois, y compris en double rendu de développement)
  const started = useRef(false);
  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true;
    void (async () => {
      setBusy(true); setError(null);
      try {
        let res: { l: ListingData; url: string | null; assisted: boolean };
        if (auto.html) { const a = await analyse({ html: auto.html }); res = { ...a, url: auto.url }; }
        else if (auto.url) res = await readLink(auto.url);
        else return;
        if (nothing(res.l)) { setError(NOTHING_MSG); setPaste(true); return; }
        // nouvelle fiche : le type affiché n'est qu'une valeur par défaut, celui de l'annonce le remplace
        const fields = [...new Set([...defaults(res.l), ...(res.l.property_type ? ['property_type' as const] : [])])];
        if (auto.apply && fields.length) {
          onApply(res.l, fields, res.url);
        } else show(res.l, res.url, res.assisted);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setPaste(true); // repli : texte collé
      } finally { setBusy(false); auto.done?.(); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function readUrl() {
    setError(null); setFound(null);
    const u = (url ?? '').trim();
    if (!/^https?:\/\//i.test(u)) { setError('Collez d’abord le lien de l’annonce (commençant par https://) dans « Lien de l’annonce ».'); return; }
    setBusy(true);
    try {
      const r = await readLink(u);
      show(r.l, r.url, r.assisted);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPaste(true); // repli : texte collé
    } finally { setBusy(false); }
  }

  /** Ajoute des captures (fichiers choisis, déposés ou collés) : réduites à 2 000 px en JPEG avant l'envoi. */
  async function addShots(files: File[]) {
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return [];
    setError(null);
    let room = LISTING_MAX_IMAGES - shots.length;
    if (room <= 0) { setError('Assez de captures : retirez-en une pour en ajouter.'); return []; }
    const added: typeof shots = [];
    for (const f of imgs) {
      if (room <= 0) { setError('Assez de captures : seules les premières sont lues.'); break; }
      // capture longue : découpée en morceaux lisibles (comptent chacun pour une image)
      const parts = await sliceForReading(f, room);
      if (!parts.length) { setError(`Image illisible : ${f.name || 'capture'}. Utilisez une capture PNG ou JPEG.`); continue; }
      for (const p of parts) {
        added.push({ name: f.name || 'capture', img: { media_type: 'image/jpeg', data: await base64(p) }, preview: URL.createObjectURL(p) });
      }
      room -= parts.length;
    }
    setShots((s) => [...s, ...added].slice(0, LISTING_MAX_IMAGES));
    return added;
  }
  useEffect(() => () => { for (const s of shots) URL.revokeObjectURL(s.preview); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Captures lues par la lecture assistée (avec le texte s'il y en a) ; null et message si rien n'est lu. */
  async function readShots(images: ListingImage[], withText: string): Promise<ListingData | null> {
    try {
      const r = await store.repo.platform.readListing({ images, ...(withText.trim() ? { text: withText.slice(0, 50_000) } : {}) });
      const local = withText.trim() ? parseListing({ text: withText }) : null;
      const l = local ? mergeListing(local, r.listing, 'lecture assistée') : r.listing;
      if (nothing(l)) { setError('Aucune caractéristique reconnue sur la capture. Essayez une capture plus nette, montrant le prix et la surface.'); return null; }
      return l;
    } catch (e) {
      setError(e instanceof FunctionUnavailable ? 'La lecture des captures n’est pas disponible ici : collez le texte de l’annonce.' : e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  /** Nouvelle fiche : valeurs trouvées reprises sans attendre (champs vides et type) ; fiche existante : proposées. */
  function applyOrShow(l: ListingData, finalUrl: string | null, assisted: boolean) {
    const fields = [...new Set([...defaults(l), ...(l.property_type ? ['property_type' as const] : [])])];
    if (location.hash.startsWith('#/bien/nouveau') && fields.length) { onApply(l, fields, finalUrl); setPaste(false); setText(''); }
    else show(l, finalUrl, assisted);
  }

  // annonce reçue par « Partager » (Android) : captures lues par l'IA, sinon lien, sinon texte
  const shareStarted = useRef(false);
  useEffect(() => {
    if (readQueryOnce('depuis') !== 'partage' || shareStarted.current) return;
    shareStarted.current = true;
    void (async () => {
      const sh = await takeSharedListing();
      if (!sh) return;
      setBusy(true); setError(null);
      try {
        const words = [sh.title, sh.text].filter((t) => t && t !== sh.url).join('\n').trim();
        const link = firstUrl(sh.url, sh.text, sh.title);
        if (sh.files.length) {
          const added = await addShots(sh.files);
          if (!added.length) return;
          const l = await readShots(added.map((a) => a.img), words);
          if (l) { applyOrShow(l, link, true); setShots([]); }
          return;
        }
        if (link) {
          try {
            const r = await readLink(link);
            if (nothing(r.l)) throw new Error(NOTHING_MSG);
            applyOrShow(r.l, r.url, r.assisted);
          } catch (e) {
            onApply(emptyListing(), [], link); // le lien est gardé sur la fiche
            if (words.replace(link, '').trim().length > 40) { const a = await analyse({ text: words }); if (!nothing(a.l)) { applyOrShow(a.l, link, a.assisted); return; } }
            const msg = e instanceof Error ? e.message : String(e);
            setError(/refuse la lecture automatique/.test(msg)
              ? 'Le site de l’annonce refuse la lecture automatique du lien. Sur l’annonce, faites une capture d’écran puis « Capturer plus » pour prendre toute la page, et choisissez-la ci-dessous (ou « Partager » › Immo-Zen) : la fiche se remplit.'
              : msg);
          }
          return;
        }
        if (words) { setText(words); const a = await analyse({ text: words }); if (nothing(a.l)) setError(NOTHING_MSG); else applyOrShow(a.l, null, a.assisted); }
      } finally { setBusy(false); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function readText() {
    setError(null); setFound(null);
    if (!shots.length && text.trim().length < 20) { setError('Collez le texte de l’annonce (titre, prix, surface, description…) ou déposez une capture d’écran.'); return; }
    setBusy(true);
    try {
      if (shots.length) {
        const l = await readShots(shots.map((s) => s.img), text);
        if (l) show(l, null, true);
        return;
      }
      const { l, assisted } = await analyse({ text });
      show(l, null, assisted);
    } finally { setBusy(false); }
  }

  return (
    <div className="listing-import" role="region" aria-label="Remplir depuis l’annonce">
      <div className="row">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void readUrl()}>{busy && !paste ? (extensionVersion() ? 'Lecture dans votre navigateur…' : 'Lecture de l’annonce…') : 'Remplir depuis l’annonce'}</Button>
        <button type="button" className="link small" onClick={() => setPaste((p) => !p)} aria-expanded={paste}>{paste ? 'Masquer le texte et les captures' : 'ou coller le texte, ou déposer une capture'}</button>
      </div>
      <Help>Immo-Zen lit l’annonce et propose prix, surface, pièces, adresse, DPE, charges et taxe foncière. Vous choisissez ce qui est repris.</Help>
      {paste && (
        <div className="field field-full">
          <label htmlFor="listing-text">Texte de l’annonce</label>
          <textarea id="listing-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} maxLength={50_000}
            onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); void addShots(f); } }}
            placeholder="Sur la page de l’annonce : tout sélectionner (Ctrl+A ou ⌘A), copier, puis coller ici. Une capture d’écran se colle aussi ici." />
          <div ref={shotsRef} className="listing-shots" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addShots([...e.dataTransfer.files]); }}>
            <label className={`btn btn-sm ${refused ? 'btn-primary' : 'btn-secondary'}`}>
              {refused ? 'Choisir la capture de l’annonce' : 'Déposer une capture d’écran'}
              <input type="file" accept="image/*" multiple hidden aria-label="Captures d’écran de l’annonce"
                onChange={(e) => { void addShots([...(e.target.files ?? [])]); e.target.value = ''; }} />
            </label>
            <span className="muted small">Une capture longue de l’annonce suffit (sur Android : capture d’écran, puis « Capturer plus »). Prix, surface, pièces, adresse, DPE, charges.</span>
            {shots.length > 0 && <ul className="listing-shot-list">{shots.map((s, i) => (
              <li key={s.preview}><img src={s.preview} alt={`Capture ${i + 1}`} />
                <button type="button" className="icon-btn" aria-label={`Retirer la capture ${i + 1}`} onClick={() => { URL.revokeObjectURL(s.preview); setShots((x) => x.filter((_, j) => j !== i)); }}>×</button></li>
            ))}</ul>}
          </div>
          <div className="row"><Button size="sm" disabled={busy} onClick={() => void readText()}>{busy ? 'Analyse…' : shots.length ? `Analyser ${shots.length > 1 ? 'les captures' : 'la capture'}` : 'Analyser le texte'}</Button></div>
        </div>
      )}
      {error && <p className="form-error small" role="alert">{error}</p>}
      {error && paste && /refuse la lecture automatique/.test(error) && <BookmarkletHelp />}
      {found && (
        <div className="listing-found">
          <p className="small"><strong>{[...chosen].length} caractéristique{chosen.size > 1 ? 's' : ''} à reprendre</strong>
            {found.assisted ? ' · complétées par la lecture assistée : vérifiez-les' : ''}. Décochez ce que vous ne voulez pas reprendre.</p>
          <div className="dt-scroll"><table className="dt-table compact">
            <thead><tr><th><span className="sr-only">Reprendre</span></th><th>Caractéristique</th><th>Dans l’annonce</th><th>Actuellement</th></tr></thead>
            <tbody>{LISTING_APPLY_FIELDS.filter(([k]) => found.l[k] !== null).map(([k, label]) => (
              <tr key={k}>
                <td><Checkbox label={`Reprendre : ${label}`} checked={chosen.has(k)} onChange={(on) => setChosen((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; })} /></td>
                <td>{label}{found.l.sources[k] === 'lecture assistée' && <span className="pill pill-neutral" title="Valeur trouvée par la lecture assistée">IA</span>}</td>
                <td><strong>{listingDisplay(k, found.l[k])}</strong></td>
                <td className="muted">{empty(current[k]) ? '—' : listingDisplay(k, current[k])}{!empty(current[k]) && current[k] !== found.l[k] && <span className="small"> (remplacé si coché)</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="row">
            <Button size="sm" variant="primary" disabled={!chosen.size} onClick={() => { onApply(found.l, [...chosen], found.url); setFound(null); setText(''); setShots([]); setPaste(false); }}>Reprendre dans la fiche ({chosen.size})</Button>
            <Button size="sm" variant="ghost" onClick={() => setFound(null)}>Ignorer</Button>
          </div>
          <Help>Les valeurs reprises restent modifiables. Vérifiez-les avec l’agence : une annonce peut être incomplète ou ancienne.</Help>
        </div>
      )}
    </div>
  );
}
