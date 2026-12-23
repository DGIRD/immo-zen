/** Navigation : les cinq menus, leurs onglets (dix pages) et les pages rattachées à un onglet. */
export interface NavItem {
  key: string;
  label: string;
  path: string;
  /** Lot de livraison si la rubrique n'est pas encore disponible. */
  plannedLot?: 2 | 3;
  /** Visible des seuls administrateurs. */
  adminOnly?: boolean;
  /** Rubrique du menu à laquelle la page appartient (sous-onglet). */
  section?: Section;
  /** Page rattachée à un onglet (ex. « Créer une SCI » dans Sociétés) : affichée en second niveau, sous cet onglet. */
  parent?: string;
  /** Hors du menu principal : menu du compte (et tiroir sur téléphone). */
  account?: boolean;
}
export type Section = 'accueil' | 'biens' | 'locataires' | 'loyers' | 'gestion' | 'impots';

/** Les cinq menus. */
export const SECTIONS: { key: Section; label: string; path: string; adminOnly?: boolean }[] = [
  { key: 'accueil', label: 'Accueil', path: '/' },
  { key: 'biens', label: 'Mes biens', path: '/biens' },
  { key: 'locataires', label: 'Locataires', path: '/locataires' },
  { key: 'loyers', label: 'Loyers et dépenses', path: '/loyers' },
  // gestion déléguée : administrateur seul tant que la carte professionnelle G n'est pas délivrée (rien sur le site vitrine)
  { key: 'gestion', label: 'Gestion déléguée', path: '/gestion', adminOnly: true },
  { key: 'impots', label: 'Impôts', path: '/declaration' },
];

/** Toutes les pages, avec leur menu ; les onglets d'un menu suivent cet ordre. */
export const NAV: NavItem[] = [
  { key: 'dashboard', label: 'Accueil', path: '/', section: 'accueil' },
  { key: 'biens', label: 'Biens détenus', path: '/biens', section: 'biens' },
  { key: 'prospection', label: 'Projets d’achat', path: '/prospection', section: 'biens' },
  { key: 'societes', label: 'Sociétés', path: '/societes', section: 'biens' },
  { key: 'structures', label: 'Choisir la structure', path: '/structures', section: 'biens', parent: 'societes' },
  { key: 'creer-sci', label: 'Créer une SCI', path: '/creer-sci', section: 'biens', parent: 'societes' },
  { key: 'documents', label: 'Documents', path: '/documents', section: 'biens' },
  { key: 'signatures', label: 'Signatures', path: '/signatures', section: 'biens', parent: 'documents' },
  { key: 'locataires', label: 'Locataires et baux', path: '/locataires', section: 'locataires' },
  { key: 'candidatures', label: 'Candidatures', path: '/candidatures', section: 'locataires' },
  { key: 'loyers', label: 'Loyers et paiements', path: '/loyers', section: 'loyers' },
  { key: 'depenses', label: 'Dépenses', path: '/depenses', section: 'loyers' },
  { key: 'gestion', label: 'Gestion déléguée', path: '/gestion', adminOnly: true, section: 'gestion' },
  { key: 'fiscal', label: 'Déclaration fiscale', path: '/declaration', section: 'impots' },
  { key: 'compte', label: 'Mon compte', path: '/compte', account: true },
  { key: 'contacts', label: 'Contacts', path: '/contacts', account: true },
  { key: 'parametres', label: 'Paramètres', path: '/parametres', account: true },
  { key: 'admin', label: 'Administration', path: '/admin', adminOnly: true, account: true },
];
export const sectionOf = (active: string): Section | null => NAV.find((n) => n.key === active)?.section ?? null;

