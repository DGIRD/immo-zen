/**
 * Documents de la gestion déléguée : mandat de gestion locative et relevé de gestion (PDF).
 * Mandat rédigé sans champ laissé à compléter : chaque valeur vient de la fiche du mandat.
 */
import type { PdfDoc, PdfSection } from './docPdf.ts';
import type { Property } from '../data/types.ts';
import { LINE_LABELS, mandateReference, mandateTerm, monthName, payoutDeadline, type Mandate, type ManagementStatement, type StatementDraft } from './management.ts';

const eur = (x: number) => `${x.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} €`;
const pct = (x: number) => `${(Math.round(x * 10000) / 100).toString().replace('.', ',')} %`;
const fr = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');

export interface AgencyIdentity {
  name: string;
  address: string;
  /** Carte professionnelle « gestion immobilière » (numéro et CCI). */
  card: string;
  /** Garant financier et montant de la garantie. */
  guarantee: string;
}

/** Identité du mandataire tant que la carte n'est pas délivrée : mentions à compléter avant tout usage réel. */
export const AGENCY_PENDING: AgencyIdentity = {
  name: 'Immo-Zen Gestion',
  address: 'Adresse du siège',
  card: 'Carte professionnelle G en cours de délivrance',
  guarantee: 'Garantie financière en cours de souscription',
};

export function mandateDoc(m: Mandate, p: Pick<Property, 'title' | 'address' | 'zip' | 'city' | 'surface' | 'rooms' | 'property_type' | 'furnished' | 'estimated_rent'>, agency: AgencyIdentity, today: string): PdfDoc {
  const term = mandateTerm(m, today);
  const addr = [p.address, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || p.title;
  const missions: PdfSection[] = [];
  const fees: [string, string][] = [];
  if (m.mission_location) fees.push(['Mise en location (mission A)', `${pct(m.fee_location_pct)} du loyer mensuel charges comprises, à la signature du bail, dans la limite des plafonds légaux pour la part du locataire`]);
  if (m.mission_gestion) fees.push(['Gestion courante (mission B)', `${pct(m.fee_gestion_pct)} TTC des sommes encaissées, minimum ${eur(m.fee_gestion_min)} TTC par mois et par lot lorsqu’un encaissement a eu lieu`]);
  if (m.mission_gli) fees.push(['Garantie loyers impayés (mission C)', `${pct(m.fee_gli_pct)} TTC des loyers quittancés`]);
  fees.push(['Aide à la déclaration des revenus fonciers', m.fiscal_included ? 'Incluse (récapitulatif annuel et montants à reporter)' : 'Sur devis']);
  fees.push(['Travaux', `Commandés sans accord préalable jusqu’à ${eur(m.works_auto_threshold)} TTC par intervention ; au-delà, accord écrit du mandant sur devis`]);

  if (m.mission_location) missions.push({ title: 'Mission A – Recherche de locataire', blocks: [{ t: 'list', items: [
    `Exclusivité de ${m.exclusivity_days} jours à compter de la mise en ligne de l’annonce. Après ce délai, le mandant peut louer par lui-même sans indemnité.`,
    'Estimation du loyer au regard du marché et, le cas échéant, de l’encadrement des loyers ; diffusion de l’annonce ; organisation des visites.',
    'Sélection des candidats selon une grille communiquée au mandant (taux d’effort, garanties, complétude du dossier) ; motif écrit de chaque refus, sans aucun critère discriminatoire (articles 225-1 et 225-2 du code pénal).',
    'Rédaction et signature du bail, état des lieux d’entrée, vérification de l’assurance habitation du locataire.',
  ] }] });
  if (m.mission_gestion) missions.push({ title: 'Mission B – Gestion courante', blocks: [{ t: 'list', items: [
    'Appel et encaissement des loyers et charges, quittances, relances amiables puis mise en demeure.',
    `Reversement au mandant au plus tard ${m.payout_days} jours ouvrés après la fin du mois encaissé, accompagné d’un relevé de gestion détaillé consultable en ligne.`,
    'Révision annuelle du loyer, régularisation annuelle des charges, suivi des attestations d’assurance et d’entretien.',
    'Traitement des demandes du locataire, comparaison de devis, suivi des interventions et du budget de travaux.',
    'Congé, état des lieux de sortie, décompte et restitution du dépôt de garantie dans les délais légaux.',
  ] }] });

  return {
    title: 'Mandat de gestion locative',
    subtitle: `Mandat n° ${mandateReference(m)} – inscrit au registre des mandats le ${fr(m.registered_on)}. Loi n° 70-9 du 2 janvier 1970 et décret n° 72-678 du 20 juillet 1972.`,
    sections: [
      { title: 'Entre les soussignés', blocks: [
        { t: 'kv', rows: [
          ['Mandataire', agency.name], ['Adresse', agency.address], ['Carte professionnelle', agency.card], ['Garantie financière', agency.guarantee],
          ['Mandant', `${m.mandant_name}${m.mandant_kind === 'morale' && m.mandant_company_id ? ` (SIREN ${m.mandant_company_id})` : ''}`],
          ['Adresse du mandant', m.mandant_address || '—'], ['Contact', [m.mandant_email, m.mandant_phone].filter(Boolean).join(' – ') || '—'],
        ] },
      ] },
      { title: 'Bien confié', blocks: [{ t: 'kv', rows: [
        ['Désignation', p.title], ['Adresse', addr], ['Surface', p.surface ? `${p.surface} m²` : '—'], ['Pièces', p.rooms ? String(p.rooms) : '—'],
        ['Location', p.furnished ? 'Meublée' : 'Vide'], ['Loyer indicatif', p.estimated_rent ? `${eur(p.estimated_rent)} par mois` : 'À déterminer avec le mandant'],
      ] }] },
      ...missions,
      { title: 'Honoraires', blocks: [{ t: 'kv', rows: fees }, { t: 'p', text: `Taux de TVA appliqué : ${pct(m.vat_rate)}. Les honoraires prélevés figurent sur chaque relevé de gestion. Toute évolution des tarifs est notifiée au moins 30 jours à l’avance ; le mandant peut alors résilier sans frais.` }] },
      { title: 'Durée', blocks: [{ t: 'p', text: m.tacit_renewal
        ? `Le mandat prend effet le ${fr(m.start_date)} pour ${m.duration_months} mois. Il se renouvelle tacitement par périodes de ${m.duration_months} mois, ${m.max_renewals} fois au plus (fin au plus tard le ${fr(mandateTerm({ ...m }, '9999-12-31').periodEnd)}). Chaque partie peut y mettre fin à l’échéance par lettre recommandée ou courrier électronique adressé ${m.notice_months} mois avant (prochaine date limite : ${fr(term.noticeDeadline)}).`
        : `Le mandat prend effet le ${fr(m.start_date)} pour ${m.duration_months} mois, sans reconduction.` }] },
      { title: 'Photographies et données', blocks: [{ t: 'p', text: 'Les photographies et visites virtuelles réalisées pour la mise en location peuvent être réutilisées gratuitement par le mandant pour son bien. Les données personnelles sont traitées pour l’exécution du mandat et conservées cinq ans après sa fin, sauf obligation légale contraire.' }] },
      { title: 'Rétractation', blocks: [{ t: 'p', text: 'Mandat conclu à distance ou hors établissement avec un consommateur : délai de rétractation de 14 jours à compter de la signature (articles L. 221-18 et suivants du code de la consommation). Médiateur de la consommation : à désigner avant la première signature.' }] },
      { title: 'Signatures', blocks: [{ t: 'sign', parties: ['Le mandant', 'Le mandataire'] }] },
    ],
    footer: `${agency.name} – mandat ${mandateReference(m)}`,
  };
}

export function statementDoc(m: Mandate, p: Pick<Property, 'title'>, s: StatementDraft | ManagementStatement, agency: AgencyIdentity): PdfDoc {
  const month = s.month.slice(0, 7);
  const status = 'status' in s ? (s.status === 'verse' ? `Versé le ${fr(s.paid_on)}` : 'Arrêté, versement à venir') : 'Provisoire (non arrêté)';
  return {
    title: `Relevé de gestion – ${monthName(month)}`,
    subtitle: `Mandat ${mandateReference(m)} – ${m.mandant_name} – ${p.title}. ${status}. Versement au plus tard le ${fr(payoutDeadline(month, m.payout_days))}.`,
    sections: [
      { title: 'Opérations du mois', blocks: [{
        t: 'table', head: ['Opération', 'Montant'], widths: [4, 1.4], align: ['l', 'r'], total: true,
        rows: [...s.lines.map((l) => [l.label || LINE_LABELS[l.kind], eur(l.amount)]), ['Montant versé au propriétaire', eur(s.payout)]],
      }] },
      { title: 'Synthèse', blocks: [{ t: 'kv', rows: [
        ['Appelé', eur(s.called)], ['Encaissé', eur(s.collected)], ['Honoraires TTC', eur(s.fees)], ['dont HT', eur(Math.round((s.fees / (1 + m.vat_rate)) * 100) / 100)],
        ['Travaux', eur(s.works)], ['Versement', eur(s.payout)],
      ] }, { t: 'p', text: 'Le dépôt de garantie, conservé par le mandataire jusqu’au départ du locataire, n’apparaît pas dans le relevé.' }] },
    ],
    footer: `${agency.name} – relevé ${mandateReference(m)} ${month}`,
  };
}
