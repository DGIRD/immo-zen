/**
 * Attestation d'assurance habitation des locataires : état par locataire et par bail.
 *
 * Le locataire doit être assuré contre les risques locatifs et en justifier à la remise des clés puis chaque
 * année à la demande du bailleur (loi n° 89-462 du 6 juillet 1989, art. 7 g). Une attestation est réputée
 * valable jusqu'à la date indiquée par le locataire au dépôt, sinon un an après son ajout.
 */
import type { DocumentRow } from '../data/types.ts';
import type { InsuranceRequestRow } from '../../supabase/functions/_shared/assurance.ts';

export type InsuranceRequest = Omit<InsuranceRequestRow, 'upload_token_hash' | 'upload_path' | 'upload_started_at'>;
export type InsuranceState = 'aucune' | 'demandee' | 'a_jour' | 'bientot' | 'expiree';
export const INSURANCE_STATE_LABELS: Record<InsuranceState, string> = {
  aucune: 'Attestation à demander', demandee: 'Attestation demandée', a_jour: 'Attestation à jour', bientot: 'Attestation à renouveler', expiree: 'Attestation expirée',
};
export const INSURANCE_TONE: Record<InsuranceState, 'neutral' | 'ok' | 'warn' | 'bad'> = { aucune: 'neutral', demandee: 'warn', a_jour: 'ok', bientot: 'warn', expiree: 'bad' };

export interface InsuranceView {
  state: InsuranceState;
  /** Demande en attente (lien envoyé, pas encore de dépôt). */
  pending: InsuranceRequest | null;
  /** Dernière attestation connue et sa fin de validité (déclarée ou estimée). */
  document: DocumentRow | null;
  validUntil: string | null;
  estimated: boolean;
}

const plusYear = (iso: string) => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4, 10)}`;
const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

export function insuranceView(tenantId: string, leaseId: string | null, requests: InsuranceRequest[], documents: DocumentRow[], today: string): InsuranceView {
  const mine = requests.filter((r) => r.tenant_id === tenantId && (!leaseId || r.lease_id === leaseId));
  const pending = mine.filter((r) => r.status === 'en_attente').sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  const docs = documents.filter((d) => d.category === 'assurance' && d.tenant_id === tenantId && (!leaseId || !d.lease_id || d.lease_id === leaseId))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const document = docs[0] ?? null;
  let validUntil: string | null = null;
  let estimated = false;
  if (document) {
    const declared = requests.find((r) => r.document_id === document.id)?.valid_until ?? null;
    validUntil = declared ?? plusYear(document.created_at.slice(0, 10));
    estimated = !declared;
  }
  let state: InsuranceState = 'aucune';
  if (validUntil && validUntil >= today) state = validUntil <= plusDays(today, 30) ? 'bientot' : 'a_jour';
  else if (validUntil) state = 'expiree';
  if (pending && state !== 'a_jour') state = 'demandee';
  return { state, pending, document, validUntil, estimated };
}

/** Une demande est utile : pas d'attestation à jour et pas de demande déjà en cours. */
export const needsRequest = (v: InsuranceView) => v.state === 'aucune' || v.state === 'expiree' || v.state === 'bientot';
