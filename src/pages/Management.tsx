/**
 * Gestion déléguée (administrateur seul) : registre des mandats, espace bailleur par mandat,
 * candidatures, demandes et travaux, relevés de gestion et échéances.
 * Rien de cet écran n'est présenté aux abonnés ni sur le site vitrine tant que la carte
 * professionnelle « gestion immobilière » n'est pas délivrée.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AddressInput } from '../ui/AddressInput.tsx';
import { useStore } from '../data/store.tsx';
import { describeError } from '../data/repo.ts';
import type { ManagementData } from '../data/management.ts';
import type { DocumentRow, Lease, Property } from '../data/types.ts';
import { date, money, money2, pct, todayParis } from '../domain/format.ts';
import { downloadBlob, toCsv, toXlsx, type ExportColumn } from '../domain/exporting.ts';
import { buildDocPdf, type PdfDoc } from '../domain/docPdf.ts';
import { leaseState, leaseTenants, tenantName } from '../domain/rental.ts';
import {
  APPLICATION_STATUS_LABELS, GUARANTEE_LABELS, MANDATE_STATUS_LABELS, REQUEST_KIND_LABELS, REQUEST_STATUS_LABELS, TECH_CATEGORIES,
  applyTier, chosenQuote, deadlines, defaultMandate, exclusivityEnd, ht, investorKpis, listingFunnel, mandateErrors, mandateMonths, mandateReference,
  mandateTerm, monthName, payoutDeadline, requestApproval, scoreApplication, statementFor, statementSeries,
  type ApplicationInput, type Deadline, type Mandate, type MandateApplication, type MandateInput, type ManagementRequest, type ManagementStatement,
  type Quote, type RequestInput, type StatementDraft,
} from '../domain/management.ts';
import { AGENCY_PENDING, mandateDoc, statementDoc } from '../domain/managementDoc.ts';
import {
  Button, Checkbox, EmptyState, Help, KeyValue, Modal, NotAvailable, NumberInput, PageHeader, Pill, Section, Select, Tabs, TextArea, TextInput, useConfirm,
} from '../ui/components.tsx';
import { href, navigate } from '../ui/router.ts';
import { MfaGate } from '../ui/Mfa.tsx';

type Run = <T>(fn: () => Promise<T>, ok?: string) => Promise<T | null>;
type Tab = 'registre' | 'demandes' | 'releves' | 'echeances';
type SpaceTab = 'general' | 'finances' | 'candidatures' | 'demandes' | 'echeances' | 'performance' | 'documents';

const EMPTY: ManagementData = { mandates: [], applications: [], requests: [], statements: [] };
const propertyLabel = (p: Pick<Property, 'title' | 'address' | 'city'> | undefined) => (p ? [p.title, p.city].filter(Boolean).join(' – ') : 'Bien supprimé');
const monthKey = (s: { month: string }) => s.month.slice(0, 7);
const previousMonth = (today: string) => {
  const [y, m] = today.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

async function savePdf(doc: PdfDoc, name: string) {
  const lib = await import('pdf-lib');
  const bytes = await buildDocPdf(lib as never, doc);
  downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), name);
}

/** Données et actions partagées par les écrans de la gestion déléguée. */
function useManagement() {
  const { repo, notify } = useStore();
  const api = repo.platform.management;
  const [ready, setReady] = useState<boolean | null>(null);
  const [m, setM] = useState<ManagementData>(EMPTY);
  const run: Run = useCallback(async (fn, ok) => {
    try { const r = await fn(); if (ok) notify(ok); return r; } catch (e) { notify(describeError(e), 'error'); return null; }
  }, [notify]);
  const reload = useCallback(async () => {
    const ok = await run(() => api.ready());
    setReady(ok);
    if (ok) { const d = await run(() => api.load()); if (d) setM(d); }
  }, [api, run]);
  useEffect(() => { void reload(); }, [reload]);
  return { api, ready, m, reload, run };
}
type Ctx = ReturnType<typeof useManagement>;

export function ManagementPage({ mandateId }: { mandateId?: string }) {
  const { platform } = useStore();
  if (platform === undefined) return <PageHeader title="Gestion déléguée" subtitle="Chargement…" />;
  if (!platform?.access.is_admin) return <><PageHeader title="Gestion déléguée" /><NotAvailable>Rubrique réservée à l’administrateur.</NotAvailable></>;
  // les données ne sont demandées qu'une fois le code vérifié
  return <MfaGate title="Gestion déléguée"><ManagementContent mandateId={mandateId} /></MfaGate>;
}

function ManagementContent({ mandateId }: { mandateId?: string }) {
  const ctx = useManagement();
  const [tab, setTab] = useState<Tab>('registre');
  if (ctx.ready === false) {
    return <><PageHeader title="Gestion déléguée" /><NotAvailable>La base n’est pas à jour : exécutez la migration <code>20261205000100_gestion_deleguee.sql</code> dans Supabase.</NotAvailable></>;
  }
  if (mandateId) return <OwnerSpace ctx={ctx} id={mandateId} />;
  return (
    <>
      <PageHeader title="Gestion déléguée" subtitle="Mandats, espace bailleur, demandes, relevés et échéances des biens confiés en gestion."
        info="Rubrique visible du seul administrateur et absente du site vitrine, tant que la carte professionnelle « gestion immobilière » et la garantie financière ne sont pas obtenues. La base refuse ces données à tout autre compte." />
      <p className="note"><Pill tone="warn">Administrateur seul</Pill> Activité réglementée (loi Hoguet) : n’encaissez aucun loyer pour le compte d’un tiers avant la délivrance de la carte G, la souscription de la garantie financière et l’ouverture du compte séquestre.</p>
      <Tabs tabs={[['registre', 'Registre des mandats'], ['demandes', 'Demandes et travaux'], ['releves', 'Relevés et versements'], ['echeances', 'Échéances']]} value={tab} onChange={setTab} />
      {tab === 'registre' && <Registry ctx={ctx} />}
      {tab === 'demandes' && <RequestsPanel ctx={ctx} />}
      {tab === 'releves' && <StatementsPanel ctx={ctx} />}
      {tab === 'echeances' && <DeadlinesPanel ctx={ctx} />}
    </>
  );
}

// ================================================================== registre

function Registry({ ctx }: { ctx: Ctx }) {
  const { data } = useStore();
  const today = todayParis();
  const [edit, setEdit] = useState<Mandate | 'new' | null>(null);
  const props = new Map(data.properties.map((p) => [p.id, p]));
  const cols: ExportColumn<Mandate>[] = [
    { label: 'N°', value: (m) => mandateReference(m) }, { label: 'Inscrit le', value: (m) => m.registered_on, kind: 'date' },
    { label: 'Mandant', value: (m) => m.mandant_name }, { label: 'Bien', value: (m) => propertyLabel(props.get(m.property_id)) },
    { label: 'Missions', value: (m) => missions(m) }, { label: 'Prise d’effet', value: (m) => m.start_date, kind: 'date' },
    { label: 'Signé le', value: (m) => m.signed_on, kind: 'date' }, { label: 'Statut', value: (m) => MANDATE_STATUS_LABELS[m.status] },
    { label: 'Résilié le', value: (m) => m.terminated_on, kind: 'date' },
  ];
  return (
    <>
      <Section title={`Registre des mandats (${ctx.m.mandates.length})`} actions={<>
        <Button onClick={() => downloadBlob(new Blob([toCsv(cols, ctx.m.mandates)], { type: 'text/csv' }), `registre-mandats-${today}.csv`)} disabled={!ctx.m.mandates.length}>Exporter le registre</Button>
        <Button variant="primary" onClick={() => setEdit('new')}>Nouveau mandat</Button>
      </>} info="Numérotation chronologique attribuée par le serveur, jamais réutilisée. Un mandat sorti du brouillon ne se supprime pas : il se résilie.">
        {!ctx.m.mandates.length ? <EmptyState title="Aucun mandat">Créez un mandat pour un bien de « Mes biens » : son espace bailleur, ses relevés et ses échéances s’ouvrent ensuite.</EmptyState> : (
          <div className="dt-scroll"><table className="dt-table compact">
            <thead><tr><th>N°</th><th>Mandant</th><th>Bien</th><th>Missions</th><th>Période en cours</th><th>Statut</th><th /></tr></thead>
            <tbody>{ctx.m.mandates.map((m) => {
              const t = mandateTerm(m, today);
              return (
                <tr key={m.id}>
                  <td><a href={href(`/gestion/mandat/${m.id}`)}>{mandateReference(m)}</a></td>
                  <td>{m.mandant_name}</td>
                  <td>{propertyLabel(props.get(m.property_id))}</td>
                  <td className="small">{missions(m)}</td>
                  <td className="small">{m.status === 'resilie' ? `résilié le ${date(m.terminated_on)}` : <>jusqu’au {date(t.periodEnd)}<br /><span className="muted">dénonciation avant le {date(t.noticeDeadline)}</span></>}</td>
                  <td><Pill tone={m.status === 'actif' ? 'ok' : m.status === 'resilie' ? 'bad' : 'neutral'}>{MANDATE_STATUS_LABELS[m.status]}</Pill></td>
                  <td className="row"><Button size="sm" onClick={() => navigate(`/gestion/mandat/${m.id}`)}>Espace bailleur</Button><Button size="sm" variant="ghost" onClick={() => setEdit(m)}>Modifier</Button></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Section>
      {edit && <MandateForm ctx={ctx} mandate={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

const missions = (m: Pick<Mandate, 'mission_location' | 'mission_gestion' | 'mission_gli'>) =>
  [m.mission_location && 'Location', m.mission_gestion && 'Gestion', m.mission_gli && 'Assurance loyers impayés'].filter(Boolean).join(' + ') || '—';

function MandateForm({ ctx, mandate, onClose, onSaved }: { ctx: Ctx; mandate: Mandate | null; onClose: () => void; onSaved?: (m: Mandate) => void }) {
  const { data } = useStore();
  const today = todayParis();
  const owned = data.properties.filter((p) => p.status === 'acquis');
  const used = new Set(ctx.m.mandates.filter((x) => x.status !== 'resilie' && x.id !== mandate?.id).map((x) => x.property_id));
  const [f, setF] = useState<MandateInput>(() => {
    if (mandate) { const { id: _i, user_id: _u, number: _n, registered_on: _r, version: _v, created_at: _c, updated_at: _up, ...rest } = mandate; return rest; }
    const first = owned.find((p) => !used.has(p.id));
    return defaultMandate(first?.id ?? '', today);
  });
  const set = <K extends keyof MandateInput>(k: K, v: MandateInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const errors = mandateErrors(f);
  const [tried, setTried] = useState(false);
  const { ask, dialog } = useConfirm();
  async function save() {
    setTried(true);
    if (!f.property_id || Object.keys(errors).length) return;
    const saved = await ctx.run(() => ctx.api.saveMandate(mandate?.id ?? null, mandate?.version ?? null, f), mandate ? 'Mandat enregistré.' : 'Mandat inscrit au registre.');
    if (saved) { await ctx.reload(); onSaved?.(saved); onClose(); }
  }
  const pctIn = (label: string, k: 'fee_location_pct' | 'fee_gestion_pct' | 'fee_gli_pct' | 'vat_rate', hint?: string) => (
    <NumberInput label={label} suffix="%" hint={hint} value={Math.round(f[k] * 10000) / 100} onChange={(v) => set(k, (v ?? 0) / 100)} />
  );
  return (
    <Modal open wide title={mandate ? `Mandat ${mandateReference(mandate)}` : 'Nouveau mandat'} onClose={onClose} footer={<>
      {mandate?.status === 'brouillon' && <Button variant="danger" onClick={async () => {
        if (!(await ask('Supprimer le brouillon', 'Le brouillon de mandat sera supprimé. Son numéro ne sera pas réutilisé.', 'Supprimer'))) return;
        if (await ctx.run(() => ctx.api.deleteMandate(mandate.id), 'Brouillon supprimé.') !== null) { await ctx.reload(); onClose(); navigate('/gestion'); }
      }}>Supprimer le brouillon</Button>}
      <Button onClick={onClose}>Annuler</Button><Button variant="primary" onClick={save}>Enregistrer</Button>
    </>}>
      {dialog}
      <h3>Bien et mandant</h3>
      <div className="grid">
        <Select label="Bien confié *" value={f.property_id || null} allowEmpty="Choisir un bien" error={tried && !f.property_id ? 'Bien requis.' : undefined}
          options={owned.map((p) => [p.id, `${propertyLabel(p)}${used.has(p.id) ? ' (déjà sous mandat)' : ''}`] as const)} onChange={(v) => set('property_id', v ?? '')} wide />
        <Select label="Mandant" value={f.mandant_kind} options={[['physique', 'Personne physique'], ['morale', 'Société (SCI, holding…)']]} onChange={(v) => set('mandant_kind', v ?? 'physique')} />
        <TextInput label="Nom du mandant" required value={f.mandant_name} onChange={(v) => set('mandant_name', v)} error={tried ? errors.mandant_name : undefined} />
        {f.mandant_kind === 'morale' && <TextInput label="SIREN" value={f.mandant_company_id} onChange={(v) => set('mandant_company_id', v.replace(/\s/g, '') || null)} error={errors.mandant_company_id} />}
        <TextInput label="E-mail" type="email" value={f.mandant_email} onChange={(v) => set('mandant_email', v.trim() || null)} error={errors.mandant_email} />
        <TextInput label="Téléphone" value={f.mandant_phone} onChange={(v) => set('mandant_phone', v || null)} />
        <AddressInput label="Adresse du mandant" wide value={f.mandant_address} onChange={(v) => set('mandant_address', v || null)} />
        <Checkbox label="RIB du mandant reçu" checked={f.mandant_rib_received} onChange={(v) => set('mandant_rib_received', v)} />
      </div>
      <h3>Offre et honoraires (TTC)</h3>
      <div className="grid">
        <Select label="Offre" value={f.tier} options={[['standard', 'Standard'], ['premium', 'Premium']]} onChange={(v) => setF((x) => applyTier(x, v ?? 'standard'))}
          hint="Applique la grille : standard 4,9 % (min. 29,90 €), location 80 % ; premium 6,9 % (min. 34,90 €), location 100 %." />
        <Checkbox label="Mission A : mise en location" checked={f.mission_location} onChange={(v) => set('mission_location', v)} />
        <Checkbox label="Mission B : gestion courante" checked={f.mission_gestion} onChange={(v) => set('mission_gestion', v)} />
        <Checkbox label="Mission C : garantie loyers impayés" checked={f.mission_gli} onChange={(v) => set('mission_gli', v)} />
        {pctIn('Mise en location', 'fee_location_pct', 'du loyer charges comprises')}
        {pctIn('Gestion', 'fee_gestion_pct', 'des sommes encaissées')}
        <NumberInput label="Minimum mensuel de gestion" suffix="€" value={f.fee_gestion_min} onChange={(v) => set('fee_gestion_min', v ?? 0)} />
        {pctIn('Garantie loyers impayés', 'fee_gli_pct')}
        {pctIn('TVA', 'vat_rate')}
        <NumberInput label="Travaux commandés sans accord jusqu’à" suffix="€" value={f.works_auto_threshold} onChange={(v) => set('works_auto_threshold', v ?? 0)} />
        <NumberInput label="Versement au propriétaire sous" suffix="jours ouvrés" value={f.payout_days} onChange={(v) => set('payout_days', Math.max(1, Math.round(v ?? 5)))} />
        <Checkbox label="Aide à la déclaration fiscale incluse" checked={f.fiscal_included} onChange={(v) => set('fiscal_included', v)} />
      </div>
      {tried && errors.fees && <p className="field-error">{errors.fees}</p>}
      <h3>Durée</h3>
      <div className="grid">
        <TextInput label="Signé le" type="date" value={f.signed_on} onChange={(v) => set('signed_on', v || null)} />
        <TextInput label="Prise d’effet" type="date" required value={f.start_date} onChange={(v) => set('start_date', v)} error={tried ? errors.start_date : undefined} />
        <NumberInput label="Durée" suffix="mois" value={f.duration_months} onChange={(v) => set('duration_months', Math.max(1, Math.round(v ?? 12)))} />
        <Checkbox label="Reconduction tacite" checked={f.tacit_renewal} onChange={(v) => set('tacit_renewal', v)} />
        {f.tacit_renewal && <NumberInput label="Reconductions au plus" value={f.max_renewals} onChange={(v) => set('max_renewals', Math.max(0, Math.round(v ?? 9)))} hint="Limite raisonnable (pas de reconduction sur 30 ans)." />}
        <NumberInput label="Préavis de dénonciation" suffix="mois" value={f.notice_months} onChange={(v) => set('notice_months', Math.max(0, Math.round(v ?? 3)))} />
        <NumberInput label="Exclusivité de mise en location" suffix="jours" value={f.exclusivity_days} onChange={(v) => set('exclusivity_days', Math.max(0, Math.round(v ?? 60)))} />
      </div>
      <h3>Annonce et état</h3>
      <div className="grid">
        <TextInput label="Annonce mise en ligne le" type="date" value={f.listing_published_on} onChange={(v) => set('listing_published_on', v || null)} />
        <NumberInput label="Vues de l’annonce" value={f.listing_views} onChange={(v) => set('listing_views', v === null ? null : Math.max(0, Math.round(v)))} />
        <Select label="Statut" value={f.status} options={Object.entries(MANDATE_STATUS_LABELS) as [Mandate['status'], string][]} onChange={(v) => set('status', v ?? 'brouillon')}
          hint="« Actif » inscrit définitivement le mandat au registre (il ne pourra plus être supprimé)." />
        {f.status === 'resilie' && <>
          <TextInput label="Résilié le" type="date" required value={f.terminated_on} onChange={(v) => set('terminated_on', v || null)} error={tried ? errors.terminated_on : undefined} />
          <TextInput label="Motif de résiliation" wide value={f.termination_reason} onChange={(v) => set('termination_reason', v || null)} />
        </>}
      </div>
      <TextArea label="Notes internes" value={f.notes} onChange={(v) => set('notes', v || null)} rows={3} />
    </Modal>
  );
}

// ================================================================== espace bailleur

function OwnerSpace({ ctx, id }: { ctx: Ctx; id: string }) {
  const { data } = useStore();
  const today = todayParis();
  const [tab, setTab] = useState<SpaceTab>('general');
  const [editing, setEditing] = useState(false);
  const m = ctx.m.mandates.find((x) => x.id === id);
  const p = m ? data.properties.find((x) => x.id === m.property_id) : undefined;
  const leases = useMemo(() => (m ? data.leases.filter((l) => l.property_id === m.property_id) : []), [data.leases, m]);
  const statements = useMemo(() => ctx.m.statements.filter((s) => s.mandate_id === id), [ctx.m.statements, id]);
  const firstLease = leases.map((l) => l.start_date).sort()[0] ?? null;
  const drafts = useMemo(() => (m ? statementSeries(m, mandateMonths(m, today, 24, firstLease), { leases, charges: data.charges, payments: data.payments, requests: ctx.m.requests }, statements) : []),
    [m, today, leases, firstLease, data.charges, data.payments, ctx.m.requests, statements]);

  if (ctx.ready === null) return <PageHeader title="Espace bailleur" subtitle="Chargement…" />;
  if (!m) return <EmptyState title="Mandat introuvable" action={<Button onClick={() => navigate('/gestion')}>Registre des mandats</Button>} />;

  const stored = new Map(statements.map((s) => [monthKey(s), s]));
  const year = today.slice(0, 4);
  const paidYear = statements.filter((s) => s.status === 'verse' && s.month.startsWith(year)).reduce((a, s) => a + s.payout, 0);
  const thisMonth = drafts[0];
  const last = statements.find((s) => s.status === 'verse');
  const kpis = p ? investorKpis(p, m, leases, today) : null;
  const active = leases.find((l) => leaseState(l, today) === 'actif');
  const tenants = active ? leaseTenants(active.id, data.leaseTenants, data.tenants).map(tenantName).join(', ') : '';
  const dls = p ? deadlines(m, p, data.leases, statements, today) : [];
  const nextPayout = dls.find((d) => d.kind === 'versement');
  const lastFour = drafts.slice(0, 4).reverse();

  return (
    <>
      <p className="small"><a href={href('/gestion')}>← Registre des mandats</a></p>
      <PageHeader title={`${p?.title ?? 'Bien'} – mandat ${mandateReference(m)}`}
        subtitle={<>{[p?.address, p?.zip, p?.city].filter(Boolean).join(' ')} · Mandant : {m.mandant_name} · <Pill tone={m.status === 'actif' ? 'ok' : m.status === 'resilie' ? 'bad' : 'neutral'}>{MANDATE_STATUS_LABELS[m.status]}</Pill></>}
        actions={<>
          <Button onClick={() => setEditing(true)}>Modifier le mandat</Button>
          {p && <Button onClick={() => void ctx.run(() => savePdf(mandateDoc(m, p, AGENCY_PENDING, today), `mandat-${mandateReference(m)}.pdf`))}>Mandat (PDF)</Button>}
        </>}
        info="Vue préparée pour le propriétaire : mêmes informations que l’espace client d’une agence en ligne, avec en plus la rentabilité réelle, les échéances et la sélection motivée des candidats. Visible du seul administrateur pour l’instant." />

      <div className="figures">
        <div className="figure"><span className="figure-label">Versement du mois en cours</span><span className="figure-value">{money2(thisMonth?.payout ?? 0)}</span><span className="figure-hint">provisoire, {money2(thisMonth?.collected ?? 0)} encaissés</span></div>
        <div className="figure"><span className="figure-label">Versé depuis janvier</span><span className="figure-value">{money(paidYear)}</span><span className="figure-hint">{last ? `dernier versement le ${date(last.paid_on)}` : 'aucun versement'}</span></div>
        <div className="figure"><span className="figure-label">Vacance locative {year}</span><span className="figure-value">{kpis?.vacancyDays ?? 0} j</span><span className="figure-hint">manque à gagner {money(kpis?.vacancyCost ?? 0)}</span></div>
        <div className="figure"><span className="figure-label">Rendement net</span><span className="figure-value">{kpis?.netYield === null || !kpis ? '—' : pct(kpis.netYield * 100)}</span><span className="figure-hint">brut {kpis?.grossYield === null || !kpis ? '—' : pct(kpis.grossYield * 100)}</span></div>
        <div className="figure"><span className="figure-label">Cash-flow mensuel</span><span className={`figure-value ${kpis && kpis.monthlyCashflow < 0 ? 'neg' : ''}`}>{money(kpis?.monthlyCashflow ?? 0)}</span><span className="figure-hint">après honoraires, charges et crédit</span></div>
      </div>

      <Section title="Suivi des versements">
        <div className="row">{lastFour.map((d) => {
          const s = stored.get(d.month);
          return <span key={d.month} className="pill-block"><strong>{monthName(d.month)}</strong> <Pill tone={s?.status === 'verse' ? 'ok' : s ? 'warn' : 'neutral'}>{s?.status === 'verse' ? `versé ${money2(s.payout)}` : s ? 'arrêté, à verser' : d.month === today.slice(0, 7) ? 'en cours' : 'à arrêter'}</Pill></span>;
        })}</div>
        {nextPayout && <p className="muted small">Prochain versement attendu au plus tard le {date(nextPayout.date)} ({nextPayout.label.replace('Versement au propriétaire du ', '')}).</p>}
      </Section>

      <Tabs tabs={[['general', 'Général'], ['finances', 'Finances'], ['candidatures', 'Locataires et candidatures'], ['demandes', 'Demandes'], ['echeances', 'Échéances'], ['performance', 'Rentabilité'], ['documents', 'Documents']]} value={tab} onChange={setTab} />
      {tab === 'general' && <General m={m} p={p} active={active} tenants={tenants} leases={leases} ctx={ctx} />}
      {tab === 'finances' && <Finances ctx={ctx} m={m} p={p} drafts={drafts} stored={stored} />}
      {tab === 'candidatures' && <Applications ctx={ctx} m={m} rentCc={kpis?.rentCc || (p?.estimated_rent ?? 0)} />}
      {tab === 'demandes' && <RequestsPanel ctx={ctx} mandateId={m.id} />}
      {tab === 'echeances' && <DeadlineList list={dls} />}
      {tab === 'performance' && p && kpis && <Performance m={m} p={p} kpis={kpis} drafts={drafts} />}
      {tab === 'documents' && <Documents propertyId={m.property_id} />}
      {editing && <MandateForm ctx={ctx} mandate={m} onClose={() => setEditing(false)} />}
    </>
  );
}

const REQUIRED_DOCS: [DocumentRow['category'], string][] = [['diagnostic', 'Diagnostics'], ['identite', 'Pièce d’identité du mandant'], ['assurance', 'Assurance du propriétaire'], ['copropriete', 'Copropriété (règlement, appels de fonds)'], ['fiscal', 'Taxe foncière']];

function General({ m, p, active, tenants, leases, ctx }: { m: Mandate; p: Property | undefined; active: Lease | undefined; tenants: string; leases: Lease[]; ctx: Ctx }) {
  const { data } = useStore();
  const docs = data.documents.filter((d) => d.property_id === m.property_id);
  const missing = REQUIRED_DOCS.filter(([c]) => !docs.some((d) => d.category === c));
  const events = useMemo(() => {
    const list: { at: string; label: string }[] = [];
    for (const s of ctx.m.statements.filter((x) => x.mandate_id === m.id)) {
      list.push({ at: s.created_at, label: `Relevé de ${monthName(monthKey(s))} arrêté (${money2(s.payout)})` });
      if (s.paid_on) list.push({ at: s.paid_on, label: `Versement de ${money2(s.payout)} (relevé de ${monthName(monthKey(s))})` });
    }
    for (const r of ctx.m.requests.filter((x) => x.mandate_id === m.id)) list.push({ at: r.created_at, label: `Demande : ${r.title} (${REQUEST_STATUS_LABELS[r.status].toLowerCase()})` });
    for (const l of leases) list.push({ at: l.start_date, label: `Entrée dans les lieux${l.label ? ` (${l.label})` : ''}` });
    if (m.listing_published_on) list.push({ at: m.listing_published_on, label: 'Annonce mise en ligne' });
    if (m.signed_on) list.push({ at: m.signed_on, label: 'Mandat signé' });
    return list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);
  }, [ctx.m, m, leases]);
  const term = mandateTerm(m, todayParis());
  return (
    <div className="two-col">
      <Section title="Statut du logement">
        <KeyValue items={[
          ['Occupation', active ? <>Loué à {tenants || 'locataire'} depuis le {date(active.start_date)} · <a href={href(`/baux/${active.id}`)}>bail</a></> : <Pill tone="warn">Vacant</Pill>],
          ['Loyer', active ? `${money2(active.rent_hc)} + ${money2(active.charges_amount)} de charges` : p?.estimated_rent ? `${money2(p.estimated_rent)} indicatif` : '—'],
          ['Mandat', `${missions(m)} · offre ${m.tier}`],
          ['Période en cours', m.status === 'resilie' ? `résilié le ${date(m.terminated_on)}` : `jusqu’au ${date(term.periodEnd)} (${term.renewals} reconduction${term.renewals > 1 ? 's' : ''})`],
          ['Dossier', missing.length ? <>Incomplet : {missing.map(([, l]) => l).join(', ')}</> : <Pill tone="ok">Complet</Pill>],
          ['RIB du mandant', m.mandant_rib_received ? 'Reçu' : <Pill tone="warn">À demander</Pill>],
        ]} />
        {p && <p className="small"><a href={href(`/bien/${p.id}`)}>Fiche du bien</a> · <a href={href('/loyers')}>Loyers et paiements</a></p>}
      </Section>
      <Section title="Derniers événements">
        {!events.length ? <p className="muted">Aucun événement.</p> : <ul className="plain-list">{events.map((e, i) => <li key={i}><span className="muted small">{date(e.at.slice(0, 10))}</span> {e.label}</li>)}</ul>}
      </Section>
    </div>
  );
}

function Finances({ ctx, m, p, drafts, stored }: { ctx: Ctx; m: Mandate; p: Property | undefined; drafts: StatementDraft[]; stored: Map<string, ManagementStatement> }) {
  const [detail, setDetail] = useState<StatementDraft | ManagementStatement | null>(null);
  const [paying, setPaying] = useState<ManagementStatement | null>(null);
  const [paidOn, setPaidOn] = useState(todayParis());
  const { ask, dialog } = useConfirm();
  const current = todayParis().slice(0, 7);
  // arrêtés dans l'ordre : le report d'un solde débiteur dépend du mois précédent
  const oldestOpen = [...drafts].reverse().find((d) => !stored.get(d.month) && d.month < current)?.month;
  const latestStored = drafts.find((d) => stored.has(d.month))?.month;
  async function exportXlsx() {
    const rows = drafts.map((d) => ({ d, s: stored.get(d.month) }));
    const blob = await toXlsx([{ name: 'Relevés', rows, columns: [
      { label: 'Mois', value: (r: typeof rows[number]) => r.d.month }, { label: 'Appelé', value: (r) => (r.s ?? r.d).called, kind: 'money' },
      { label: 'Encaissé', value: (r) => (r.s ?? r.d).collected, kind: 'money' }, { label: 'Honoraires TTC', value: (r) => (r.s ?? r.d).fees, kind: 'money' },
      { label: 'Honoraires HT', value: (r) => ht((r.s ?? r.d).fees, m.vat_rate), kind: 'money' }, { label: 'Travaux', value: (r) => (r.s ?? r.d).works, kind: 'money' },
      { label: 'Versement', value: (r) => (r.s ?? r.d).payout, kind: 'money' }, { label: 'Statut', value: (r) => (r.s ? (r.s.status === 'verse' ? `versé le ${r.s.paid_on}` : 'arrêté') : 'provisoire') },
    ] as ExportColumn<typeof rows[number]>[] }]);
    downloadBlob(blob, `releves-${mandateReference(m)}.xlsx`);
  }
  return (
    <Section title="Relevés de gestion" actions={<Button onClick={() => void ctx.run(exportXlsx)} disabled={!drafts.length}>Exporter (Excel)</Button>}
      info="Chaque mois : appelé et encaissé sur les baux du bien, honoraires (gestion, assurance loyers impayés, mise en location le mois d’entrée), interventions terminées à la charge du propriétaire. Arrêter le relevé le fige ; une fois versé, il ne change plus.">
      {dialog}
      {!drafts.length ? <p className="muted">Aucun mois depuis la prise d’effet du mandat.</p> : (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Mois</th><th className="num">Appelé</th><th className="num">Encaissé</th><th className="num">Honoraires</th><th className="num">Travaux</th><th className="num">Versement</th><th>Statut</th><th /></tr></thead>
          <tbody>{drafts.map((d) => {
            const s = stored.get(d.month);
            const v = s ?? d;
            const changed = s && s.status === 'arrete' && (s.payout !== d.payout || s.collected !== d.collected);
            return (
              <tr key={d.month}>
                <td>{monthName(d.month)}</td>
                <td className="num">{money2(v.called)}</td><td className="num">{money2(v.collected)}</td>
                <td className="num">{v.fees ? money2(-v.fees) : '—'}</td><td className="num">{v.works ? money2(-v.works) : '—'}</td>
                <td className="num"><strong>{money2(v.payout)}</strong>{'carryOut' in v && v.carryOut ? <div className="small neg">reporté : {money2(-v.carryOut)}</div> : null}</td>
                <td>{s ? <Pill tone={s.status === 'verse' ? 'ok' : 'warn'}>{s.status === 'verse' ? `versé le ${date(s.paid_on)}` : 'arrêté'}</Pill> : <span className="muted small">{d.month === current ? 'mois en cours' : 'à arrêter'}</span>}
                  {changed && <div className="small neg">Encaissements modifiés depuis l’arrêté</div>}</td>
                <td className="row">
                  <Button size="sm" variant="ghost" onClick={() => setDetail(v)}>Détail</Button>
                  {p && <Button size="sm" variant="ghost" onClick={() => void ctx.run(() => savePdf(statementDoc(m, p, v, AGENCY_PENDING), `releve-${mandateReference(m)}-${d.month}.pdf`))}>PDF</Button>}
                  {((!s && d.month === oldestOpen) || (s?.status === 'arrete' && d.month === latestStored)) && <Button size="sm" onClick={async () => { if (await ctx.run(() => ctx.api.closeStatement(m.id, d), `Relevé de ${monthName(d.month)} arrêté.`)) await ctx.reload(); }}>{s ? 'Réarrêter' : 'Arrêter'}</Button>}
                  {s?.status === 'arrete' && <Button size="sm" variant="primary" onClick={() => { setPaidOn(todayParis()); setPaying(s); }}>Marquer versé</Button>}
                  {s?.status === 'arrete' && <Button size="sm" variant="ghost" onClick={async () => {
                    if (!(await ask('Annuler l’arrêté', `Le relevé de ${monthName(d.month)} redevient provisoire.`, 'Annuler l’arrêté'))) return;
                    if (await ctx.run(() => ctx.api.reopenStatement(s.id)) !== null) await ctx.reload();
                  }}>Annuler</Button>}
                </td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      <Help>Le dépôt de garantie, conservé par le mandataire jusqu’au départ du locataire, n’entre pas dans les relevés. Versement au plus tard {m.payout_days} jours ouvrés après la fin du mois (ex. {date(payoutDeadline(drafts[1]?.month ?? current, m.payout_days))}).</Help>
      <Modal open={!!detail} title={detail ? `Relevé de ${monthName(monthKey(detail))}` : ''} onClose={() => setDetail(null)}>
        {detail && <table className="dt-table compact"><tbody>
          {detail.lines.map((l, i) => <tr key={i}><td>{l.label}</td><td className="num">{money2(l.amount)}</td></tr>)}
          <tr><td><strong>Versement au propriétaire</strong></td><td className="num"><strong>{money2(detail.payout)}</strong></td></tr>
          <tr><td className="muted">Honoraires hors taxes</td><td className="num muted">{money2(ht(detail.fees, m.vat_rate))}</td></tr>
        </tbody></table>}
      </Modal>
      <Modal open={!!paying} title="Versement au propriétaire" onClose={() => setPaying(null)} footer={<><Button onClick={() => setPaying(null)}>Annuler</Button><Button variant="primary" onClick={async () => {
        if (!paying) return;
        if (await ctx.run(() => ctx.api.markPaid(paying.id, paying.version, paidOn), 'Versement enregistré.') !== null) { setPaying(null); await ctx.reload(); }
      }}>Enregistrer le versement</Button></>}>
        {paying && <p>{money2(paying.payout)} pour le relevé de {monthName(monthKey(paying))}. Une fois enregistré, le relevé est définitif.</p>}
        <TextInput label="Virement fait le" type="date" value={paidOn} onChange={setPaidOn} />
      </Modal>
    </Section>
  );
}

// ------------------------------------------------------------------ candidatures

const emptyApplication = (mandateId: string): ApplicationInput => ({
  mandate_id: mandateId, name: '', email: null, occupants: 1, monthly_income: 0, guarantee: 'aucune', guarantor_income: 0, documents_complete: false,
  move_in: null, status: 'recue', refusal_reason: null, notes: null,
});

function Applications({ ctx, m, rentCc }: { ctx: Ctx; m: Mandate; rentCc: number }) {
  const apps = ctx.m.applications.filter((a) => a.mandate_id === m.id);
  const [edit, setEdit] = useState<MandateApplication | 'new' | null>(null);
  const [showRefused, setShowRefused] = useState(false);
  const funnel = listingFunnel(m, apps);
  const ex = exclusivityEnd(m);
  const shown = apps.filter((a) => showRefused || a.status !== 'refusee');
  return (
    <>
      <Section title="Diffusion de l’annonce">
        <div className="figures">
          <div className="figure"><span className="figure-label">Vues</span><span className="figure-value">{funnel.views ?? '—'}</span><span className="figure-hint">{m.listing_published_on ? `en ligne depuis le ${date(m.listing_published_on)}` : 'annonce non publiée'}</span></div>
          <div className="figure"><span className="figure-label">Candidatures</span><span className="figure-value">{funnel.received}</span><span className="figure-hint">{funnel.incomplete} incomplète{funnel.incomplete > 1 ? 's' : ''}</span></div>
          <div className="figure"><span className="figure-label">Refusées</span><span className="figure-value">{funnel.refused}</span><span className="figure-hint">motif communiqué au propriétaire</span></div>
          <div className="figure"><span className="figure-label">Prévalidées</span><span className="figure-value">{funnel.prevalidated + funnel.retained}</span><span className="figure-hint">{funnel.retained ? `dont ${funnel.retained} retenue${funnel.retained > 1 ? 's' : ''}` : 'présentées au propriétaire'}</span></div>
        </div>
        {ex && <p className="muted small">Exclusivité de mise en location jusqu’au {date(ex)}.</p>}
      </Section>
      <Section title="Candidatures" actions={<><Checkbox label="Afficher les refusées" checked={showRefused} onChange={setShowRefused} /><Button variant="primary" onClick={() => setEdit('new')}>Ajouter une candidature</Button></>}
        info={`Grille appliquée et affichée au propriétaire : revenus d’au moins 3 fois le loyer (${money(rentCc)} charges comprises), ou garantie solide (Visale, éligibilité à l’assurance loyers impayés, garant aux revenus suffisants) ; dossier complet. Chaque refus est motivé, sans critère discriminatoire.`}>
        {!shown.length ? <p className="muted">Aucune candidature.</p> : (
          <div className="dt-scroll"><table className="dt-table compact">
            <thead><tr><th>Candidat</th><th className="num">Occupants</th><th className="num">Revenus</th><th>Garantie</th><th>Grille</th><th>Emménagement</th><th>Statut</th><th /></tr></thead>
            <tbody>{shown.map((a) => {
              const s = scoreApplication(a, rentCc);
              return (
                <tr key={a.id}>
                  <td>{a.name}</td><td className="num">{a.occupants}</td><td className="num">{money(a.monthly_income)}</td>
                  <td>{GUARANTEE_LABELS[a.guarantee]}</td>
                  <td className="small"><Pill tone={s.level === 'solide' ? 'ok' : s.level === 'correct' ? 'neutral' : 'bad'}>{s.level}</Pill> {s.reasons.join(' · ')}</td>
                  <td>{date(a.move_in)}</td>
                  <td><Pill tone={a.status === 'refusee' ? 'bad' : a.status === 'retenue' || a.status === 'prevalidee' ? 'ok' : 'neutral'}>{APPLICATION_STATUS_LABELS[a.status]}</Pill>{a.refusal_reason && <div className="small muted">{a.refusal_reason}</div>}</td>
                  <td><Button size="sm" variant="ghost" onClick={() => setEdit(a)}>Modifier</Button></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Section>
      {edit && <ApplicationForm ctx={ctx} mandateId={m.id} app={edit === 'new' ? null : edit} rentCc={rentCc} onClose={() => setEdit(null)} />}
    </>
  );
}

function ApplicationForm({ ctx, mandateId, app, rentCc, onClose }: { ctx: Ctx; mandateId: string; app: MandateApplication | null; rentCc: number; onClose: () => void }) {
  const [f, setF] = useState<ApplicationInput>(() => {
    if (!app) return emptyApplication(mandateId);
    const { id: _i, user_id: _u, version: _v, created_at: _c, updated_at: _up, ...rest } = app; return rest;
  });
  const set = <K extends keyof ApplicationInput>(k: K, v: ApplicationInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const s = scoreApplication(f, rentCc);
  const { ask, dialog } = useConfirm();
  return (
    <Modal open wide title={app ? `Candidature de ${app.name}` : 'Nouvelle candidature'} onClose={onClose} footer={<>
      {app && <Button variant="danger" onClick={async () => { if (await ask('Supprimer la candidature', 'Les données du candidat seront effacées.', 'Supprimer') && await ctx.run(() => ctx.api.deleteApplication(app.id), 'Candidature supprimée.') !== null) { await ctx.reload(); onClose(); } }}>Supprimer</Button>}
      <Button onClick={onClose}>Annuler</Button>
      <Button variant="primary" disabled={!f.name.trim() || (f.status === 'refusee' && !f.refusal_reason?.trim())} onClick={async () => {
        if (await ctx.run(() => ctx.api.saveApplication(app?.id ?? null, app?.version ?? null, f), 'Candidature enregistrée.')) { await ctx.reload(); onClose(); }
      }}>Enregistrer</Button>
    </>}>
      {dialog}
      <div className="grid">
        <TextInput label="Nom" required value={f.name} onChange={(v) => set('name', v)} />
        <TextInput label="E-mail" value={f.email} onChange={(v) => set('email', v || null)} />
        <NumberInput label="Occupants" value={f.occupants} onChange={(v) => set('occupants', Math.max(1, Math.round(v ?? 1)))} />
        <NumberInput label="Revenus mensuels nets du foyer" suffix="€" value={f.monthly_income} onChange={(v) => set('monthly_income', v ?? 0)} />
        <Select label="Garantie" value={f.guarantee} options={Object.entries(GUARANTEE_LABELS) as [ApplicationInput['guarantee'], string][]} onChange={(v) => set('guarantee', v ?? 'aucune')} />
        {f.guarantee === 'garant' && <NumberInput label="Revenus du garant" suffix="€" value={f.guarantor_income} onChange={(v) => set('guarantor_income', v ?? 0)} />}
        <TextInput label="Emménagement souhaité" type="date" value={f.move_in} onChange={(v) => set('move_in', v || null)} />
        <Checkbox label="Justificatifs complets et vérifiés" checked={f.documents_complete} onChange={(v) => set('documents_complete', v)} />
        <Select label="Statut" value={f.status} options={Object.entries(APPLICATION_STATUS_LABELS) as [ApplicationInput['status'], string][]} onChange={(v) => set('status', v ?? 'recue')} />
        {f.status === 'refusee' && <TextInput label="Motif du refus *" wide value={f.refusal_reason} onChange={(v) => set('refusal_reason', v || null)} hint="Motif objectif (solvabilité, dossier incomplet, date d’entrée…), jamais discriminatoire." />}
      </div>
      <p className="note"><Pill tone={s.level === 'solide' ? 'ok' : s.level === 'correct' ? 'neutral' : 'bad'}>{s.level}</Pill> {s.reasons.join(' · ')}{s.eligible ? ' — peut être prévalidée.' : ''}</p>
      <TextArea label="Notes" value={f.notes} onChange={(v) => set('notes', v || null)} rows={2} />
    </Modal>
  );
}

// ------------------------------------------------------------------ demandes

const emptyRequest = (mandateId: string): RequestInput => ({
  mandate_id: mandateId, kind: 'technique', category: null, title: '', description: null, requester: 'locataire', urgency: 'normale', status: 'nouvelle',
  quotes: [], charged_to: 'proprietaire', owner_decision: null, decided_at: null, scheduled_on: null, final_cost: null, closed_at: null,
});

function RequestsPanel({ ctx, mandateId }: { ctx: Ctx; mandateId?: string }) {
  const { data } = useStore();
  const [edit, setEdit] = useState<ManagementRequest | 'new' | null>(null);
  const [status, setStatus] = useState<'ouvertes' | 'toutes'>('ouvertes');
  const mandates = new Map(ctx.m.mandates.map((m) => [m.id, m]));
  const props = new Map(data.properties.map((p) => [p.id, p]));
  const list = ctx.m.requests.filter((r) => (!mandateId || r.mandate_id === mandateId) && (status === 'toutes' || !['terminee', 'annulee'].includes(r.status)));
  const canCreate = mandateId ? true : ctx.m.mandates.some((m) => m.status !== 'resilie');
  return (
    <Section title={`Demandes (${list.length})`} actions={<>
      <Select label="Afficher" value={status} options={[['ouvertes', 'En cours'], ['toutes', 'Toutes']]} onChange={(v) => setStatus(v ?? 'ouvertes')} />
      <Button variant="primary" disabled={!canCreate} onClick={() => setEdit('new')}>Nouvelle demande</Button>
    </>} info="Documents et paiements, demande administrative ou intervention technique. Les devis sont comparés ; sous le seuil du mandat la commande part sans attendre, au-dessus l’accord du propriétaire est requis.">
      {!list.length ? <p className="muted">Aucune demande {status === 'ouvertes' ? 'en cours' : ''}.</p> : (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Créée le</th>{!mandateId && <th>Mandat</th>}<th>Demande</th><th>Type</th><th>Devis retenu</th><th>Validation</th><th>Statut</th><th /></tr></thead>
          <tbody>{list.map((r) => {
            const m = mandates.get(r.mandate_id);
            const ap = m ? requestApproval(r, m) : null;
            const q = chosenQuote(r.quotes);
            return (
              <tr key={r.id}>
                <td>{date(r.created_at.slice(0, 10))}</td>
                {!mandateId && <td>{m ? <a href={href(`/gestion/mandat/${m.id}`)}>{mandateReference(m)}</a> : '—'}<div className="small muted">{propertyLabel(m ? props.get(m.property_id) : undefined)}</div></td>}
                <td>{r.urgency === 'urgente' && <Pill tone="bad">urgent</Pill>} {r.title}{r.category && <div className="small muted">{r.category}</div>}</td>
                <td className="small">{REQUEST_KIND_LABELS[r.kind]}</td>
                <td>{q ? `${q.supplier} – ${money2(q.amount)}` : '—'}</td>
                <td className="small">{r.owner_decision ? ({ auto: 'Commande automatique', acceptee: 'Accord du propriétaire', refusee: 'Refus du propriétaire' })[r.owner_decision] : ap?.route === 'proprietaire' ? <Pill tone="warn">accord requis</Pill> : ap?.route === 'auto' ? 'sous le seuil' : ap?.route === 'locataire' ? 'charge locative' : '—'}</td>
                <td><Pill tone={r.status === 'terminee' ? 'ok' : r.status === 'a_valider' ? 'warn' : r.status === 'annulee' ? 'bad' : 'neutral'}>{REQUEST_STATUS_LABELS[r.status]}</Pill></td>
                <td><Button size="sm" variant="ghost" onClick={() => setEdit(r)}>Ouvrir</Button></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {edit && <RequestForm ctx={ctx} request={edit === 'new' ? null : edit} mandateId={mandateId} onClose={() => setEdit(null)} />}
    </Section>
  );
}

function RequestForm({ ctx, request, mandateId, onClose }: { ctx: Ctx; request: ManagementRequest | null; mandateId?: string; onClose: () => void }) {
  const { data } = useStore();
  const open = ctx.m.mandates.filter((m) => m.status !== 'resilie' || m.id === request?.mandate_id);
  const [f, setF] = useState<RequestInput>(() => {
    if (!request) return emptyRequest(mandateId ?? open[0]?.id ?? '');
    const { id: _i, user_id: _u, version: _v, created_at: _c, updated_at: _up, ...rest } = request; return rest;
  });
  const set = <K extends keyof RequestInput>(k: K, v: RequestInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const m = ctx.m.mandates.find((x) => x.id === f.mandate_id);
  const ap = m ? requestApproval(f, m) : null;
  const { ask, dialog } = useConfirm();
  const setQuote = (i: number, q: Partial<Quote>) => set('quotes', f.quotes.map((x, j) => (j === i ? { ...x, ...q } : q.chosen ? { ...x, chosen: false } : x)));
  async function save(patch: Partial<RequestInput> = {}, ok = 'Demande enregistrée.') {
    const next = { ...f, ...patch };
    if (next.status === 'terminee' && !next.closed_at) next.closed_at = new Date().toISOString();
    if (next.status !== 'terminee') next.closed_at = null;
    if (await ctx.run(() => ctx.api.saveRequest(request?.id ?? null, request?.version ?? null, next), ok)) { await ctx.reload(); onClose(); }
  }
  const props = new Map(data.properties.map((p) => [p.id, p]));
  return (
    <Modal open wide title={request ? request.title : 'Nouvelle demande'} onClose={onClose} footer={<>
      {request && <Button variant="danger" onClick={async () => { if (await ask('Supprimer la demande', 'La demande et ses devis seront supprimés.', 'Supprimer') && await ctx.run(() => ctx.api.deleteRequest(request.id), 'Demande supprimée.') !== null) { await ctx.reload(); onClose(); } }}>Supprimer</Button>}
      <Button onClick={onClose}>Annuler</Button>
      {ap?.route === 'auto' && !f.owner_decision && <Button onClick={() => save({ owner_decision: 'auto', decided_at: new Date().toISOString(), status: 'validee' }, 'Commande validée (sous le seuil du mandat).')}>Commander (sous le seuil)</Button>}
      {ap?.route === 'proprietaire' && !f.owner_decision && <Button onClick={() => save({ status: 'a_valider' }, 'Devis transmis au propriétaire pour accord.')}>Demander l’accord</Button>}
      <Button variant="primary" disabled={!f.title.trim() || !f.mandate_id} onClick={() => save()}>Enregistrer</Button>
    </>}>
      {dialog}
      <div className="grid">
        {!mandateId && <Select label="Mandat" value={f.mandate_id || null} allowEmpty="Choisir" options={open.map((x) => [x.id, `${mandateReference(x)} – ${propertyLabel(props.get(x.property_id))}`] as const)} onChange={(v) => set('mandate_id', v ?? '')} wide />}
        <Select label="Type" value={f.kind} options={Object.entries(REQUEST_KIND_LABELS) as [RequestInput['kind'], string][]} onChange={(v) => set('kind', v ?? 'technique')} />
        {f.kind === 'technique' && <Select label="Catégorie" value={f.category} allowEmpty="—" options={TECH_CATEGORIES.map((c) => [c, c] as const)} onChange={(v) => set('category', v)} />}
        <TextInput label="Objet" required wide value={f.title} onChange={(v) => set('title', v)} />
        <Select label="Demandée par" value={f.requester} options={[['locataire', 'Locataire'], ['proprietaire', 'Propriétaire'], ['gestionnaire', 'Gestionnaire']]} onChange={(v) => set('requester', v ?? 'locataire')} />
        <Select label="Urgence" value={f.urgency} options={[['normale', 'Normale'], ['urgente', 'Urgente (sécurité, eau, chauffage, fermeture)']]} onChange={(v) => set('urgency', v ?? 'normale')} />
        <Select label="À la charge de" value={f.charged_to} options={[['proprietaire', 'Propriétaire'], ['locataire', 'Locataire (réparation locative)']]} onChange={(v) => set('charged_to', v ?? 'proprietaire')} />
      </div>
      <TextArea label="Description" value={f.description} onChange={(v) => set('description', v || null)} rows={3} />
      {f.kind === 'technique' && <>
        <h3>Devis comparés</h3>
        {f.quotes.map((q, i) => (
          <div className="row" key={i}>
            <input aria-label="Entreprise" placeholder="Entreprise" value={q.supplier} onChange={(e) => setQuote(i, { supplier: e.target.value })} />
            <input aria-label="Montant TTC" inputMode="decimal" placeholder="Montant TTC" value={Number.isFinite(q.amount) ? String(q.amount).replace('.', ',') : ''} onChange={(e) => setQuote(i, { amount: Number(e.target.value.replace(/\s/g, '').replace(',', '.')) })} />
            <Checkbox label="Retenu" checked={!!q.chosen} onChange={(v) => setQuote(i, { chosen: v })} />
            <Button size="sm" variant="ghost" onClick={() => set('quotes', f.quotes.filter((_, j) => j !== i))}>Retirer</Button>
          </div>
        ))}
        <Button size="sm" onClick={() => set('quotes', [...f.quotes, { supplier: '', amount: 0 }])}>Ajouter un devis</Button>
        {ap && <p className="note">{ap.note}</p>}
      </>}
      <h3>Suivi</h3>
      <div className="grid">
        <Select label="Statut" value={f.status} options={Object.entries(REQUEST_STATUS_LABELS) as [RequestInput['status'], string][]} onChange={(v) => set('status', v ?? 'nouvelle')} />
        <Select label="Décision" value={f.owner_decision} allowEmpty="—" options={[['auto', 'Commande automatique (sous le seuil)'], ['acceptee', 'Accord du propriétaire'], ['refusee', 'Refus du propriétaire']]}
          onChange={(v) => setF((x) => ({ ...x, owner_decision: v, decided_at: v ? new Date().toISOString() : null }))} />
        <TextInput label="Intervention prévue le" type="date" value={f.scheduled_on} onChange={(v) => set('scheduled_on', v || null)} />
        <NumberInput label="Coût final TTC" suffix="€" value={f.final_cost} onChange={(v) => set('final_cost', v)} hint="Repris sur le relevé du mois où la demande est terminée (charge du propriétaire)." />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ relevés (tous mandats)

function StatementsPanel({ ctx }: { ctx: Ctx }) {
  const { data } = useStore();
  const today = todayParis();
  const [month, setMonth] = useState(previousMonth(today));
  const props = new Map(data.properties.map((p) => [p.id, p]));
  const rows = ctx.m.mandates.filter((m) => m.start_date.slice(0, 7) <= month && (!m.terminated_on || m.terminated_on.slice(0, 7) >= month)).map((m) => {
    const first = data.leases.filter((l) => l.property_id === m.property_id).map((l) => l.start_date).sort()[0] ?? null;
    const input = { leases: data.leases, charges: data.charges, payments: data.payments, requests: ctx.m.requests };
    const series = statementSeries(m, mandateMonths(m, `${month}-28`, 36, first), input, ctx.m.statements.filter((x) => x.mandate_id === m.id));
    const d = series.find((x) => x.month === month) ?? statementFor(m, month, input);
    const s = ctx.m.statements.find((x) => x.mandate_id === m.id && monthKey(x) === month);
    const stored = new Set(ctx.m.statements.filter((x) => x.mandate_id === m.id).map(monthKey));
    const earlierOpen = series.some((x) => x.month < month && !stored.has(x.month));
    return { m, d, s, earlierOpen };
  });
  const toClose = rows.filter((r) => !r.s && !r.earlierOpen && month < today.slice(0, 7));
  const total = rows.reduce((a, r) => ({ collected: a.collected + (r.s ?? r.d).collected, fees: a.fees + (r.s ?? r.d).fees, payout: a.payout + (r.s ?? r.d).payout }), { collected: 0, fees: 0, payout: 0 });
  return (
    <Section title={`Relevés de ${monthName(month)}`} actions={<>
      <TextInput label="Mois" type="month" value={month} onChange={(v) => v && setMonth(v)} />
      <Button variant="primary" disabled={!toClose.length} onClick={async () => {
        for (const r of toClose) await ctx.run(() => ctx.api.closeStatement(r.m.id, r.d));
        await ctx.reload();
      }}>Arrêter les {toClose.length} relevés</Button>
    </>}>
      <div className="figures">
        <div className="figure"><span className="figure-label">Encaissé pour les mandants</span><span className="figure-value">{money2(total.collected)}</span></div>
        <div className="figure"><span className="figure-label">Honoraires TTC</span><span className="figure-value">{money2(total.fees)}</span><span className="figure-hint">{money2(rows.reduce((a, r) => a + ht((r.s ?? r.d).fees, r.m.vat_rate), 0))} HT</span></div>
        <div className="figure"><span className="figure-label">À reverser</span><span className="figure-value">{money2(total.payout)}</span><span className="figure-hint">{rows.filter((r) => r.s?.status === 'verse').length}/{rows.length} versés</span></div>
      </div>
      {!rows.length ? <p className="muted">Aucun mandat en cours ce mois-là.</p> : (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Mandat</th><th>Bien</th><th className="num">Encaissé</th><th className="num">Honoraires</th><th className="num">Versement</th><th>Avant le</th><th>Statut</th></tr></thead>
          <tbody>{rows.map(({ m, d, s, earlierOpen }) => (
            <tr key={m.id}>
              <td><a href={href(`/gestion/mandat/${m.id}`)}>{mandateReference(m)}</a> {m.mandant_name}</td>
              <td>{propertyLabel(props.get(m.property_id))}</td>
              <td className="num">{money2((s ?? d).collected)}</td><td className="num">{money2(-(s ?? d).fees)}</td><td className="num"><strong>{money2((s ?? d).payout)}</strong></td>
              <td>{date(payoutDeadline(month, m.payout_days))}</td>
              <td>{s ? <Pill tone={s.status === 'verse' ? 'ok' : 'warn'}>{s.status === 'verse' ? `versé le ${date(s.paid_on)}` : 'arrêté'}</Pill> : <span className="muted small">{earlierOpen ? 'mois précédents à arrêter d’abord' : 'provisoire'}</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Help>Le versement se marque depuis l’espace bailleur de chaque mandat (onglet Finances), une fois le virement fait depuis le compte séquestre.</Help>
    </Section>
  );
}

// ------------------------------------------------------------------ échéances

function DeadlinesPanel({ ctx }: { ctx: Ctx }) {
  const { data } = useStore();
  const today = todayParis();
  const list = ctx.m.mandates.filter((m) => m.status !== 'resilie').flatMap((m) => {
    const p = data.properties.find((x) => x.id === m.property_id);
    return p ? deadlines(m, p, data.leases, ctx.m.statements.filter((s) => s.mandate_id === m.id), today, 120).map((d) => ({ ...d, m })) : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
  return <DeadlineList list={list} title="Échéances des 4 prochains mois (et en retard)" />;
}

function DeadlineList({ list, title = 'Échéances' }: { list: (Deadline & { m?: Mandate })[]; title?: string }) {
  return (
    <Section title={title} info="Révision IRL, attestation d’assurance, régularisation des charges, congé du bail, restitution du dépôt de garantie, dénonciation du mandat, versements, interdictions de location liées au DPE.">
      {!list.length ? <p className="muted">Aucune échéance.</p> : (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Date</th>{list.some((d) => d.m) && <th>Mandat</th>}<th>Échéance</th><th>Action</th></tr></thead>
          <tbody>{list.map((d, i) => (
            <tr key={i}>
              <td>{d.overdue ? <Pill tone="bad">{date(d.date)}</Pill> : date(d.date)}</td>
              {list.some((x) => x.m) && <td>{d.m && <a href={href(`/gestion/mandat/${d.m.id}`)}>{mandateReference(d.m)}</a>}</td>}
              <td>{d.label}</td><td className="small">{d.action}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ rentabilité et documents

function Performance({ m, p, kpis, drafts }: { m: Mandate; p: Property; kpis: ReturnType<typeof investorKpis>; drafts: StatementDraft[] }) {
  const year = todayParis().slice(0, 4);
  const inYear = drafts.filter((d) => d.month.startsWith(year));
  const fees = inYear.reduce((a, d) => a + d.fees, 0);
  const collected = inYear.reduce((a, d) => a + d.collected, 0);
  return (
    <div className="two-col">
      <Section title="Rentabilité" info="Calculée à partir du coût d’acquisition, des charges annuelles et du crédit saisis sur la fiche du bien, et des honoraires du mandat.">
        <KeyValue items={[
          ['Loyer charges comprises', `${money2(kpis.rentCc)} par mois`],
          ['Rendement brut', kpis.grossYield === null ? 'coût d’acquisition à saisir sur la fiche du bien' : pct(kpis.grossYield * 100)],
          ['Rendement net (charges et honoraires)', kpis.netYield === null ? '—' : pct(kpis.netYield * 100)],
          ['Honoraires annuels estimés', `${money(kpis.annualFees)} TTC (${money(ht(kpis.annualFees, m.vat_rate))} HT)`],
          ['Charges annuelles non récupérables', money(kpis.annualCharges)],
          ['Cash-flow mensuel après crédit', money(kpis.monthlyCashflow)],
          ['Taux d’occupation', pct(kpis.occupancy * 100)],
        ]} />
        <p className="small"><a href={href(`/bien/${p.id}/simulation`)}>Simuler un arbitrage</a> (vente, passage en meublé, travaux) · <a href={href(`/bien/${p.id}/modifier`)}>compléter la fiche du bien</a></p>
      </Section>
      <Section title={`Année ${year}`}>
        <KeyValue items={[
          ['Encaissé', money2(collected)], ['Honoraires', money2(fees)], ['Part des honoraires', collected ? pct((fees / collected) * 100) : '—'],
          ['Aide à la déclaration', m.fiscal_included ? <>Incluse : <a href={href('/declaration')}>montants à reporter</a></> : 'Non incluse'],
        ]} />
      </Section>
    </div>
  );
}

function Documents({ propertyId }: { propertyId: string }) {
  const { data } = useStore();
  const docs = data.documents.filter((d) => d.property_id === propertyId);
  return (
    <Section title="Documents du bien" actions={<Button onClick={() => navigate('/documents')}>Ajouter dans Documents</Button>}>
      <ul className="plain-list">{REQUIRED_DOCS.map(([c, l]) => {
        const n = docs.filter((d) => d.category === c).length;
        return <li key={c}>{n ? <Pill tone="ok">{n}</Pill> : <Pill tone="warn">manquant</Pill>} {l}</li>;
      })}</ul>
      {!!docs.length && <div className="dt-scroll"><table className="dt-table compact">
        <thead><tr><th>Document</th><th>Catégorie</th><th>Ajouté le</th></tr></thead>
        <tbody>{docs.map((d) => <tr key={d.id}><td>{d.title}</td><td>{d.category}</td><td>{date(d.created_at.slice(0, 10))}</td></tr>)}</tbody>
      </table></div>}
    </Section>
  );
}
