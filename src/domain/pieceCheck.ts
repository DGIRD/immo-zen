/**
 * Contrôle automatique d'une pièce du dossier de création de SCI, d'après sa lecture assistée (identityDoc) :
 * bon type de document, nom attendu, pièce d'identité en cours de validité, justificatif ou Kbis de moins de 3 mois.
 * Le contrôle aide la relecture d'Immo-Zen : il ne refuse rien tout seul.
 */
import type { PieceData } from '../../supabase/functions/_shared/identityDoc.ts';

export interface PieceCheck {
  /** true : rien à signaler ; false : point à vérifier ; null : document non lu. */
  ok: boolean | null;
  notes: string[];
  /** AAAA-MM-JJ du contrôle. */
  at: string;
}

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const IDENTITY = ['carte_identite', 'passeport', 'titre_sejour'];
const ageDays = (iso: string, today: string) => Math.round((Date.parse(today) - Date.parse(iso)) / 86_400_000);

/** Pièces que la lecture assistée sait contrôler. */
export const checkablePiece = (key: string) => key.startsWith('id-') || key.startsWith('kbis-') || key === 'siege';

/** Nom attendu présent dans le document : nom de famille (d'usage ou de naissance) et premier prénom. */
function sameName(expected: string, p: PieceData): boolean {
  const e = ` ${norm(expected)} `;
  const last = [p.lastName, p.birthName].map(norm).filter(Boolean);
  const first = norm(p.firstName).split(' ')[0];
  return last.some((l) => e.includes(` ${l} `)) && (!first || e.includes(` ${first} `));
}

export function checkPiece(key: string, p: PieceData, opts: { today: string; seatType?: string; managers?: string[] }): PieceCheck {
  const notes: string[] = [];
  const today = opts.today;
  if (key.startsWith('id-')) {
    const who = key.slice(3);
    if (!IDENTITY.includes(p.type)) notes.push('Le document ne ressemble pas à une pièce d’identité.');
    else {
      if (!p.lastName) notes.push('Nom illisible sur la pièce.');
      else if (!sameName(who, p)) notes.push(`Nom lu sur la pièce (${[p.firstName, p.lastName].filter(Boolean).join(' ')}) différent de celui du dossier (${who}).`);
      if (p.expiryDate && p.expiryDate < today) notes.push(`Pièce expirée le ${p.expiryDate.split('-').reverse().join('/')}.`);
    }
  } else if (key.startsWith('kbis-')) {
    const company = key.slice(5);
    if (p.type !== 'kbis') notes.push('Le document ne ressemble pas à un extrait Kbis.');
    else {
      if (p.company?.name && !norm(p.company.name).includes(norm(company)) && !norm(company).includes(norm(p.company.name))) notes.push(`Dénomination lue (${p.company.name}) différente de celle du dossier (${company}).`);
      if (!p.documentDate) notes.push('Date de l’extrait illisible : vérifiez qu’il a moins de 3 mois.');
      else if (ageDays(p.documentDate, today) > 92) notes.push(`Extrait du ${p.documentDate.split('-').reverse().join('/')} : plus de 3 mois.`);
    }
  } else if (key === 'siege') {
    if (opts.seatType === 'domicile' || !opts.seatType) {
      if (p.type !== 'justificatif_domicile') notes.push('Le document ne ressemble pas à un justificatif de domicile.');
      else {
        if (!p.documentDate) notes.push('Date du justificatif illisible : vérifiez qu’il a moins de 3 mois.');
        else if (ageDays(p.documentDate, today) > 92) notes.push(`Justificatif du ${p.documentDate.split('-').reverse().join('/')} : plus de 3 mois.`);
        if (p.lastName && opts.managers?.length && !opts.managers.some((m) => sameName(m, p))) notes.push(`Titulaire lu (${[p.firstName, p.lastName].filter(Boolean).join(' ')}) : ce n’est pas un gérant du dossier.`);
      }
    } else return { ok: null, notes: ['Contrat ou titre d’occupation : à relire à la main.'], at: today };
  } else return { ok: null, notes: [], at: today };
  return { ok: notes.length === 0, notes, at: today };
}

/** Résumé d'une ligne pour l'administration et les e-mails. */
export function checkSummary(c: PieceCheck | undefined): string {
  if (!c) return 'non contrôlée';
  if (c.ok === null) return c.notes[0] ?? 'à relire à la main';
  return c.ok ? 'contrôle automatique : conforme' : `à vérifier : ${c.notes.join(' ')}`;
}
