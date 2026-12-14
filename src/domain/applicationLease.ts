/**
 * Bail généré à partir d'une candidature : locataires (nom, prénom, e-mail, téléphone), bail (bien, loyer,
 * charges, dépôt de garantie, date d'entrée, meublé ou vide) et garants (mention du contrat), pour ouvrir
 * directement le contrat de bail prêt à être relu et signé.
 */
import type { Insert, Lease, LeaseContract, Tenant } from '../data/types.ts';
import type { LinkRow, PersonRow } from '../../supabase/functions/_shared/candidature.ts';
import { SITUATION_LABELS, monthlyIncome } from '../../supabase/functions/_shared/candidature.ts';

export interface ApplicationForLease {
  property_id: string;
  move_in_date: string | null;
  people: PersonRow[];
}
export interface LeaseDraft {
  tenants: Insert<Tenant>[];
  lease: Insert<Lease>;
}
type LinkTerms = Pick<LinkRow, 'title' | 'furnished' | 'rent_hc' | 'charges_amount' | 'deposit_amount' | 'available_from'>;

const name = (p: Pick<PersonRow, 'first_name' | 'last_name'>) => [p.first_name, p.last_name].filter(Boolean).join(' ');

/** Mention des garants dans le contrat (rubrique I et liste des annexes : acte de cautionnement). */
export function guarantorText(people: PersonRow[]): string | null {
  const candidates = people.filter((p) => p.role === 'candidat');
  const parts = people.filter((p) => p.role === 'garant').map((g) => {
    const c = candidates.find((x) => x.id === g.candidate_id);
    const forWhom = c && candidates.length > 1 ? ` pour ${name(c)}` : '';
    if (g.guarantor_kind === 'visale') return `garantie Visale (Action Logement), visa n° ${g.visale_number ?? '—'}${forWhom}`;
    return `${name(g)}${g.address ? `, demeurant ${g.address}` : ''}${forWhom}`;
  });
  return parts.length ? parts.join(' ; ') : null;
}

/** Notes du locataire : situation et revenus déclarés dans la candidature. */
export function candidateNotes(p: PersonRow, today: string): string {
  const income = monthlyIncome(p);
  return [`Candidature du ${today.split('-').reverse().join('/')}`,
    p.situation ? SITUATION_LABELS[p.situation] + (p.employer ? ` (${p.employer})` : '') : null,
    income != null ? `revenus déclarés : ${income.toLocaleString('fr-FR')} € par mois` : null].filter(Boolean).join(' · ');
}

/**
 * Bail et locataires tirés de la candidature. La date de début est la date d'entrée souhaitée, à défaut la date de
 * disponibilité du logement, et jamais avant aujourd'hui.
 */
export function leaseFromApplication(app: ApplicationForLease, link: LinkTerms | null, opts: {
  today: string; landlordName: string | null; landlordAddress: string | null; automations: boolean; existing?: LeaseContract | null;
}): LeaseDraft {
  const candidates = app.people.filter((p) => p.role === 'candidat').sort((a, b) => a.position - b.position);
  const start = [app.move_in_date, link?.available_from, opts.today].filter((d): d is string => !!d).find((d) => d >= opts.today) ?? opts.today;
  const furnished = link?.furnished ?? false;
  const guarantor = guarantorText(app.people);
  const contract: LeaseContract = { ...(opts.existing ?? {}), kind: furnished ? 'meuble' : 'vide', guarantor };
  return {
    tenants: candidates.map((c) => ({
      first_name: c.first_name, last_name: c.last_name, email: c.email, phone: c.phone, notes: candidateNotes(c, opts.today), archived_at: null,
    })),
    lease: {
      property_id: app.property_id,
      label: link?.title ?? null,
      furnished,
      start_date: start,
      end_date: null,
      rent_hc: Number(link?.rent_hc ?? 0),
      charges_amount: Number(link?.charges_amount ?? 0),
      charges_mode: 'provision',
      deposit_amount: Number(link?.deposit_amount ?? 0),
      payment_day: 5,
      landlord_name: opts.landlordName?.trim() || null,
      landlord_address: opts.landlordAddress?.trim() || null,
      owner_confirmation_email: opts.automations,
      receipt_auto_send: false,
      reminder_enabled: false,
      reminder_delay_days: 10,
      notes: null,
      contract,
    },
  };
}

/** Taux d'effort : loyer charges comprises rapporté aux revenus mensuels des candidats (garants exclus). */
export function effortRate(people: PersonRow[], rentCc: number): number | null {
  const total = people.filter((p) => p.role === 'candidat').reduce((s, p) => s + (monthlyIncome(p) ?? 0), 0);
  return total > 0 ? rentCc / total : null;
}
