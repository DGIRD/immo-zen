import { IRL_KEYS, IRL_VALUES, irlLabel, latestPublishedAt } from '../../domain/irl.ts';
import { AddressInput } from '../../ui/AddressInput.tsx';
import { useMemo, useState } from 'react';
import { usePlan, useStore } from '../../data/store.tsx';
import { PlanLock } from '../../ui/PlanLock.tsx';
import type { Insert, Lease, LeaseContract, Property, Tenant } from '../../data/types.ts';
import { segmentFor, type MarketRentSnapshot } from '../../domain/marketRent.ts';
import { MarketRentPanel } from '../../ui/MarketRentPanel.tsx';
import { RentComplementFields } from '../../ui/RentComplement.tsx';
import { date, money, money2, todayParis } from '../../domain/format.ts';
import { LEASE_BACKLOG_WARN, leaseLedger, leaseStartIssue, leaseState, leaseTenants, monthLabel, pastChargeCount, purchaseRentStart, startChangeImpact, tenantName, type StartChangeImpact } from '../../domain/rental.ts';
import { ledgerSettings, ledgerStart, prorataDay } from '../../domain/ledger.ts';
import { syncLedgerWith } from './ledgerSync.ts';
import { round2 } from '../../domain/simulator.ts';
import { DataTable, type Column } from '../../ui/DataTable.tsx';
import { Button, Checkbox, EmptyState, focusFirstError, Help, InfoTip, Modal, NumberInput, PageHeader, Section, Select, Tabs, TextArea, TextInput, useConfirm } from '../../ui/components.tsx';
import { navigate } from '../../ui/router.ts';
import { LeaseBadge, useRental } from './common.tsx';
import { AccessPill, useTenantAccess } from './TenantAccess.tsx';
import { InsurancePill, useInsurance } from './Insurance.tsx';
import { accessStatus } from '../../domain/tenantPortal.ts';
import { leaseFormIssues } from '../../domain/leaseContract.ts';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function LeasesPage({ tab: initialTab }: { tab?: 'baux' | 'locataires' }) {
  const { data } = useStore();
  const [tab, setTab] = useState<'baux' | 'locataires'>(initialTab ?? 'baux');
  const [tenantEdit, setTenantEdit] = useState<Tenant | 'new' | null>(null);
  const owned = data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif');
  return (
    <>
      <PageHeader title="Locataires et baux" subtitle="Baux successifs de vos biens détenus, locataires, colocations et périodes sans occupation."
        actions={tab === 'baux'
          ? <Button variant="primary" disabled={!owned.length} title={owned.length ? undefined : 'Ajoutez d’abord un bien dans Mes biens'} onClick={() => navigate('/baux/nouveau')}>Nouveau bail</Button>
          : <Button variant="primary" onClick={() => setTenantEdit('new')}>Nouveau locataire</Button>} />
      <Tabs tabs={[['baux', `Baux (${data.leases.length})`], ['locataires', `Locataires (${data.tenants.filter((t) => !t.archived_at).length})`]]} value={tab} onChange={setTab} />
      {tab === 'baux' ? <LeaseTable /> : <TenantTable onEdit={setTenantEdit} />}
      <TenantDialog tenant={tenantEdit} onClose={() => setTenantEdit(null)} />
    </>
  );
}

interface LeaseRow { l: Lease; property: string; tenants: string; balance: number; overdue: number }

function LeaseTable() {
  const { data } = useStore();
  const { propertyById, today } = useRental();
  const [scope, setScope] = useState<'actifs' | 'tous'>('actifs');
  const rows: LeaseRow[] = useMemo(() => data.leases
    .filter((l) => scope === 'tous' || leaseState(l, today) !== 'termine')
    .map((l) => {
      const ch = data.charges.filter((c) => c.lease_id === l.id);
      const ids = new Set(ch.map((c) => c.id));
      const led = leaseLedger(ch, data.payments.filter((p) => p.lease_id === l.id), data.allocations.filter((a) => ids.has(a.charge_id)), today);
      return {
        l, property: propertyById.get(l.property_id)?.title ?? '—',
        tenants: leaseTenants(l.id, data.leaseTenants, data.tenants, false).map(tenantName).join(', '), balance: led.balance, overdue: led.overdue,
      };
    }), [data, scope, today, propertyById]);

  const columns: Column<LeaseRow>[] = [
    { id: 'property', label: 'Bien', value: (r) => r.property + (r.l.label ? ` – ${r.l.label}` : ''), primary: true },
    { id: 'tenants', label: 'Locataire(s)', value: (r) => r.tenants || null, mobile: true },
    { id: 'type', label: 'Type', value: (r) => (r.l.furnished ? 'Meublé' : 'Vide') },
    { id: 'start', label: 'Début', value: (r) => r.l.start_date, kind: 'date', render: (r) => date(r.l.start_date), mobile: true },
    { id: 'end', label: 'Fin', value: (r) => r.l.end_date, kind: 'date', render: (r) => date(r.l.end_date) },
    { id: 'rent', label: 'Loyer HC', value: (r) => r.l.rent_hc, kind: 'money', align: 'right', render: (r) => money2(r.l.rent_hc) },
    { id: 'charges', label: 'Charges', value: (r) => r.l.charges_amount, kind: 'money', align: 'right', render: (r) => money2(r.l.charges_amount) },
    { id: 'cc', label: 'Loyer CC', value: (r) => round2(r.l.rent_hc + r.l.charges_amount), kind: 'money', align: 'right', render: (r) => money2(r.l.rent_hc + r.l.charges_amount), mobile: true },
    { id: 'state', label: 'État', value: (r) => leaseState(r.l, today), render: (r) => <LeaseBadge lease={r.l} />, mobile: true },
    { id: 'balance', label: 'Solde', value: (r) => r.balance, kind: 'money', align: 'right',
      render: (r) => <span className={r.balance < 0 ? 'neg' : r.balance > 0 ? 'pos' : ''} title={r.balance > 0 ? 'Avance du locataire' : r.balance < 0 ? 'Montant dû' : undefined}>{money2(r.balance)}</span>, mobile: true },
    { id: 'overdue', label: 'Impayé échu', value: (r) => r.overdue, kind: 'money', align: 'right', render: (r) => (r.overdue ? <span className="neg">{money2(r.overdue)}</span> : '—') },
  ];
  return (
    <DataTable id="baux" rows={rows} columns={columns} rowKey={(r) => r.l.id} initialSort={{ id: 'start', dir: 'desc' }}
      onOpen={(r) => navigate(`/baux/${r.l.id}`)}
      toolbar={<label className="inline-select">Afficher
        <select value={scope} onChange={(e) => setScope(e.target.value as 'actifs' | 'tous')}>
          <option value="actifs">En cours et à venir</option><option value="tous">Tous, y compris terminés</option>
        </select></label>}
      rowActions={(r) => [
        { label: 'Ouvrir', onSelect: () => navigate(`/baux/${r.l.id}`) },
        { label: 'Modifier', onSelect: () => navigate(`/baux/${r.l.id}/modifier`) },
      ]}
      empty={<EmptyState title="Aucun bail" action={data.properties.some((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif') && <Button variant="primary" onClick={() => navigate('/baux/nouveau')}>Créer un bail</Button>}>
        Un bail relie un bien détenu à un ou plusieurs locataires et génère les échéances de loyer chaque mois.
      </EmptyState>} />
  );
}

function TenantTable({ onEdit }: { onEdit: (t: Tenant) => void }) {
  const { data, remove, notify } = useStore();
  const { ask, dialog } = useConfirm();
  const { leaseLabel, today } = useRental();
  const access = useTenantAccess();
  const insurance = useInsurance();
  const [archived, setArchived] = useState(false);
  const rows = data.tenants.filter((t) => (archived ? !!t.archived_at : !t.archived_at));
  const leasesOf = (t: Tenant) => data.leaseTenants.filter((x) => x.tenant_id === t.id).map((x) => data.leases.find((l) => l.id === x.lease_id)).filter((l): l is Lease => !!l);
  const columns: Column<Tenant>[] = [
    { id: 'name', label: 'Nom', value: (t) => tenantName(t), primary: true },
    { id: 'email', label: 'E-mail', value: (t) => t.email, render: (t) => (t.email ? <a href={`mailto:${t.email}`}>{t.email}</a> : <span className="muted">—</span>), mobile: true },
    { id: 'phone', label: 'Téléphone', value: (t) => t.phone, mobile: true },
    { id: 'lease', label: 'Bail', value: (t) => leasesOf(t).map(leaseLabel).join(' ; ') || null,
      render: (t) => {
        const ls = leasesOf(t);
        const current = ls.find((l) => leaseState(l, today) === 'actif');
        return current ? <a href={`#/baux/${current.id}`}>Bail en cours</a> : ls.length ? <span className="muted">{ls.length} bail(s) passé(s) ou à venir</span> : <span className="muted">Aucun</span>;
      }, mobile: true },
    { id: 'portal', label: 'Espace locataire', value: (t) => accessStatus(data.tenantAccounts.find((x) => x.tenant_id === t.id)), render: (t) => <AccessPill tenant={t} />, mobile: true },
    { id: 'insurance', label: 'Assurance', value: (t) => { const l = insurance.currentLease(t); return l ? insurance.view(t.id, l.id).state : null; },
      render: (t) => { const l = insurance.currentLease(t); return l ? <InsurancePill v={insurance.view(t.id, l.id)} /> : <span className="muted">—</span>; }, mobile: true },
  ];
  return (
    <>
      <DataTable id="locataires" rows={rows} columns={columns} rowKey={(t) => t.id} initialSort={{ id: 'name', dir: 'asc' }} onOpen={onEdit}
        toolbar={<>
          <Checkbox label="Archivés" checked={archived} onChange={setArchived} />
          {!archived && <Button size="sm" onClick={() => void insurance.requestMissing()}>Demander les attestations d’assurance manquantes</Button>}
        </>}
        rowActions={(t) => [
          { label: 'Modifier', onSelect: () => onEdit(t) },
          ...access.actions(t),
          ...(insurance.currentLease(t) && !t.archived_at ? [{ label: insurance.view(t.id, insurance.currentLease(t)!.id).pending ? 'Renvoyer la demande d’attestation d’assurance' : 'Demander l’attestation d’assurance', onSelect: () => void insurance.request(t) }] : []),
          { label: 'Supprimer', danger: true, onSelect: async () => {
            const n = leasesOf(t).length;
            if (n) { await ask('Suppression impossible', `${tenantName(t)} figure sur ${n} bail(s). Archivez la fiche pour conserver l’historique.`, 'Compris', false); return; }
            if (await ask('Supprimer le locataire', `${tenantName(t)} sera supprimé.`, 'Supprimer') && await remove('tenants', t.id)) notify('Locataire supprimé.');
          } },
        ]}
        empty={<EmptyState title={archived ? 'Aucun locataire archivé' : 'Aucun locataire'}>Les locataires peuvent aussi être créés directement depuis le formulaire de bail.</EmptyState>} />
      {dialog}
      {access.ui}
      {insurance.ui}
    </>
  );
}

export function TenantDialog({ tenant, onClose, onCreated }: { tenant: Tenant | 'new' | null; onClose: () => void; onCreated?: (t: Tenant) => void }) {
  const store = useStore();
  const existing = tenant && tenant !== 'new' ? tenant : null;
  const [d, setD] = useState<Insert<Tenant> & { last_name: string }>({ last_name: '' });
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const k = existing?.id ?? (tenant === 'new' ? 'new' : null);
  if (k !== key) { setKey(k); setD(existing ? { ...existing } : { last_name: '', first_name: '', email: '', phone: '' }); setErr(null); }
  const set = <K extends keyof typeof d>(f: K, v: (typeof d)[K]) => setD((x) => ({ ...x, [f]: v }));

  async function save() {
    if (!d.last_name.trim()) { setErr('Le nom est obligatoire.'); return; }
    if (d.email && !EMAIL.test(d.email.trim())) { setErr('Adresse e-mail invalide.'); return; }
    const payload: Insert<Tenant> = { first_name: d.first_name?.trim() || null, last_name: d.last_name.trim(), email: d.email?.trim().toLowerCase() || null, phone: d.phone?.trim() || null, notes: d.notes || null };
    if (existing) {
      if (await store.update('tenants', existing, payload, `Le locataire « ${tenantName(existing)} »`)) onClose();
    } else {
      const t = await store.create('tenants', payload);
      if (t) { onCreated?.(t); onClose(); }
    }
  }
  return (
    <Modal open={!!tenant} title={existing ? `Modifier ${tenantName(existing)}` : 'Nouveau locataire'} onClose={onClose}
      footer={<>
        {existing && <Button variant="ghost" onClick={async () => { if (await store.update('tenants', existing, { archived_at: existing.archived_at ? null : new Date().toISOString() }, 'Le locataire')) onClose(); }}>{existing.archived_at ? 'Désarchiver' : 'Archiver'}</Button>}
        <Button onClick={onClose}>Annuler</Button><Button variant="primary" onClick={() => void save()}>Enregistrer</Button>
      </>}>
      <div className="grid">
        <TextInput label="Prénom" value={d.first_name} onChange={(v) => set('first_name', v)} maxLength={120} />
        <TextInput label="Nom" required value={d.last_name} onChange={(v) => set('last_name', v)} maxLength={120} />
        <TextInput label="E-mail" type="email" value={d.email} onChange={(v) => set('email', v)} hint="Nécessaire pour envoyer quittances et relances." />
        <TextInput label="Téléphone" type="tel" value={d.phone} onChange={(v) => set('phone', v)} maxLength={40} />
        <TextArea label="Notes" value={d.notes} onChange={(v) => set('notes', v)} rows={3} />
      </div>
      {err && <p className="form-error" role="alert">{err}</p>}
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Formulaire de bail
/** Assistant de création d'un bail : étapes et champs contrôlés à chacune. */
const LEASE_STEPS = ['Bien et locataires', 'Loyer et durée', 'Révision IRL', 'Quittances et automatisations'] as const;
const STEP_FIELDS: string[][] = [['property_id', 'tenants'], ['start_date', 'acquired_at', 'end_date', 'rent_hc', 'charges_amount', 'deposit_amount', 'payment_day', 'charges_mode'], [], ['reminder_delay_days']];

// ---------------------------------------------------------------------
export function LeaseFormPage({ id, propertyId }: { id?: string; propertyId?: string }) {
  const store = useStore();
  const { data } = store;
  const auto = usePlan().features.automations;
  const existing = id ? data.leases.find((l) => l.id === id) : undefined;
  const owned = data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif');
  const rs = data.settings?.rental_settings ?? {};
  const initialProperty = existing?.property_id ?? propertyId ?? (owned.length === 1 ? owned[0]!.id : '');
  const prop = data.properties.find((p) => p.id === initialProperty);
  const [d, setD] = useState<Insert<Lease>>(() => existing ? { ...existing } : {
    property_id: initialProperty, furnished: false, start_date: todayParis(), end_date: null, rent_hc: prop?.estimated_rent ?? 0,
    charges_amount: prop?.charges_provision ?? 0, charges_mode: 'provision', deposit_amount: prop?.estimated_rent ?? 0, payment_day: 5,
    landlord_name: rs.landlord_name ?? '', landlord_address: rs.landlord_address ?? '', owner_confirmation_email: auto, receipt_auto_send: false,
    reminder_enabled: false, reminder_delay_days: 10,
    // complément de loyer envisagé dans la prospection : repris dans le contrat
    ...(prop?.rent_complement ? { contract: { kind: 'vide' as const, zone_tendue: true, rent_complement: prop.rent_complement, rent_complement_reason: prop.rent_complement_reason ?? null,
      reference_rent: prop.market_rent?.cap_ref_m2 ?? null, reference_rent_increased: prop.market_rent?.cap_max_m2 ?? null } } : {}),
  });
  const currentTenantIds = existing ? data.leaseTenants.filter((x) => x.lease_id === existing.id).map((x) => x.tenant_id) : [];
  const [tenantIds, setTenantIds] = useState<string[]>(currentTenantIds);
  const [newTenant, setNewTenant] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const { ask, dialog } = useConfirm();
  const set = <K extends keyof Lease>(k: K, v: Lease[K] | null | undefined) => setD((x) => ({ ...x, [k]: v }));

  if (id && !existing) return <EmptyState title="Bail introuvable" />;
  if (!owned.length) return <EmptyState title="Aucun bien détenu" action={<Button onClick={() => navigate('/bien/nouveau?mode=owned')}>Ajouter un bien détenu</Button>}>Un bail ne peut concerner qu’un bien de la rubrique Mes biens.</EmptyState>;
  const hasCharges = existing ? data.charges.some((c) => c.lease_id === existing.id) : false;
  const selected = data.properties.find((p) => p.id === d.property_id);
  // logement acheté occupé : les loyers ne sont suivis qu'à partir du premier mois plein après l'achat ; la date
  // d'achat, souvent posée par défaut au jour de l'ajout du bien, se corrige ici
  const [acquiredEdit, setAcquiredEdit] = useState<string | null>(null);
  const acquiredAt = acquiredEdit ?? selected?.acquired_at ?? null;
  const boughtOccupied = !!purchaseRentStart(d.start_date ?? '', selected?.acquired_at);
  const rentsFrom = purchaseRentStart(d.start_date ?? '', acquiredAt);
  const prorata = prorataDay({ start_date: d.start_date ?? '', end_date: d.end_date || null }, ledgerSettings(data.settings?.rental_settings), acquiredAt);
  const [relocSnap, setRelocSnap] = useState<MarketRentSnapshot | null>(null);
  const capSnap = relocSnap ?? selected?.market_rent ?? null;
  const contract: Partial<LeaseContract> = d.contract ?? {};
  const setComplement = (a: number | null, r: string | null) => setD((x) => {
    const c: LeaseContract = { ...(x.contract ?? {}), kind: x.contract?.kind ?? (x.furnished ? 'meuble' : 'vide'), rent_complement: a, rent_complement_reason: r };
    // zone encadrée : loyers de référence de la grille appliquée, repris dans le contrat s'ils manquent
    if (a) {
      c.zone_tendue = true;
      if (c.reference_rent == null && capSnap?.cap_ref_m2 != null) c.reference_rent = capSnap.cap_ref_m2;
      if (c.reference_rent_increased == null && capSnap?.cap_max_m2 != null) c.reference_rent_increased = capSnap.cap_max_m2;
    }
    return { ...x, contract: c };
  });
  const previous = selected ? data.leases.filter((l) => l.property_id === selected.id && l.id !== existing?.id).sort((a, b) => b.start_date.localeCompare(a.start_date))[0] : undefined;

  function computeErrors() {
    const e: Record<string, string> = {};
    if (!d.property_id) e.property_id = 'Choisissez le bien.';
    const startIssue = leaseStartIssue(d.start_date, todayParis());
    if (startIssue) e.start_date = startIssue;
    if (boughtOccupied && leaseStartIssue(acquiredAt, todayParis())) e.acquired_at = 'Indiquez la date d’achat du bien (année à vérifier).';
    if (d.end_date && d.start_date && d.end_date < d.start_date) e.end_date = 'La fin précède le début.';
    for (const k of ['rent_hc', 'charges_amount', 'deposit_amount'] as const) if (!(Number.isFinite(d[k]) && (d[k] as number) >= 0)) e[k] = 'Montant positif attendu.';
    if (!(Number.isInteger(d.payment_day) && d.payment_day! >= 1 && d.payment_day! <= 28)) e.payment_day = 'Jour entre 1 et 28.';
    if (!(Number.isInteger(d.reminder_delay_days) && d.reminder_delay_days! >= 1 && d.reminder_delay_days! <= 90)) e.reminder_delay_days = 'Entre 1 et 90 jours.';
    if (!tenantIds.length) e.tenants = 'Ajoutez au moins un locataire.';
    // plafonds légaux (loi du 6 juillet 1989) contrôlés dès la saisie, pas seulement à l'édition du contrat
    const legal = leaseFormIssues(d, tenantIds.length);
    if (legal.deposit_amount && !e.deposit_amount) e.deposit_amount = legal.deposit_amount;
    if (legal.charges_mode) e.charges_mode = legal.charges_mode;
    return e;
  }
  function validate() {
    const e = computeErrors();
    setErrors(e);
    if (!existing) {
      // assistant : retour à la première étape qui contient une erreur
      const first = STEP_FIELDS.findIndex((keys) => keys.some((k) => e[k]));
      if (first >= 0 && first !== step) setStep(first);
    }
    return !Object.keys(e).length;
  }
  /** Assistant de création : passe à l'étape suivante si celle-ci est valide. */
  function next() {
    const e = computeErrors();
    const mine = Object.fromEntries(Object.entries(e).filter(([k]) => STEP_FIELDS[step]!.includes(k)));
    setErrors(mine);
    if (Object.keys(mine).length) { focusFirstError(); return; }
    setStep((x) => Math.min(x + 1, LEASE_STEPS.length - 1));
    window.scrollTo?.({ top: 0 });
  }

  /** Confirmations avant enregistrement : échéances supprimées si la date de début change, échéancier ancien. */
  async function confirmDates(): Promise<boolean> {
    const today = todayParis();
    const start = d.start_date!;
    if (existing) {
      const imp = startChangeImpact(existing, start, data.charges, data.allocations, data.receipts);
      if (imp.blocked.length) {
        setErrors({ start_date: `${imp.blocked.length} échéance(s) antérieure(s) à cette date sont couvertes par une quittance ou un reçu : annulez-les avant de changer la date.` });
        return false;
      }
      if (imp.remove.length && !(await ask('Modifier la date de début du bail ?', <StartChangeMessage from={existing.start_date} to={start} imp={imp} />,
        `Supprimer ${imp.remove.length} échéance${imp.remove.length > 1 ? 's' : ''} et enregistrer`))) return false;
    }
    // échéancier ancien : une erreur d'année (ex. 1990 au lieu de 2024) créerait des centaines d'échéances
    const settings = ledgerSettings(data.settings?.rental_settings);
    const before = existing ? pastChargeCount(existing, today, ledgerStart(existing, settings, selected?.acquired_at)) : 0;
    const after = pastChargeCount({ ...(d as Lease) }, today, ledgerStart(d as Lease, settings, acquiredAt));
    if (after > LEASE_BACKLOG_WARN && after > before) {
      const ok = await ask('Vérifiez la date de début', <>
        <p>Le bail commence le <strong>{date(start)}</strong> : <strong>{after} échéances mensuelles</strong> seront créées jusqu’à aujourd’hui
          {existing ? ` (${after - before} de plus qu’actuellement)` : ''}, et les paiements enregistrés se répartiront d’abord sur les plus anciennes.</p>
        <p>Vérifiez l’année saisie avant de continuer.</p>
      </>, 'La date est correcte, enregistrer', false);
      if (!ok) return false;
    }
    return true;
  }

  async function save() {
    if (!validate()) { setTimeout(focusFirstError, 0); return; }
    if (!(await confirmDates())) return;
    setBusy(true);
    try {
      if (boughtOccupied && selected && acquiredAt !== selected.acquired_at
        && !(await store.update('properties', selected, { acquired_at: acquiredAt }, `Le bien « ${selected.title} »`))) return;
      const { id: _i, user_id: _u, version: _v, created_at: _c, updated_at: _up, ...rest } = d as Partial<Lease>;
      const payload: Insert<Lease> = { ...rest, label: d.label?.trim() || null, landlord_name: d.landlord_name?.trim() || null, landlord_address: d.landlord_address?.trim() || null, notes: d.notes || null };
      let lease: Lease | null;
      if (existing) lease = await store.update('leases', existing, payload, 'Le bail');
      else lease = await store.create('leases', payload);
      if (!lease) return;
      const add = tenantIds.filter((t) => !currentTenantIds.includes(t));
      if (add.length) await store.createMany('lease_tenants', add.map((tenant_id) => ({ lease_id: lease!.id, tenant_id })));
      for (const t of currentTenantIds.filter((x) => !tenantIds.includes(x))) await store.removeWhere('lease_tenants', { lease_id: lease.id, tenant_id: t });
      const n = await store.call((r) => r.generateCharges(lease!.id));
      await reallocateLease(store, lease.id);
      store.notify(existing ? `Bail enregistré${n ? `, ${n} ligne(s) mensuelle(s) créée(s)` : ''}.` : `Bail créé${n ? `, ${n} ligne(s) mensuelle(s) créée(s)` : ''}.`);
      navigate(`/baux/${lease.id}`);
    } finally {
      setBusy(false);
    }
  }

  const wizard = !existing;
  const show = (i: number) => !wizard || step === i;
  const tenantsList = data.tenants.filter((t) => !t.archived_at || tenantIds.includes(t.id)).sort((a, b) => tenantName(a).localeCompare(tenantName(b), 'fr'));
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (wizard && step < LEASE_STEPS.length - 1) next(); else void save(); }} noValidate>
      <PageHeader title={existing ? 'Modifier le bail' : 'Nouveau bail'}
        actions={wizard ? <Button onClick={() => history.back()}>Annuler</Button>
          : <><Button onClick={() => history.back()}>Annuler</Button><Button type="submit" variant="primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</Button></>} />
      {wizard && (
        <ol className="stepper" aria-label="Étapes de création du bail">
          {LEASE_STEPS.map((l, i) => (
            <li key={l} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              {i < step ? <button type="button" className="link" onClick={() => { setErrors({}); setStep(i); }}><span className="stepper-num">✓</span> {l}</button>
                : <span><span className="stepper-num">{i + 1}</span> {l}</span>}
            </li>
          ))}
        </ol>
      )}
      {Object.keys(errors).length > 0 && <p className="form-error" role="alert">Corrigez les champs signalés.</p>}

      {show(0) && <Section title="Bien et locataires">
        <div className="grid">
          <Select label="Bien" wide value={d.property_id ?? null} error={errors.property_id} allowEmpty="Choisir…"
            onChange={(v) => {
              const p = data.properties.find((x) => x.id === v);
              setAcquiredEdit(null);
              setD((x) => ({ ...x, property_id: v ?? '', ...(existing || !p ? {} : { rent_hc: p.estimated_rent ?? x.rent_hc, charges_amount: p.charges_provision ?? x.charges_amount, deposit_amount: p.estimated_rent ?? x.deposit_amount }) }));
            }}
            hint={hasCharges ? 'Le bien ne peut plus être changé : des échéances existent.' : undefined}
            options={owned.map((p) => [p.id, p.title] as const)} />
          <TextInput label="Libellé (facultatif)" value={d.label} onChange={(v) => set('label', v)} maxLength={120} placeholder="Ex. Chambre 2 en colocation" />
        </div>
        <div className="tenant-picker">
          <p className="label">Locataire(s) du bail{errors.tenants && <span className="field-error"> – {errors.tenants}</span>}</p>
          {tenantsList.length === 0 && <p className="muted small">Aucun locataire enregistré.</p>}
          <div className="chips">
            {tenantsList.map((t) => (
              <label key={t.id} className={`chip${tenantIds.includes(t.id) ? ' on' : ''}`}>
                <input type="checkbox" checked={tenantIds.includes(t.id)} onChange={(e) => setTenantIds(e.target.checked ? [...tenantIds, t.id] : tenantIds.filter((x) => x !== t.id))} />
                {tenantName(t)}
              </label>
            ))}
            <Button size="sm" onClick={() => setNewTenant(true)}>+ Nouveau locataire</Button>
          </div>
          <p className="muted small">Colocation : cochez plusieurs locataires sur un même bail, ou créez un bail par chambre.</p>
        </div>
      </Section>}

      {show(1) && <Section title="Durée et loyer">
        {boughtOccupied && <p className="note" role="status">{rentsFrom
          ? <>Bail antérieur à l’achat du bien ({date(acquiredAt)}) : les loyers et quittances commencent en <strong>{monthLabel(rentsFrom)}</strong>, premier mois plein après l’achat.
            {prorata && <> Le loyer du mois de l’achat (à partir du {date(prorata)}) a sa propre ligne, au prorata : sans quittance ni relance, car il est souvent versé par le vendeur.</>}
            {existing ? ' Les lignes antérieures sans paiement ni quittance sont retirées.' : ''} Corrigez la date d’achat si elle est inexacte.</>
          : <>Le bail commence à l’achat du bien ou après : les loyers sont suivis depuis le début du bail.</>}</p>}
        <div className="grid">
          <Select label="Location" value={d.furnished ? 'meuble' : 'vide'} onChange={(v) => setD((x) => ({ ...x, furnished: v === 'meuble', ...(x.contract && (x.contract.kind === 'vide' || x.contract.kind === 'meuble') ? { contract: { ...x.contract, kind: v === 'meuble' ? 'meuble' : 'vide' } } : {}) }))} options={[['vide', 'Vide'], ['meuble', 'Meublée']] as const} />
          <TextInput label="Début du bail" type="date" required value={d.start_date} onChange={(v) => set('start_date', v)} error={errors.start_date} />
          {boughtOccupied && <TextInput label="Date d’achat du bien" type="date" required value={acquiredAt} onChange={(v) => setAcquiredEdit(v)} error={errors.acquired_at} />}
          <TextInput label="Fin du bail (facultatif)" type="date" value={d.end_date} onChange={(v) => set('end_date', v || null)} error={errors.end_date}
            hint="À renseigner au départ du locataire. Les échéances suivantes non réglées sont annulées." />
          <NumberInput label="Loyer hors charges" suffix="€/mois" value={d.rent_hc} onChange={(v) => set('rent_hc', v ?? 0)} error={errors.rent_hc}
            hint={contract.rent_complement ? `Dont complément de loyer : ${money2(contract.rent_complement)}` : undefined} />
          <Select label="Charges" value={d.charges_mode ?? 'provision'} onChange={(v) => set('charges_mode', v ?? 'provision')} options={[['provision', 'Provision (régularisation annuelle)'], ['forfait', 'Forfait']] as const} error={errors.charges_mode} />
          <NumberInput label={d.charges_mode === 'forfait' ? 'Forfait de charges' : 'Provision sur charges'} suffix="€/mois" value={d.charges_amount} onChange={(v) => set('charges_amount', v ?? 0)} error={errors.charges_amount} />
          <div className="field">
            <span className="label">Loyer charges comprises</span>
            <output className="computed">{money2(round2((d.rent_hc ?? 0) + (d.charges_amount ?? 0)))}<small> / mois</small></output>
          </div>
          <NumberInput label="Jour de paiement" value={d.payment_day} onChange={(v) => set('payment_day', v === null ? 1 : Math.round(v))} error={errors.payment_day} hint="Entre 1 et 28." />
          <NumberInput label="Dépôt de garantie" suffix="€" value={d.deposit_amount} onChange={(v) => set('deposit_amount', v ?? 0)} error={errors.deposit_amount}
            hint="Suivi à part des loyers (encaissement et restitution dans la fiche du bail)." />
        </div>
        {(capSnap?.cap_hc != null || contract.rent_complement) && (
          <RentComplementFields amount={contract.rent_complement} reason={contract.rent_complement_reason} onChange={setComplement}
            rentHc={d.rent_hc} capHc={capSnap?.cap_hc ?? null} dpe={selected?.dpe} rentLabel="loyer du bail" onUseRent={(v) => set('rent_hc', v)} />
        )}
        <Help>Une modification manuelle du loyer s’applique aux échéances générées ensuite. Pour la révision annuelle, utilisez « Réviser le loyer » dans la fiche du bail.</Help>
      </Section>}

      {!existing && show(1) && selected && <RelocationRent property={selected} lease={d} previous={previous} onUse={(v) => set('rent_hc', v)} onSnap={setRelocSnap} />}

      {show(2) && <Section title="Révision annuelle (IRL)" collapsible defaultOpen={!existing}
        summary={d.irl_enabled ? `Révision selon l’IRL${d.irl_base_label ? ` (${irlLabel(d.irl_base_label)})` : ''}` : 'Pas de révision'}
        info="Chaque année à la date anniversaire, « Réviser le loyer » (fiche du bail) calcule le nouveau loyer avec la variation annuelle de l’IRL. Révision interdite pour un logement classé F ou G au DPE.">
        <Checkbox label="Le bail prévoit une révision annuelle selon l’indice de référence des loyers (IRL)" checked={!!d.irl_enabled}
          onChange={(v) => setD((x) => ({ ...x, irl_enabled: v, irl_base_label: x.irl_base_label ?? (v ? latestPublishedAt(x.start_date ?? todayParis()) : null), irl_base_value: x.irl_base_value ?? (v ? IRL_VALUES[latestPublishedAt(x.start_date ?? todayParis()) ?? ''] ?? null : null) }))} />
        {d.irl_enabled && (
          <div className="grid">
            <Select label="IRL de référence du bail" value={d.irl_base_label ?? null} allowEmpty="Choisir…"
              onChange={(v) => setD((x) => ({ ...x, irl_base_label: v, irl_base_value: v ? IRL_VALUES[v] ?? x.irl_base_value ?? null : null }))}
              options={IRL_KEYS.map((k) => [k, `${irlLabel(k)} — ${String(IRL_VALUES[k]).replace('.', ',')}`] as const)}
              hint="Trimestre et indice figurant au bail (le dernier publié à la signature) ou retenus à la dernière révision." />
            <NumberInput label="Valeur de l’indice" value={d.irl_base_value ?? null} onChange={(v) => set('irl_base_value', v)} hint="Reprise de l’INSEE ; modifiable." />
            <TextInput label="Dernière révision" type="date" value={d.last_revision_on ?? ''} onChange={(v) => set('last_revision_on', v || null)} hint="Si le loyer a déjà été révisé avant l’utilisation d’Immo-Zen." />
          </div>
        )}
      </Section>}

      {show(3) && <><Section title="Quittances" collapsible defaultOpen={!existing || !d.landlord_name} summary={d.landlord_name ? `Bailleur : ${d.landlord_name}` : 'Bailleur à renseigner'}>
        <div className="grid">
          <TextInput label="Nom du bailleur" value={d.landlord_name} onChange={(v) => set('landlord_name', v)} maxLength={200} hint="Tel qu’il doit figurer sur les quittances." />
          <AddressInput label="Adresse du bailleur" wide value={d.landlord_address} onChange={(v) => set('landlord_address', v)} maxLength={500} />
        </div>
      </Section>

      <Section title="Automatisations" collapsible defaultOpen={!existing}
        summary={[d.owner_confirmation_email ? 'confirmation des paiements' : null, d.receipt_auto_send ? 'quittances automatiques' : null, d.reminder_enabled ? 'relances' : null].filter(Boolean).join(' · ') || 'Aucune'}>
        {!auto && !d.owner_confirmation_email && !d.receipt_auto_send && !d.reminder_enabled ? (
          <PlanLock title="Non incluses dans la formule Découverte" compact>Envoi automatique des quittances, relances d’impayés et e-mail mensuel de confirmation du paiement : à partir de la formule Essentiel. Vous pouvez toujours émettre et télécharger les quittances vous-même.</PlanLock>
        ) : (
        <div className="toggles">
          <div className="toggle-row"><Checkbox label="M’envoyer un e-mail le lendemain de chaque échéance non réglée pour confirmer le paiement" checked={!!d.owner_confirmation_email} onChange={(v) => set('owner_confirmation_email', v)} />
            <InfoTip label="Confirmation des paiements">Votre absence de réponse ne vaut jamais paiement : le loyer reste impayé tant que vous ne l’avez pas confirmé.</InfoTip></div>
          <div className="toggle-row"><Checkbox label="Émettre et envoyer automatiquement la quittance quand une période est intégralement réglée" checked={!!d.receipt_auto_send} onChange={(v) => set('receipt_auto_send', v)} />
            <InfoTip label="Quittances automatiques">Uniquement après un paiement que vous avez saisi ou confirmé, si le montant réglé est exactement le montant dû, et une seule fois par période. Jamais sur la seule base d’une date.</InfoTip></div>
          <div className="toggle-row"><Checkbox label="Préparer une relance amiable quand un loyer reste impayé" checked={!!d.reminder_enabled} onChange={(v) => set('reminder_enabled', v)} />
            <InfoTip label="Relances">La relance est préparée en brouillon et vous est signalée : rien n’est envoyé au locataire sans votre validation.</InfoTip></div>
          {d.reminder_enabled && (
            <div className="grid"><NumberInput label="Délai après l’échéance" suffix="jours" value={d.reminder_delay_days} onChange={(v) => set('reminder_delay_days', v === null ? 10 : Math.round(v))} error={errors.reminder_delay_days} /></div>
          )}
          {!auto && <p className="muted small">Votre formule n’inclut plus ces automatisations : elles sont suspendues. Vous pouvez les désactiver ici.</p>}
        </div>
        )}
      </Section>

      <Section title="Notes" collapsible defaultOpen={!!d.notes} summary={d.notes ? 'Note saisie' : 'Aucune note'}>
        <div className="grid"><TextArea label="Notes" value={d.notes} onChange={(v) => set('notes', v)} rows={3} /></div>
      </Section></>}

      <div className="form-foot">
        <Button onClick={() => history.back()}>Annuler</Button>
        {wizard && step > 0 && <Button onClick={() => { setErrors({}); setStep(step - 1); }}>Précédent</Button>}
        {wizard && step < LEASE_STEPS.length - 1 ? <Button type="submit" variant="primary">Suivant</Button>
          : <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Enregistrement…' : wizard ? 'Créer le bail' : 'Enregistrer'}</Button>}
      </div>
      <TenantDialog tenant={newTenant ? 'new' : null} onClose={() => setNewTenant(false)} onCreated={(t) => setTenantIds((x) => [...x, t.id])} />
      {dialog}
    </form>
  );
}

export const leaseMoney = (l: Lease) => money(l.rent_hc + l.charges_amount);

/** Message de confirmation : échéances supprimées par une (nouvelle) date de début. */
export function StartChangeMessage({ from, to, imp }: { from: string; to: string; imp: StartChangeImpact }) {
  const n = imp.remove.length, first = imp.remove[0], last = imp.remove[n - 1];
  if (!first || !last) return null;
  return <>
    {from !== to
      ? <p>La date de début passe du <strong>{date(from)}</strong> au <strong>{date(to)}</strong>.</p>
      : <p>Le bail commence le <strong>{date(to)}</strong>, mais des échéances antérieures à cette date existent encore.</p>}
    <p>Cela va <strong>supprimer définitivement {n} échéance{n > 1 ? 's' : ''}</strong> de loyer
      ({n > 1 ? `de ${monthLabel(first.period_start)} à ${monthLabel(last.period_start)}` : monthLabel(first.period_start)}).</p>
    {imp.paid.length > 0
      ? <p>{imp.paid.length} de ces échéances ont reçu des paiements : <strong>les paiements sont conservés</strong> et rangés de nouveau dans le mois de leur date.</p>
      : <p>Aucune n’a reçu de paiement.</p>}
    <p>L’échéancier est ensuite recalculé à partir du {date(to)}.</p>
  </>;
}

/** Lignes mensuelles du bail remises en conformité (paiements rangés dans leur mois, reports). */
export async function reallocateLease(store: ReturnType<typeof useStore>, leaseId: string): Promise<number> {
  return (await store.call((r) => syncLedgerWith(r, { leaseIds: [leaseId] }))) ?? 0;
}

/** Relocation d'un bien détenu : loyer de marché, plafond légal et loyer du dernier bail ; le loyer n'est repris que sur clic. */
function RelocationRent({ property, lease, previous, onUse, onSnap }: { property: Property; lease: Insert<Lease>; previous?: Lease; onUse: (rentHc: number) => void; onSnap?: (s: MarketRentSnapshot | null) => void }) {
  const [snap, setSnapState] = useState<MarketRentSnapshot | null>(property.market_rent ?? null);
  const setSnap = (s: MarketRentSnapshot | null) => { setSnapState(s); onSnap?.(s); };
  const charges = lease.charges_amount ?? null;
  // parking, local, terrain… : pas de loyer de marché publié
  if (!segmentFor(property.property_type, property.rooms)) return null;
  return (
    <Section title="Loyer de marché pour cette location">
      {previous && <p className="small">Dernier bail : {money2(previous.rent_hc)} hors charges / mois{previous.end_date ? `, terminé le ${date(previous.end_date)}` : ''}.</p>}
      <MarketRentPanel value={snap} onChange={setSnap}
        input={{ ...property, furnished: !!lease.furnished, chargesMonthly: charges }}
        rentHc={lease.rent_hc || null} rentLabel="Loyer du nouveau bail" complement={lease.contract?.rent_complement ?? null}
        actions={(m) => <>
          {m.hc && <Button size="sm" onClick={() => onUse(m.hc!.mid)}>Utiliser le loyer central ({money2(m.hc.mid)} HC)</Button>}
          {m.cap_hc != null && <Button size="sm" onClick={() => onUse(m.cap_hc!)}>Utiliser le plafond légal ({money2(m.cap_hc)} HC)</Button>}
        </>} />
      <Help>En zone tendue, le loyer d’un nouveau bail ne peut pas dépasser celui du précédent locataire, révisé selon l’IRL, sauf exceptions (travaux importants, loyer manifestement sous-évalué). Un logement classé F ou G ne peut pas être reloué plus cher. En zone encadrée, le plafond légal s’applique aussi.</Help>
    </Section>
  );
}
