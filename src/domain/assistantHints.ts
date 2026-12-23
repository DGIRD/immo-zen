/**
 * Assistant : ce qu'il propose à l'ouverture, selon l'écran affiché. D'abord la prochaine chose utile à faire
 * (mêmes actions que l'Accueil, limitées à l'écran), puis deux ou trois demandes toutes prêtes.
 */
import type { HomeAction, HomeKind } from './home.ts';

const ALL: HomeKind[] = ['loyer', 'visite', 'relance_a_valider', 'quittances', 'relance', 'tache', 'revision'];
const PAGE_KINDS: Record<string, HomeKind[]> = {
  dashboard: ALL,
  biens: ['loyer', 'quittances', 'revision'],
  prospection: ['visite', 'relance', 'tache'],
  simulateur: ['visite', 'relance', 'tache'],
  locataires: ['relance_a_valider', 'loyer', 'revision', 'quittances'],
  loyers: ['loyer', 'quittances', 'relance_a_valider', 'revision'],
  contacts: ['relance'],
};

/** Action la plus utile sur cet écran (null : rien à faire, ou écran sans action). `actions` est déjà trié par urgence. */
export function adviceFor(page: string, actions: HomeAction[]): HomeAction | null {
  const kinds = PAGE_KINDS[page];
  return kinds ? actions.find((a) => kinds.includes(a.kind) && (page !== 'contacts' || a.key.startsWith('contact:'))) ?? null : null;
}

/** Demandes proposées quand l'assistant IA répond : une question sur les données de l'écran, puis une chose à préparer. */
export const PAGE_REQUESTS: Record<string, string[]> = {
  dashboard: ['Où en sont mes loyers ce mois-ci ?', 'Quel bien me rapporte le moins ?', 'J’ai reçu un loyer'],
  biens: ['Quel est mon cash-flow par bien ?', 'Combien me reste-t-il à rembourser ?', 'Prépare un nouveau bail'],
  prospection: ['Compare mes deux meilleurs projets', 'Quel loyer demander pour un 40 m² ?', 'Ajoute un projet depuis une annonce'],
  simulateur: ['Compare mes deux meilleurs projets', 'Quel loyer demander pour un 40 m² ?'],
  societes: ['Quels biens sont détenus par une société ?', 'Que coûte le passage d’un bien en société ?'],
  structures: ['Quelle différence entre LMNP et SCI à l’IS ?', 'Que coûte le passage d’un bien en société ?'],
  'creer-sci': ['Combien coûte la création d’une SCI ?', 'Quelles pièces faut-il pour créer une SCI ?'],
  documents: ['Quels documents ai-je rangés récemment ?', 'Comment demander l’attestation d’assurance du locataire ?'],
  signatures: ['Comment faire signer un bail à distance ?', 'Où en sont mes baux ?'],
  locataires: ['Quels loyers puis-je réviser ?', 'Prépare une relance', 'Prépare un nouveau bail'],
  candidatures: ['Quelles pièces demander à un candidat ?', 'Prépare un nouveau bail'],
  loyers: ['Quelles quittances dois-je encore émettre ?', 'J’ai reçu un loyer', 'Quels loyers restent impayés ?'],
  depenses: ['Combien ai-je dépensé cette année, par bien ?', 'Quels travaux ai-je faits par bien ?', 'Ajoute une dépense'],
  fiscal: ['Quelles cases remplir pour ma déclaration ?', 'Combien de loyers ai-je encaissés cette année ?'],
  contacts: ['Comment ajouter un contact ?', 'Résume mes projets d’achat'],
  compte: ['Quel est le prix de l’abonnement ?', 'À quoi servent les informations personnelles ?'],
  parametres: ['Comment changer les valeurs par défaut de la simulation ?', 'Comment sauvegarder mes données ?'],
};
