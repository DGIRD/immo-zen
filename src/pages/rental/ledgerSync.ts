/**
 * Mise en conformité des lignes mensuelles (src/domain/ledger.ts) : applique le plan calculé pour chaque bail.
 * Appelée à l'ouverture de Loyers et paiements et après chaque paiement, import ou modification d'une somme due.
 */
import type { Repo, Snapshot } from '../../data/repo.ts';
import { RepoError } from '../../data/repo.ts';
import type { Lease, Receipt, RentCharge } from '../../data/types.ts';
import { todayParis } from '../../domain/format.ts';
import { emptyPlan, ledgerPlan, ledgerRows, ledgerSettings, ledgerStart, monthQuittance, planSize, prorataDay, staleProrata, type LedgerPlan } from '../../domain/ledger.ts';
import { round2 } from '../../domain/simulator.ts';
import { leaseState, monthOf } from '../../domain/rental.ts';

export interface SyncOptions {
  /** Baux concernés (tous par défaut). */
  leaseIds?: string[];
  /** Reprise : rétablir les loyers annulés sans motif. */
  restoreCancelled?: boolean;
}

/** Plans de tous les baux à partir d'un instantané (sans rien écrire). */
export function ledgerPlans(snap: Snapshot, opts: SyncOptions = {}, today = todayParis()): { leaseId: string; plan: LedgerPlan }[] {
  const settings = ledgerSettings(snap.settings?.rental_settings);
  const acquired = new Map(snap.properties.map((p) => [p.id, p.acquired_at]));
  return snap.leases.filter((l) => !opts.leaseIds || opts.leaseIds.includes(l.id)).map((l) => ({
    leaseId: l.id,
    plan: ledgerPlan({ lease: l, charges: snap.charges, payments: snap.payments, allocations: snap.allocations, receipts: snap.receipts, settings, today, acquiredAt: acquired.get(l.property_id), restoreCancelled: opts.restoreCancelled }),
  })).filter((x) => !emptyPlan(x.plan));
}

/** Applique un plan : affectations retirées, sommes supprimées, reports créés, sommes modifiées, affectations créées. */
export async function applyLedgerPlan(repo: Repo, plan: LedgerPlan): Promise<number> {
  for (const a of plan.deleteAllocations) await repo.remove('payment_allocations', a.id);
  for (const c of plan.deleteCharges) await repo.remove('rent_charges', c.id);
  const ids = new Map<string, string>();
  const versions = new Map<string, number>();
  if (plan.createCharges.length) {
    const created = await repo.insertMany('rent_charges', plan.createCharges.map((x) => ({ ...x.row, carried_to: null })));
    for (const x of plan.createCharges) {
      const c = created.find((y) => y.lease_id === x.row.lease_id && y.kind === 'report' && y.period_start === x.row.period_start);
      if (!c) throw new RepoError('Le report du reste dû n’a pas pu être créé : rechargez la page.');
      ids.set(x.key, c.id); versions.set(c.id, c.version);
    }
  }
  const ref = (r: string | null | undefined) => (r && r.startsWith('new:') ? ids.get(r) ?? null : r ?? null);
  const update = async (id: string, version: number, patch: Partial<RentCharge>) => {
    const res = await repo.update('rent_charges', id, version, patch);
    if (res.status !== 'ok') throw new RepoError('Une somme due a été modifiée entre-temps : rechargez la page puis réessayez.');
  };
  for (const x of plan.createCharges) if (x.row.carried_to) {
    const id = ids.get(x.key)!;
    await update(id, versions.get(id)!, { carried_to: ref(x.row.carried_to) });
  }
  for (const u of plan.updateCharges) {
    const patch: Partial<RentCharge> = { ...u.patch };
    if ('carried_to' in u.patch) patch.carried_to = ref(u.patch.carried_to);
    await update(u.charge.id, u.charge.version, patch);
  }
  if (plan.createAllocations.length) {
    await repo.insertMany('payment_allocations', plan.createAllocations.map((a) => ({ payment_id: a.payment_id, charge_id: ref(a.charge)!, amount: a.amount })));
  }
  return planSize(plan);
}

/**
 * Crée les lignes manquantes (jusqu'au mois en cours) puis met les baux en conformité.
 * Renvoie le nombre d'écritures. Deux passes au plus : la première peut créer un report que la seconde complète.
 */
export async function syncLedgerWith(repo: Repo, opts: SyncOptions = {}): Promise<number> {
  return (await syncLedgerSnapshot(repo, opts)).n;
}

/**
 * Comme syncLedgerWith, et renvoie aussi l'instantané à jour (évite un rechargement de plus à l'appelant).
 * `snapshot` : instantané déjà à jour, utilisé au lieu d'un premier rechargement.
 */
export async function syncLedgerSnapshot(repo: Repo, opts: SyncOptions & { snapshot?: Snapshot } = {}): Promise<{ n: number; snap: Snapshot }> {
  const today = todayParis();
  let snap = opts.snapshot ?? await repo.loadAll();
  let n = 0;
  const settings = ledgerSettings(snap.settings?.rental_settings);
  const loyers = new Set(snap.charges.filter((c) => c.kind === 'loyer').map((c) => `${c.lease_id}|${monthOf(c.period_start)}`));
  const acquiredAt = (l: Lease) => snap.properties.find((p) => p.id === l.property_id)?.acquired_at;
  const stale = new Set(snap.leases.filter((l) => staleProrata(l, settings, acquiredAt(l), snap.charges, snap.allocations, snap.receipts).length).map((l) => l.id));
  // premier mois attendu absent : la date d'achat (ou le point de départ des lignes) a été avancée
  const lateStart = (l: Lease) => {
    const from = prorataDay(l, settings, acquiredAt(l)) ?? ledgerStart(l, settings, acquiredAt(l));
    return from <= (l.end_date && l.end_date < today ? l.end_date : today) && !loyers.has(`${l.id}|${monthOf(from)}`);
  };
  const missing = snap.leases.filter((l) => {
    if ((opts.leaseIds && !opts.leaseIds.includes(l.id)) || leaseState(l, today) === 'a_venir') return false;
    if (stale.has(l.id) || lateStart(l)) return true;
    const last = monthOf(l.end_date && l.end_date < today ? l.end_date : today);
    return (leaseState(l, today) === 'actif' || !snap.charges.some((c) => c.lease_id === l.id && c.kind === 'loyer')) && !loyers.has(`${l.id}|${last}`);
  });
  for (const l of missing) n += await repo.generateCharges(l.id);
  if (n || missing.some((l) => stale.has(l.id))) snap = await repo.loadAll();
  for (let pass = 0; pass < 2; pass++) {
    const plans = ledgerPlans(snap, opts, today);
    if (!plans.length) break;
    for (const { plan } of plans) n += await applyLedgerPlan(repo, plan);
    snap = await repo.loadAll();
  }
  return { n, snap };
}

/** Émet la quittance (ou le reçu partiel) des mois indiqués, à partir des données à jour. Renvoie le nombre émis. */
export async function issueMonthDocs(repo: Repo, months: { lease_id: string; month: string; kind: 'quittance' | 'recu' }[]): Promise<{ q: number; r: number; issued: Receipt[] }> {
  const snap = await repo.loadAll();
  const rows = ledgerRows(snap, ledgerSettings(snap.settings?.rental_settings), todayParis());
  let q = 0, r = 0;
  const issued: Receipt[] = [];
  for (const m of months) {
    const row = rows.find((x) => x.lease_id === m.lease_id && x.month === m.month);
    if (!row?.loyer || row.loyer.cancelled_at) continue;
    if (m.kind === 'quittance') {
      const plan = monthQuittance(row, snap.allocations, snap.receipts);
      if (!plan) continue;
      issued.push(await (plan.extras.length ? repo.issueReceiptWithExtras(plan.chargeId, plan.extras) : repo.issueReceipt(plan.chargeId, 'quittance')));
      q++;
    } else {
      const paidOnLoyer = round2(snap.allocations.filter((a) => a.charge_id === row.loyer!.id).reduce((s, a) => s + a.amount, 0));
      if (row.loyer.purchase_prorata || paidOnLoyer <= 0 || paidOnLoyer >= round2(row.loyer.rent_amount + row.loyer.charges_amount)) continue;
      issued.push(await repo.issueReceipt(row.loyer.id, 'recu'));
      r++;
    }
  }
  return { q, r, issued };
}
