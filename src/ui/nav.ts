/** Navigation : les cinq menus et les pages qu'ils regroupent. */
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
  /** Hors du menu principal : menu du compte (et tiroir sur téléphone). */
  account?: boolean;
}
export type Section = 'accueil' | 'prospection' | 'biens' | 'loyers' | 'gestion' | 'impots';

/** Les cinq menus. */
export const SECTIONS: { key: Section; label: string; path: string; adminOnly?: boolean }[] = [
  { key: 'accueil', label: 'Tableau de bord', path: '/' },
  { key: 'prospection', label: 'Prospection', path: '/prospection' },
  { key: 'biens', label: 'Mes biens', path: '/biens' },
  { key: 'loyers', label: 'Loyers et dépenses', path: '/loyers' },
  // gestion déléguée : administrateur seul tant que la carte professionnelle G n'est pas délivrée (rien sur le site vitrine)
  { key: 'gestion', label: 'Gestion déléguée', path: '/gestion', adminOnly: true },
  { key: 'impots', label: 'Impôts', path: '/declaration' },
];

/** Toutes les pages, avec leur menu ; les sous-onglets d'un menu suivent cet ordre. */
export const NAV: NavItem[] = [
  { key: 'dashboard', label: 'Tableau de bord', path: '/', section: 'accueil' },
  { key: 'prospection', label: 'Prospection', path: '/prospection', section: 'prospection' },
  { key: 'structures', label: 'Choisir la structure', path: '/structures', section: 'prospection' },
  // création de SCI : administrateur seul tant que les modèles de statuts ne sont pas validés par un avocat
  { key: 'creer-sci', label: 'Créer une SCI', path: '/creer-sci', section: 'prospection', adminOnly: true },
  { key: 'biens', label: 'Mes biens', path: '/biens', section: 'biens' },
  { key: 'societes', label: 'Sociétés et indivisions', path: '/societes', section: 'biens' },
  { key: 'locataires', label: 'Locataires et baux', path: '/locataires', section: 'biens' },
  { key: 'candidatures', label: 'Candidatures', path: '/candidatures', section: 'biens' },
  { key: 'documents', label: 'Documents', path: '/documents', section: 'biens' },
  { key: 'signatures', label: 'Signatures', path: '/signatures', section: 'biens' },
  { key: 'contacts', label: 'Contacts', path: '/contacts', section: 'biens' },
  { key: 'loyers', label: 'Loyers et paiements', path: '/loyers', section: 'loyers' },
  { key: 'depenses', label: 'Dépenses', path: '/depenses', section: 'loyers' },
  { key: 'gestion', label: 'Gestion déléguée', path: '/gestion', adminOnly: true, section: 'gestion' },
  { key: 'fiscal', label: 'Déclaration fiscale', path: '/declaration', section: 'impots' },
  { key: 'compte', label: 'Mon compte', path: '/compte', account: true },
  { key: 'parametres', label: 'Paramètres', path: '/parametres', account: true },
  { key: 'admin', label: 'Administration', path: '/admin', adminOnly: true, account: true },
];
export const sectionOf = (active: string): Section | null => NAV.find((n) => n.key === active)?.section ?? null;

