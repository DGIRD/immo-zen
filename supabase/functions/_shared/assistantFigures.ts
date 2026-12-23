/**
 * Assistant : chiffres déjà calculés par l'application (quittances, crédits, cash-flow, révision IRL, projets d'achat).
 * Les calculs viennent de src/domain, comme à l'écran : l'assistant ne recalcule rien et ne peut pas donner un autre montant.
 * Comme ce fichier sort du dossier supabase/functions, la fonction est regroupée avant déploiement (scripts/build-functions.mjs).
 */
import type { Allocation, Lease, Payment, Property, Receipt, RentCharge, Scenario, UserSettings } from '../../../src/data/types.ts';
import { ledgerRows, ledgerSettings, ledgerTodo } from '../../../src/domain/ledger.ts';
import { annualChargesTotal, inputsFromProperty, loanInfo, metrics, ownedCashflow } from '../../../src/domain/property.ts';
import { patrimonyLines, patrimonyTotals } from '../../../src/domain/patrimony.ts';
import { irlLabel, revisionPlan } from '../../../src/domain/irl.ts';
import { breakEvenPrice, normalizeInputs, round2, simulate, userDefaults } from '../../../src/domain/simulator.ts';

/** Lignes du compte nécessaires (seules les colonnes de TABLE_COLUMNS sont lues). */
export interface FigureRows {
  /** Biens retenus par la question (filtre par nom ou ville déjà appliqué). */
  properties: Property[];
  leases: Lease[];
  charges: RentCharge[];
  allocations: Allocation[];
  payments: Payment[];
  receipts: Receipt[];
  scenarios: Scenario[];
  settings: Pick<UserSettings, 'simulator_defaults' | 'rental_settings'> | null;
}
type Names = (leaseId: string) => string;

const pct = (n: number) => Math.round(n * 100) / 100;
const title = (r: FigureRows, id: string) => r.properties.find((p) => p.id === id)?.title ?? '?';
const rental = (r: FigureRows) => r.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif');
const running = (l: Lease, today: string) => l.start_date <= today && (!l.end_date || l.end_date >= today);
const place = (r: FigureRows, leaseId: string) => title(r, r.leases.find((l) => l.id === leaseId)?.property_id ?? '');

/** Quittances : mois réglés dont la quittance reste à émettre, documents émis dans la période. */
export function receiptFigures(r: FigureRows, today: string, period: { from: string; to: string; label: string }, names: Names) {
  const settings = ledgerSettings(r.settings?.rental_settings);
  const rows = ledgerRows(r, settings, today);
  const todo = ledgerTodo(rows, r.allocations, r.receipts, settings);
  const leases = new Set(r.leases.map((l) => l.id));
  const issued = r.receipts.filter((x) => leases.has(x.lease_id) && !x.cancelled_at && x.period_start >= period.from && x.period_start <= period.to)
    .sort((a, b) => b.period_start.localeCompare(a.period_start));
  return {
    quittances_a_emettre: todo.toReceipt.map((x) => ({ bail_id: x.lease_id, bien: place(r, x.lease_id), locataires: names(x.lease_id), mois: x.month, montant: x.due })).slice(0, 40),
    nombre_a_emettre: todo.toReceipt.length,
    periode: period.label,
    documents_emis: issued.slice(0, 40).map((x) => ({ nature: x.kind === 'quittance' ? 'quittance' : 'reçu', numero: x.number, bien: place(r, x.lease_id), locataires: names(x.lease_id), mois: x.period_start.slice(0, 7), emise_le: x.issued_on,
      envoi: x.send_status === 'envoye' ? `envoyé le ${(x.sent_at ?? '').slice(0, 10)}` : x.send_status === 'echec' ? 'échec de l’envoi' : x.send_status === 'a_envoyer' ? 'envoi en attente' : 'pas envoyé' })),
    nombre_emis: issued.length,
  };
}

/** Crédits des biens détenus (résidences comprises) : mensualité, capital restant dû, date de fin. */
export function loanFigures(r: FigureRows, today: string) {
  const owned = r.properties.filter((p) => p.status === 'acquis');
  const totals = patrimonyTotals(patrimonyLines(owned, today));
  return {
    a_la_date_du: today,
    credits: owned.flatMap((p) => {
      const loan = loanInfo(p, today);
      if (!loan) return [];
      return [{ bien: p.title, bien_id: p.id, capital_emprunte: p.loan_amount ?? null, taux: p.loan_rate ?? null, duree_annees: p.loan_years ?? null, mensualite_assurance_comprise: loan.monthlyTotal,
        capital_restant_du: loan.finished ? 0 : loan.remaining === null ? null : round2(loan.remaining), fin: loan.endDate, ...(loan.finished ? { termine: true } : {}),
        ...(loan.remaining === null && !loan.finished ? { a_completer: 'date de première échéance ou montant du crédit, dans la fiche du bien' } : {}) }];
    }),
    biens_sans_credit_renseigne: owned.filter((p) => !loanInfo(p, today)).map((p) => p.title),
    total_mensualites: totals.monthlyLoan, total_capital_restant_du: totals.remaining,
    valeur_estimee_du_patrimoine: totals.value, patrimoine_net: totals.net,
  };
}

/** Cash-flow prévisionnel des biens locatifs, avant impôts : même calcul que l'Accueil et Biens détenus. */
export function cashflowFigures(r: FigureRows, today: string) {
  const defaults = userDefaults(r.settings?.simulator_defaults as Record<string, unknown> | undefined);
  const list = rental(r).map((p) => {
    const cf = ownedCashflow(p, r.leases.filter((l) => l.property_id === p.id && running(l, today)), metrics(p, r.scenarios, defaults).result, today);
    return { p, cf };
  });
  const known = list.filter((x) => x.cf);
  return {
    calcul: 'cash-flow prévisionnel par mois, avant impôts = loyer charges comprises − charges annuelles / 12 − mensualité de crédit',
    total_par_mois: round2(known.reduce((s, x) => s + x.cf!.monthly, 0)),
    par_bien: known.map(({ p, cf }) => ({ bien: p.title, bien_id: p.id, cash_flow_par_mois: cf!.monthly, loyer_charges_comprises: cf!.income, charges_par_mois: cf!.charges, credit_par_mois: cf!.loan,
      ...(cf!.source === 'simulation' ? { source: 'simulation du bien, faute de loyer et de charges renseignés' } : {}),
      ...(annualChargesTotal(p) === null && cf!.source === 'bien' ? { a_completer: 'charges annuelles non renseignées : le résultat est trop favorable' } : {}) }))
      .sort((a, b) => a.cash_flow_par_mois - b.cash_flow_par_mois),
    biens_non_calcules: list.filter((x) => !x.cf).map((x) => x.p.title),
  };
}

/** Loyers réellement reçus par bien locatif sur la période (date du paiement), dépenses payées et reste. */
export function receivedByProperty(r: FigureRows, period: { from: string; to: string }, spent: (propertyId: string) => number) {
  const lease = new Map(r.leases.map((l) => [l.id, l.property_id]));
  return rental(r).map((p) => {
    const received = round2(r.payments.filter((x) => lease.get(x.lease_id) === p.id && x.paid_on >= period.from && x.paid_on <= period.to).reduce((s, x) => s + Number(x.amount), 0));
    const out = spent(p.id);
    return { bien: p.title, loyers_recus: received, depenses_payees: out, reste: round2(received - out) };
  }).sort((a, b) => a.reste - b.reste);
}

/** Révision annuelle (IRL) de chaque bail en cours : possible ou non, indices, nouveau loyer. */
export function revisionFigures(r: FigureRows, today: string, names: Names) {
  return {
    revisions: r.leases.filter((l) => running(l, today)).map((l) => {
      const plan = revisionPlan(l, today, r.properties.find((p) => p.id === l.property_id)?.dpe ?? null);
      const base = { bail_id: l.id, bien: title(r, l.property_id), locataires: names(l.id), loyer_actuel_hc: l.rent_hc, possible_maintenant: !plan.block };
      const index = plan.oldValue && plan.newValue && plan.oldKey && plan.newKey
        ? { indices: `${irlLabel(plan.oldKey)} : ${plan.oldValue} → ${irlLabel(plan.newKey)} : ${plan.newValue}` } : {};
      if (plan.block) return { ...base, raison: plan.message, ...(plan.block === 'pas_encore' ? { prochaine_date: plan.anniversary } : {}) };
      return { ...base, nouveau_loyer_hc: plan.newRent, hausse_pct: plan.increasePct, ...index, date_effet: plan.effective, ...(plan.late ? { remarque: 'demande tardive : effet à la date de la demande, sans rattrapage' } : {}) };
    }),
  };
}

/** Résultats de simulation des projets d'achat : même calcul que la fiche (simulation enregistrée, sinon valeurs de la fiche). */
export function projectFigures(r: FigureRows, prospects: Property[]): Map<string, Record<string, unknown>> {
  const defaults = userDefaults(r.settings?.simulator_defaults as Record<string, unknown> | undefined);
  return new Map<string, Record<string, unknown>>(prospects.map((p): [string, Record<string, unknown>] => {
    const { scenario, result } = metrics(p, r.scenarios, defaults);
    const inputs = scenario ? normalizeInputs(scenario.inputs, defaults) : inputsFromProperty(p, defaults);
    const res = result ?? (() => { const o = p.estimated_rent && inputs.price ? simulate(inputs) : null; return o?.ok ? o.result : null; })();
    if (!res || !res.monthlyRent) return [p.id, { resultat: null, a_completer: 'prix et loyer possible, dans la fiche du projet' }];
    return [p.id, {
      resultat: {
        prix_etudie: inputs.price, loyer_hc: round2(res.monthlyRent), cout_total: round2(res.totalCost), mensualite_credit: round2(res.monthlyPaymentWithInsurance),
        cash_flow_par_mois_avant_impots: round2(res.cashflowMonthlyYear1), rendement_brut_pct: pct(res.grossYield), rendement_net_pct: pct(res.netYield),
        prix_pour_cash_flow_nul: breakEvenPrice(inputs),
      },
    }];
  }));
}

/** Ce qui peut être préparé pour chaque bail : sert à refuser une démarche sans objet (mois non réglé, aucun impayé…). */
export interface LeaseState { id: string; title: string; tenants: string; running: boolean; toReceipt: string[]; overdue: number; revision: { possible: boolean; reason: string | null } }
export function leaseStates(r: FigureRows, today: string, names: Names): LeaseState[] {
  const settings = ledgerSettings(r.settings?.rental_settings);
  const todo = ledgerTodo(ledgerRows(r, settings, today), r.allocations, r.receipts, settings);
  return r.leases.map((l) => {
    const plan = revisionPlan(l, today, r.properties.find((p) => p.id === l.property_id)?.dpe ?? null);
    return {
      id: l.id, title: title(r, l.property_id), tenants: names(l.id), running: running(l, today),
      toReceipt: todo.toReceipt.filter((x) => x.lease_id === l.id).map((x) => x.month).sort(),
      overdue: round2(todo.unpaid.filter((x) => x.lease_id === l.id).reduce((s, x) => s + x.overdueRest, 0)),
      revision: { possible: !plan.block || plan.block === 'indice_inconnu', reason: plan.message },
    };
  });
}
