/**
 * Assistant : écrans de l'application vers lesquels une réponse peut renvoyer (boutons sous la réponse).
 * Le modèle termine sa réponse par un repère [[ecran:loyers]], [[bien:identifiant]] ou [[bail:identifiant]] ; seuls les écrans
 * de cette liste sont acceptés, tout autre repère est retiré sans bouton. Un test vérifie que chaque chemin existe.
 */
export interface ScreenLink { label: string; path: string }

export const SCREENS = {
  accueil: { label: 'Accueil', path: '/' },
  biens: { label: 'Biens détenus', path: '/biens' },
  projets: { label: 'Projets d’achat', path: '/prospection' },
  nouveau_projet: { label: 'Ajouter un projet d’achat', path: '/bien/nouveau' },
  nouveau_bien: { label: 'Ajouter un bien détenu', path: '/bien/nouveau?mode=owned' },
  societes: { label: 'Sociétés', path: '/societes' },
  choisir_structure: { label: 'Choisir la structure', path: '/structures' },
  creer_sci: { label: 'Créer une SCI', path: '/creer-sci' },
  documents: { label: 'Documents', path: '/documents' },
  signatures: { label: 'Signatures', path: '/signatures' },
  locataires: { label: 'Locataires et baux', path: '/locataires' },
  nouveau_bail: { label: 'Nouveau bail', path: '/baux/nouveau' },
  candidatures: { label: 'Candidatures', path: '/candidatures' },
  loyers: { label: 'Loyers et paiements', path: '/loyers' },
  quittances: { label: 'Quittances à émettre', path: '/loyers?afficher=a_traiter' },
  depenses: { label: 'Dépenses', path: '/depenses' },
  declaration: { label: 'Déclaration fiscale', path: '/declaration' },
  contacts: { label: 'Contacts', path: '/contacts' },
  compte: { label: 'Mon compte', path: '/compte' },
  abonnement: { label: 'Mon abonnement', path: '/abonnement' },
  parametres: { label: 'Paramètres', path: '/parametres' },
} as const satisfies Record<string, ScreenLink>;
export type ScreenKey = keyof typeof SCREENS;

const MARK = /\[\[\s*([a-z]+)\s*:\s*([^\]\s]+)\s*\]\]/gi;
const ID = /^[0-9a-z-]{1,64}$/i;

/** Retire les repères du texte et renvoie les boutons (trois au plus, sans doublon). */
export function splitScreens(answer: string, fallback: ScreenKey[] = []): { text: string; links: ScreenLink[] } {
  const links: ScreenLink[] = [];
  const add = (l: ScreenLink) => { if (links.length < 3 && !links.some((x) => x.path === l.path)) links.push(l); };
  const text = answer.replace(MARK, (_m, kind: string, value: string) => {
    const k = kind.toLowerCase();
    if (k === 'ecran' && Object.hasOwn(SCREENS, value)) add(SCREENS[value as ScreenKey]);
    else if (k === 'bien' && ID.test(value)) add({ label: 'Ouvrir la fiche du bien', path: `/bien/${value}` });
    else if (k === 'bail' && ID.test(value)) add({ label: 'Ouvrir le bail', path: `/baux/${value}` });
    return '';
  }).replace(/\[\[[^\]]*\]\]/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!links.length) for (const k of fallback) add(SCREENS[k]);
  return { text, links };
}
