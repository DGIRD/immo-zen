import { useMemo, useRef, useState, type FormEvent } from 'react';
import { EntryChoice, EntryModeToggle, useSimpleEntry } from '../ui/entryMode.tsx';
import { AutosaveStatus, useAutosave, useSerial } from '../ui/autosave.tsx';
import { useStore } from '../data/store.tsx';
import type { AcquisitionBreakdown, Contact, Insert, OccupationStatus, OwnershipMode, Property, PropertyStatus, PropertyType, PropertyUsage, TaxRegime } from '../data/types.ts';
import { acquisitionComponents, breakdownTotal, DEFAULT_TAX_INPUTS } from '../domain/fiscal.ts';
import { allowedRegimes, defaultRegime, ENTITY_KIND_LABELS, ownershipModeFor, propertyEntityIssues } from '../domain/entities.ts';
import { DPE_VALUES, OCCUPATION_LABELS, OWNERSHIP_LABELS, STATUS_LABELS, STATUS_ORDER, TAX_REGIME_LABELS, TYPE_LABELS, USAGE_LABELS } from '../domain/labels.ts';
import { money2, todayParis } from '../domain/format.ts';
import { ANNUAL_CHARGE_FIELDS, annualChargesTotal, autoTitle, LOAN_FIELDS, loanInfo, rentWithCharges } from '../domain/property.ts';
import { Button, focusFirstError, Help, NumberInput, PageHeader, Section, Select, TextArea, TextInput } from '../ui/components.tsx';
import { href, navigate } from '../ui/router.ts';
import { AddressFields } from '../ui/AddressFields.tsx';
import { EstimatePanel } from '../ui/EstimatePanel.tsx';
import { LoanScheduleBlock } from './LoanScheduleImport.tsx';

type Draft = Insert<Property> & { title: string };
const NEW = '__new__';

const entries = <K extends string>(o: Record<K, string>) => Object.entries(o) as [K, string][];

export function PropertyFormPage({ id, mode }: { id?: string; mode: 'prospect' | 'owned' }) {
  const { data, create, update } = useStore();
  // bien créé ici par l'enregistrement automatique : les enregistrements suivants le mettent à jour
  const [createdId, setCreatedId] = useState<string | null>(null);
  const serial = useSerial();
  const persistRef = useRef(persistNow); persistRef.current = persistNow;
  const existing = (id ?? createdId) ? data.properties.find((p) => p.id === (id ?? createdId)) : undefined;
  const [draft, setDraft] = useState<Draft>(() => {
    if (existing) return { ...existing };
    // « Ajouter ma résidence » (Mes biens) : …?mode=owned&usage=residence_principale
    const asked = new URLSearchParams(location.hash.split('?')[1] ?? '').get('usage') as PropertyUsage | null;
    const usage: PropertyUsage = mode === 'owned' && asked && asked in USAGE_LABELS ? asked : 'locatif';
    return { title: '', status: mode === 'owned' ? 'acquis' : 'repere', property_type: usage === 'locatif' ? 'appartement' : 'maison', vigilance: [], usage, ...(usage !== 'locatif' ? { occupation_status: 'usage_personnel' as const } : {}) };
  });
  const [newAgency, setNewAgency] = useState('');
  const [newAgent, setNewAgent] = useState('');
  const [agencyChoice, setAgencyChoice] = useState<string>(existing?.agency_id ?? '');
  const [agentChoice, setAgentChoice] = useState<string>(existing?.agent_id ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [simpleEntry, setSimple] = useSimpleEntry();
  const [vigilanceText, setVigilanceText] = useState('');

  const agencies = useMemo(() => data.contacts.filter((c) => c.kind === 'agence' && !c.archived_at).sort((a, b) => a.name.localeCompare(b.name, 'fr')), [data.contacts]);
  const agents = useMemo(() => data.contacts.filter((c) => c.kind === 'agent' && !c.archived_at && (!agencyChoice || agencyChoice === NEW || !c.organization_id || c.organization_id === agencyChoice))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr')), [data.contacts, agencyChoice]);

  /** Titre enregistré : celui saisi, sinon « Appartement 62 m², Orléans ». */
  const titleOf = (d: Draft) => d.title.trim() || autoTitle(d) || '';
  // erreurs de saisie (sans effet) : sert à la validation et à l'enregistrement automatique
  const errorsOf = (d: Draft): Record<string, string> => {
    const e: Record<string, string> = {};
    if (!titleOf(d)) e.title = simpleEntry && d.status === 'acquis' ? 'Indiquez la ville ou l’adresse, ou donnez un titre.' : 'Le titre est obligatoire.';
    for (const k of ['surface', 'asking_price', 'offer_price', 'works_budget', 'estimated_rent', 'charges_provision', 'acquisition_cost', 'rooms', ...ANNUAL_CHARGE_FIELDS.map(([f]) => f), 'loan_amount', 'loan_rate', 'loan_years', 'loan_insurance_monthly', 'loan_monthly_payment'] as const) {
      const v = d[k];
      if (v !== null && v !== undefined && (!Number.isFinite(v) || v < 0)) e[k] = 'Nombre positif attendu.';
    }
    if (d.loan_years === 0) e.loan_years = 'Durée supérieure à zéro.';
    if ((d.loan_rate ?? 0) > 30) e.loan_rate = 'Taux annuel en %, 30 au plus.';
    if ((d.loan_years ?? 0) > 40) e.loan_years = 'Durée de 40 ans au plus.';
    if (d.loan_amount && !d.loan_years && d.loan_monthly_payment == null) e.loan_years = 'Indiquez la durée, ou la mensualité si vous la connaissez.';
    if (d.estimate_low != null && d.estimate_high != null && d.estimate_low > d.estimate_high) e.estimate = 'La fourchette basse dépasse la fourchette haute.';
    if (d.surface === 0) e.surface = 'La surface doit être supérieure à zéro.';
    if (d.status !== 'acquis' && d.listing_url && !/^https?:\/\//i.test(d.listing_url)) e.listing_url = 'Adresse web commençant par http:// ou https://';
    if (agencyChoice === NEW && !newAgency.trim()) e.agency = 'Nom de l’agence à créer.';
    if (agentChoice === NEW && !newAgent.trim()) e.agent = 'Nom de l’agent à créer.';
    return e;
  };
  // enregistrement automatique : fiche existante mise à jour, nouveau bien créé dès qu'il a un titre
  const [baseline] = useState(() => JSON.stringify([draft, agencyChoice, agentChoice]));
  const formKey = [draft, agencyChoice, agentChoice, newAgency, newAgent];
  const autoErrors = errorsOf(draft);
  const auto = useAutosave({
    dirty: JSON.stringify([draft, agencyChoice, agentChoice]) !== baseline || !!newAgency || !!newAgent,
    ready: Object.keys(autoErrors).length === 0, snapshot: formKey, save: async () => (await persist(true)) !== false, disabled: !!id && !existing,
  });

  if (id && !existing) return <PageHeader title="Bien introuvable" subtitle="Il a peut-être été supprimé." />;
  const owned = draft.status === 'acquis';
  /** Résidence principale ou secondaire : pas de loyer, de charges locatives, de régime fiscal ni de bail. */
  const residence = owned && !!draft.usage && draft.usage !== 'locatif';
  /** Saisie essentielle (bien détenu) : lieu, surface, usage et loyer ; chaque rubrique suivante se déplie au besoin. */
  const simple = simpleEntry && owned;
  const fold = (summary: string) => (simple ? { collapsible: true, defaultOpen: false, summary } : {});
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  function validate(): boolean {
    const e = errorsOf(draft);
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function ensureContact(choice: string, name: string, kind: 'agence' | 'agent', orgId: string | null): Promise<string | null | false> {
    if (!choice) return null;
    if (choice !== NEW) return choice;
    const c = await create('pro_contacts', { kind, name: name.trim(), organization_id: kind === 'agent' ? orgId : null } as Insert<Contact>);
    return c ? c.id : false;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!validate()) { focusFirstError(); return; }
    const row = await persist(false);
    if (row) navigate(`/bien/${row}`);
  }

  /** Enregistre la fiche ; silencieux pour l'enregistrement automatique. Renvoie l'identifiant du bien (ou false). */
  function persist(silent: boolean): Promise<string | false> { return serial(() => persistRef.current(silent)); }
  async function persistNow(silent: boolean): Promise<string | false> {
    if (Object.keys(errorsOf(draft)).length) return false;
    setBusy(true);
    try {
      const agencyId = await ensureContact(agencyChoice, newAgency, 'agence', null);
      if (agencyId === false) return false;
      const agentId = await ensureContact(agentChoice, newAgent, 'agent', agencyId);
      if (agentId === false) return false;
      if (agencyChoice === NEW && agencyId) { setAgencyChoice(agencyId); setNewAgency(''); }
      if (agentChoice === NEW && agentId) { setAgentChoice(agentId); setNewAgent(''); }
      const { id: _i, user_id: _u, version: _v, created_at: _c, updated_at: _up, ...rest } = draft as Partial<Property>;
      const payload: Insert<Property> = { ...rest, title: titleOf(draft), agency_id: agencyId, agent_id: agentId };
      if (draft.status !== 'acquis') { payload.occupation_status = null; }
      // usage : envoyé seulement s'il n'est pas « locatif » ou s'il change (compatibilité avec une base pas encore migrée)
      if (!payload.usage || (payload.usage === 'locatif' && !existing?.usage)) delete payload.usage;
      // N'envoyer la provision que si elle est renseignée (compatibilité avec une base pas encore migrée)
      for (const k of ['charges_provision', ...ANNUAL_CHARGE_FIELDS.map(([f]) => f), ...LOAN_FIELDS, 'estimate_low', 'estimate_high', 'estimate_median', 'estimate_on', 'estimate_source', 'estimate_details', 'acquisition_breakdown'] as const) if (payload[k] === null || payload[k] === undefined) delete payload[k];
      // tableau d'amortissement : envoyé s'il est importé, ou pour le retirer (null) ; jamais s'il n'a jamais existé (base pas encore migrée)
      if (payload.loan_schedule == null && !existing?.loan_schedule) delete payload.loan_schedule;
      if (existing) {
        const row = await update('properties', existing, payload, `Le bien « ${existing.title} »`);
        return row ? row.id : false;
      }
      const row = await create('properties', payload);
      if (!row) return false;
      // nouveau bien créé par l'enregistrement automatique : on continue la saisie, adresse mise à jour sans recharger l'écran
      setCreatedId(row.id);
      if (silent) history.replaceState(null, '', `#/bien/${row.id}/modifier`);
      return row.id;
    } finally {
      setBusy(false);
    }
  }

  const statusOptions = (existing ? STATUS_ORDER : STATUS_ORDER.filter((s) => (mode === 'owned' ? s === 'acquis' : s !== 'acquis' && s !== 'archive')))
    .map((s) => [s, STATUS_LABELS[s]] as const);

  return (
    <form onSubmit={submit} noValidate>
      <PageHeader title={existing ? `Modifier « ${existing.title} »` : mode === 'owned' ? 'Ajouter un bien détenu' : 'Ajouter un projet d’achat'}
        actions={<>
          {/* enregistrement automatique : « Fermer » garde ce qui est saisi (rien n'est annulé) */}
          <Button onClick={() => (existing ? navigate(`/bien/${existing.id}`) : history.back())} title="Les modifications sont enregistrées automatiquement">Fermer</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer et fermer'}</Button>
        </>} />
      <div className="sim-topbar">
        <p className="autosave-line"><AutosaveStatus state={auto.state} savedAt={auto.savedAt} /></p>
        {owned && <EntryModeToggle simple={simpleEntry} onChange={setSimple} />}
      </div>
      {!id && !existing && owned && <EntryChoice owned locked={JSON.stringify([draft, agencyChoice, agentChoice]) !== baseline} />}
      {simple && !existing && <p className="entry-intro">Quatre informations suffisent. Le reste se complète plus tard, quand vous en avez besoin.</p>}
      {Object.keys(errors).length > 0 && <p className="form-error" role="alert">Corrigez les champs signalés.</p>}

      {simple ? (
        <Section title="L’essentiel">
          <div className="grid">
            <AddressFields value={draft} onChange={(a) => setDraft((d) => ({ ...d, ...a }))} />
            <NumberInput label="Surface" suffix="m²" value={draft.surface} onChange={(v) => set('surface', v)} error={errors.surface} />
            <Select label="Usage du bien" value={draft.usage ?? 'locatif'} onChange={(v) => setDraft((d) => ({ ...d, usage: (v ?? 'locatif') as PropertyUsage,
            ...(v && v !== 'locatif' ? { occupation_status: 'usage_personnel' as const, tax_regime: null } : d.occupation_status === 'usage_personnel' ? { occupation_status: 'vacant' as const } : {}) }))}
            options={entries(USAGE_LABELS)} hint={residence ? 'Hors gestion locative : figure dans le bilan patrimonial du dossier banque, avec son crédit.' : undefined} />
            {!residence && <NumberInput label="Loyer hors charges" suffix="€/mois" value={draft.estimated_rent} onChange={(v) => set('estimated_rent', v)} error={errors.estimated_rent} hint="Le bail, créé ensuite, le remplacera." />}
          </div>
          <details className="more-fields">
            <summary>Préciser le bien <span className="muted small">{[TYPE_LABELS[draft.property_type ?? 'appartement'], draft.rooms ? `${draft.rooms} pièces` : null, draft.dpe ? `DPE ${draft.dpe}` : null].filter(Boolean).join(', ')}</span></summary>
            <div className="grid">
              <TextInput label="Titre" wide value={draft.title} onChange={(v) => set('title', v)} error={errors.title} maxLength={200} placeholder={titleOf(draft) || 'Ex. T2 lumineux proche gare'} hint="Vide : type, surface et ville." />
              <Select label="Type" value={draft.property_type ?? 'appartement'} onChange={(v) => set('property_type', (v ?? 'appartement') as PropertyType)} options={entries(TYPE_LABELS)} />
              <NumberInput label="Pièces" value={draft.rooms} onChange={(v) => set('rooms', v === null ? null : Math.round(v))} error={errors.rooms} />
              <Select label="DPE renseigné" value={draft.dpe ?? null} onChange={(v) => set('dpe', v)} allowEmpty="Non renseigné" options={DPE_VALUES.map((d) => [d, d] as const)} />
              {existing && <Select label="Statut d’acquisition" value={draft.status ?? 'repere'} onChange={(v) => set('status', (v ?? 'repere') as PropertyStatus)} options={statusOptions}
            hint={!owned && existing ? '« Acquis » transfère le bien dans Mes biens.' : undefined} />}
            </div>
          </details>
        </Section>
      ) : (
      <Section title="Le bien">
        <div className="grid">
          <TextInput label="Titre" required wide value={draft.title} onChange={(v) => set('title', v)} error={errors.title} maxLength={200} placeholder="Ex. T2 lumineux proche gare" />
          <Select label="Type" value={draft.property_type ?? 'appartement'} onChange={(v) => set('property_type', (v ?? 'appartement') as PropertyType)} options={entries(TYPE_LABELS)} />
          <Select label="Statut d’acquisition" value={draft.status ?? 'repere'} onChange={(v) => set('status', (v ?? 'repere') as PropertyStatus)} options={statusOptions}
            hint={!owned && existing ? '« Acquis » transfère le bien dans Mes biens.' : undefined} />
          {owned && <Select label="Usage du bien" value={draft.usage ?? 'locatif'} onChange={(v) => setDraft((d) => ({ ...d, usage: (v ?? 'locatif') as PropertyUsage,
            ...(v && v !== 'locatif' ? { occupation_status: 'usage_personnel' as const, tax_regime: null } : d.occupation_status === 'usage_personnel' ? { occupation_status: 'vacant' as const } : {}) }))}
            options={entries(USAGE_LABELS)} hint={residence ? 'Hors gestion locative : figure dans le bilan patrimonial du dossier banque, avec son crédit.' : undefined} />}
          <AddressFields value={draft} onChange={(a) => setDraft((d) => ({ ...d, ...a }))} />
          <NumberInput label="Surface" suffix="m²" value={draft.surface} onChange={(v) => set('surface', v)} error={errors.surface} />
          <NumberInput label="Pièces" value={draft.rooms} onChange={(v) => set('rooms', v === null ? null : Math.round(v))} error={errors.rooms} />
          <Select label="DPE renseigné" value={draft.dpe ?? null} onChange={(v) => set('dpe', v)} allowEmpty="Non renseigné" options={DPE_VALUES.map((d) => [d, d] as const)} />
          {!owned && <TextInput label="Lien de l’annonce" type="url" wide value={draft.listing_url} onChange={(v) => set('listing_url', v || null)} error={errors.listing_url} placeholder="https://" />}
        </div>
      </Section>
      )}

      {owned && !residence && !simple ? (
        <Section title="Loyer">
          <div className="grid">
            <NumberInput label="Loyer hors charges" suffix="€/mois" value={draft.estimated_rent} onChange={(v) => set('estimated_rent', v)} error={errors.estimated_rent} />
            <NumberInput label="Provision sur charges" suffix="€/mois" value={draft.charges_provision} onChange={(v) => set('charges_provision', v)} error={errors.charges_provision} />
            <div className="field">
              <span className="label" id="loyer-cc">Loyer charges comprises</span>
              <output className="computed" aria-labelledby="loyer-cc">{money2(rentWithCharges(draft))}<small> / mois</small></output>
              <small className="muted">Calculé : loyer hors charges + provision.</small>
            </div>
          </div>
        </Section>
      ) : null}

      {residence ? null : owned ? (
        <Section key={`charges-${simple}`} title="Charges annuelles" {...fold(annualChargesTotal(draft) ? `${money2(annualChargesTotal(draft)!)} par an` : 'Taxe foncière, copropriété, assurance')}>
          <div className="grid">
            {simple && <NumberInput label="Provision sur charges" suffix="€/mois" value={draft.charges_provision} onChange={(v) => set('charges_provision', v)} error={errors.charges_provision} hint="Versée par le locataire en plus du loyer." />}
            {ANNUAL_CHARGE_FIELDS.map(([k, label]) => (
              <NumberInput key={k} label={label} suffix="€/an" value={draft[k] ?? null} onChange={(v) => set(k, v)} error={errors[k]}
                hint={k === 'management_annual' ? 'Honoraires de l’agence ou de l’administrateur de biens.' : k === 'gli_annual' ? 'Garantie loyers impayés.' : undefined} />
            ))}
            <div className="field">
              <span className="label" id="charges-total">Total des charges</span>
              <output className="computed" aria-labelledby="charges-total">{money2(annualChargesTotal(draft) ?? 0)}<small> / an</small></output>
              <small className="muted">Soit {money2((annualChargesTotal(draft) ?? 0) / 12)} par mois.</small>
            </div>
          </div>
          <Help>Ces montants pré-remplissent les simulations du bien. Les dépenses réellement payées se saisissent dans Dépenses.</Help>
        </Section>
      ) : (
        <Section title="Prix, surface et loyer">
          <p>{[draft.surface ? `${String(draft.surface).replace('.', ',')} m²` : null, draft.asking_price ? `présentation ${money2(draft.asking_price)}` : null, draft.offer_price ? `proposé ${money2(draft.offer_price)}` : null, draft.estimated_rent ? `loyer ${money2(draft.estimated_rent)} / mois` : null].filter(Boolean).join(' · ') || 'Pas encore simulé.'}</p>
          <Help>Ces valeurs se saisissent une seule fois, dans le simulateur, qui met à jour la fiche du bien.</Help>
          {existing && <Button onClick={() => navigate(existing.primary_scenario_id ? `/simulateur/${existing.primary_scenario_id}` : `/simulateur?bien=${existing.id}`)}>Ouvrir le simulateur</Button>}
        </Section>
      )}

      {owned && (
        <Section title="Estimation du prix actuel" collapsible defaultOpen={false}
          summary={draft.estimate_low != null && draft.estimate_high != null ? `${money2(draft.estimate_low)} – ${money2(draft.estimate_high)}` : 'Non estimé'}>
          <EstimatePanel value={draft} input={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
            compareTo={draft.acquisition_cost ?? existing?.acquisition_snapshot?.results?.totalCost ?? null} compareLabel="Coût d’acquisition" />
        </Section>
      )}

      {owned && <LoanSection key={`credit-${simple}`} folded={simple} draft={draft} set={set} errors={errors} snapshot={existing?.acquisition_snapshot ?? null} />}

      {owned && (
        <Section key={`detention-${simple}`} title="Détention" collapsible defaultOpen={!existing && !simple}
          summary={[draft.ownership_mode ? OWNERSHIP_LABELS[draft.ownership_mode] : null, residence ? null : draft.tax_regime ? TAX_REGIME_LABELS[draft.tax_regime] : 'régime fiscal à choisir', draft.acquired_at ? `acquis le ${draft.acquired_at.split('-').reverse().join('/')}` : null].filter(Boolean).join(' · ')}>
          <div className="grid">
            {data.entities.length > 0 && (
              <Select label="Détenu par" value={draft.entity_id ?? null} allowEmpty="Le foyer (nom propre)"
                options={data.entities.filter((e) => !e.archived_at || e.id === draft.entity_id).map((e) => [e.id, `${e.name} (${ENTITY_KIND_LABELS[e.kind]})`] as const)}
                onChange={(v) => setDraft((d) => {
                  const e = v ? data.entities.find((x) => x.id === v) : null;
                  const kind = e?.kind ?? 'foyer';
                  const mode = ownershipModeFor(kind);
                  const regime = d.tax_regime && !allowedRegimes(kind).includes(d.tax_regime) ? defaultRegime(kind) : d.tax_regime;
                  return { ...d, entity_id: v, ownership_mode: e ? (mode === 'autre' ? d.ownership_mode ?? 'autre' : mode) : d.ownership_mode === 'sci_is' || d.ownership_mode === 'sci_ir' ? 'nom_propre' : d.ownership_mode, tax_regime: residence ? d.tax_regime : regime ?? null };
                })}
                hint={<a href={href('/societes')}>Gérer les sociétés et indivisions</a>} />
            )}
            <Select label="Mode de détention" value={draft.ownership_mode ?? null} onChange={(v) => set('ownership_mode', v as OwnershipMode | null)} allowEmpty="Non renseigné" options={entries(OWNERSHIP_LABELS)} />
            {!residence && <Select label="Régime fiscal renseigné" value={draft.tax_regime ?? null} onChange={(v) => set('tax_regime', v as TaxRegime | null)} allowEmpty="Non renseigné" options={entries(TAX_REGIME_LABELS)}
              hint="Utilisé par la déclaration fiscale." />}
            <TextInput label="Date d’acquisition" type="date" value={draft.acquired_at} onChange={(v) => set('acquired_at', v || null)} />
            <NumberInput label="Coût d’acquisition réel" suffix="€" value={draft.acquisition_cost} onChange={(v) => set('acquisition_cost', v)} error={errors.acquisition_cost}
              hint="Prix + frais réellement payés. Sinon, le coût du scénario acquis est utilisé." />
            {!residence && <Select label="Occupation" value={draft.occupation_status ?? 'vacant'} onChange={(v) => set('occupation_status', (v ?? 'vacant') as OccupationStatus)}
              options={entries(OCCUPATION_LABELS)} hint="« Loué » découle des baux en cours." />}
          </div>
          {data.entities.length === 0 && !residence && (
            <p className="muted small">Bien détenu par une SCI, une indivision ou une holding ? <a href={href('/societes/nouvelle')}>Déclarez la structure</a> pour suivre les associés et les déclarations.</p>
          )}
          {(() => {
            const issues = propertyEntityIssues({ ...(draft as Property), status: 'acquis' }, data.entities.find((e) => e.id === draft.entity_id) ?? null);
            return issues.length > 0 && <ul className="warnings">{issues.map((m) => <li key={m}>{m}</li>)}</ul>;
          })()}
        </Section>
      )}

      {owned && !residence && <BreakdownSection draft={draft} set={set} />}

      <Section title="Agence et agent" collapsible defaultOpen={!owned}
        summary={[agencies.find((a) => a.id === agencyChoice)?.name, agents.find((a) => a.id === agentChoice)?.name].filter(Boolean).join(' · ') || 'Aucun'}>
        <div className="grid">
          <Select label="Agence" value={agencyChoice} onChange={(v) => { setAgencyChoice(v ?? ''); }} allowEmpty="Aucune" error={errors.agency}
            options={[...agencies.map((a) => [a.id, a.name] as const), [NEW, '+ Nouvelle agence…'] as const]} />
          {agencyChoice === NEW && <TextInput label="Nom de la nouvelle agence" value={newAgency} onChange={setNewAgency} error={errors.agency} />}
          <Select label="Agent" value={agentChoice} onChange={(v) => setAgentChoice(v ?? '')} allowEmpty="Aucun" error={errors.agent}
            options={[...agents.map((a) => [a.id, a.name] as const), [NEW, '+ Nouvel agent…'] as const]} />
          {agentChoice === NEW && <TextInput label="Nom du nouvel agent" value={newAgent} onChange={setNewAgent} error={errors.agent} />}
        </div>
        <p className="muted small">Coordonnées et échanges : rubrique Contacts.</p>
      </Section>

      {!owned && (
        <Section title="Suivi">
          <div className="grid">
            <TextInput label="Prochaine action" wide value={draft.next_action} onChange={(v) => set('next_action', v || null)} maxLength={300} placeholder="Ex. Demander les PV d’AG" />
            <TextInput label="Date de relance" type="date" value={draft.follow_up_date} onChange={(v) => set('follow_up_date', v || null)} />
            <TextInput label="Date et heure de visite" type="datetime-local" value={draft.visit_at ? toLocalInput(draft.visit_at) : ''}
              onChange={(v) => set('visit_at', v ? new Date(v).toISOString() : null)} />
          </div>
        </Section>
      )}

      <Section key={`notes-${simple}`} title="Commentaires et vigilance" collapsible defaultOpen={!existing && !simple}
        summary={[draft.comments ? 'commentaire' : null, (draft.vigilance ?? []).length ? `${(draft.vigilance ?? []).length} élément(s) de vigilance` : null].filter(Boolean).join(' · ') || 'Aucun'}>
        <div className="grid">
          <TextArea label="Commentaires" value={draft.comments} onChange={(v) => set('comments', v || null)} rows={5} />
        </div>
        <div className="vigilance-edit">
          <p className="label">Éléments de vigilance</p>
          <ul>
            {(draft.vigilance ?? []).map((v, i) => (
              <li key={`${v}-${i}`}>
                <span>{v}</span>
                <button type="button" className="link danger" onClick={() => set('vigilance', (draft.vigilance ?? []).filter((_, j) => j !== i))}>Retirer</button>
              </li>
            ))}
          </ul>
          <div className="row">
            <input aria-label="Nouvel élément de vigilance" value={vigilanceText} placeholder="Ex. Toiture à refaire, procédure en copropriété…" onChange={(e) => setVigilanceText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (vigilanceText.trim()) { set('vigilance', [...(draft.vigilance ?? []), vigilanceText.trim()]); setVigilanceText(''); } } }} />
            <Button size="sm" onClick={() => { if (vigilanceText.trim()) { set('vigilance', [...(draft.vigilance ?? []), vigilanceText.trim()]); setVigilanceText(''); } }}>Ajouter</Button>
          </div>
        </div>
      </Section>

      <div className="form-foot">
        <Button onClick={() => (existing ? navigate(`/bien/${existing.id}`) : history.back())}>Annuler</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</Button>
      </div>
    </form>
  );
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function LoanSection({ draft, set, errors, snapshot, folded }: {
  folded: boolean;
  draft: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void; errors: Record<string, string>; snapshot: Property['acquisition_snapshot'];
}) {
  const info = loanInfo(draft, todayParis());
  const snap = snapshot?.inputs;
  const snapLoan = snapshot?.results?.loanAmount ?? 0;
  const canImport = !draft.loan_amount && snap && snap.useLoan !== false && snapLoan > 0;
  return (
    <Section title="Crédit" {...(folded ? { collapsible: true, defaultOpen: false, summary: info ? `${money2(info.payment + info.insurance)} par mois` : 'Montant, taux, durée' } : {})} actions={canImport ? (
      <Button size="sm" onClick={() => {
        set('loan_amount', snapLoan);
        if (snap.interestRate != null) set('loan_rate', snap.interestRate);
        if (snap.loanYears != null) set('loan_years', snap.loanYears);
        if (snap.insuranceRate != null) set('loan_insurance_monthly', Math.round(snapLoan * snap.insuranceRate / 12) / 100);
        if (!draft.loan_start_date && draft.acquired_at) set('loan_start_date', draft.acquired_at);
      }}>Reprendre le crédit de la simulation</Button>
    ) : undefined}>
      <div className="grid">
        <NumberInput label="Montant emprunté" suffix="€" value={draft.loan_amount ?? null} onChange={(v) => set('loan_amount', v)} error={errors.loan_amount} />
        <NumberInput label="Taux du crédit" suffix="% / an" value={draft.loan_rate ?? null} onChange={(v) => set('loan_rate', v)} error={errors.loan_rate} hint="Taux nominal, hors assurance" />
        <NumberInput label="Durée" suffix="ans" value={draft.loan_years ?? null} onChange={(v) => set('loan_years', v)} error={errors.loan_years} />
        <TextInput label="Première échéance" type="date" value={draft.loan_start_date} onChange={(v) => set('loan_start_date', v || null)} hint="Pour le capital restant dû et la fin du crédit" />
        <NumberInput label="Assurance emprunteur" suffix="€ / mois" value={draft.loan_insurance_monthly ?? null} onChange={(v) => set('loan_insurance_monthly', v)} error={errors.loan_insurance_monthly} />
        <NumberInput label="Mensualité hors assurance" suffix="€ / mois" value={draft.loan_monthly_payment ?? null} onChange={(v) => set('loan_monthly_payment', v)} error={errors.loan_monthly_payment}
          hint={info?.computed && info.payment ? `Calculée : ${money2(info.payment)}. Saisissez celle de votre offre de prêt si elle diffère.` : 'Laissez vide pour la calculer.'} />
        <div className="field">
          <span className="label" id="loan-total">Mensualité assurance comprise</span>
          <output className="computed" aria-labelledby="loan-total">{money2(info ? info.payment + info.insurance : 0)}<small> / mois</small></output>
          <small className="muted">{info?.remaining != null ? `Capital restant dû : ${money2(info.remaining)}${info.endDate ? `, fin le ${info.endDate.split('-').reverse().join('/')}` : ''}.` : 'Utilisée pour le cash-flow du bien.'}</small>
        </div>
        <LoanScheduleBlock draft={draft} set={(k, v) => set(k, v as never)} />
      </div>
    </Section>
  );
}

/**
 * Décomposition du coût d'acquisition (déclaration au réel, liasse LMNP) : prix, part du terrain, frais de notaire
 * et d'agence, mobilier compris dans la vente, avec leurs durées ; aperçu des composants et des dotations annuelles.
 */
function BreakdownSection({ draft, set }: { draft: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void }) {
  const b: AcquisitionBreakdown = draft.acquisition_breakdown ?? {};
  const patch = (k: keyof AcquisitionBreakdown, v: number | string | null) => {
    const next = { ...b, [k]: v };
    const empty = Object.values(next).every((x) => x === null || x === undefined);
    set('acquisition_breakdown', empty ? null : next);
  };
  const comps = acquisitionComponents({ acquisition_breakdown: b });
  const total = breakdownTotal({ acquisition_breakdown: b });
  const cost = draft.acquisition_cost ?? null;
  const d = DEFAULT_TAX_INPUTS;
  return (
    <Section title="Décomposition du coût d’acquisition (déclaration au réel)" collapsible defaultOpen={false}
      summary={total ? `Total ${money2(total)}` : 'Non décomposé (facultatif)'}
      info="Pour l’amortissement en LMNP au réel et la liasse fiscale : le terrain n’est pas amortissable ; la construction, les frais de notaire et d’agence et le mobilier compris dans la vente s’amortissent chacun sur leur durée, à partir de la date d’acquisition. Facultatif : sans décomposition, la déclaration amortit le coût d’acquisition global.">
      <div className="grid">
        <NumberInput label="Prix d’achat (net vendeur)" suffix="€" value={b.price ?? null} onChange={(v) => patch('price', v)} hint="Prix de l’acte, hors frais" />
        <NumberInput label="Part du terrain" suffix="%" value={b.land_pct ?? null} onChange={(v) => patch('land_pct', v)} hint={`Non amortissable ; ${d.land_pct} % par défaut (souvent 15 à 25 %)`} />
        <NumberInput label="Frais de notaire" suffix="€" value={b.notary ?? null} onChange={(v) => patch('notary', v)} hint="Droits de mutation, émoluments, débours" />
        <NumberInput label="Frais d’agence" suffix="€" value={b.agency ?? null} onChange={(v) => patch('agency', v)} hint="S’ils sont à la charge de l’acquéreur" />
        <NumberInput label="Mobilier compris dans la vente" suffix="€" value={b.furniture ?? null} onChange={(v) => patch('furniture', v)} hint="Inclus dans le prix, amorti à part" />
        <NumberInput label="Amortissement de la construction" suffix="ans" value={b.building_years ?? null} onChange={(v) => patch('building_years', v)} hint={`${d.building_years} ans par défaut (souvent 25 à 40)`} />
        <NumberInput label="Amortissement des frais d’acquisition" suffix="ans" value={b.fees_years ?? null} onChange={(v) => patch('fees_years', v)} hint="Par défaut : celle de la construction" />
        <NumberInput label="Amortissement du mobilier" suffix="ans" value={b.furniture_years ?? null} onChange={(v) => patch('furniture_years', v)} hint={`${d.furniture_years} ans par défaut`} />
        <TextInput label="Début de l’amortissement" type="date" value={b.start ?? null} onChange={(v) => patch('start', v || null)} hint="Mise en location ; par défaut, date d’acquisition" />
      </div>
      {comps && (
        <div className="dt-scroll">
          <table className="dt-table compact breakdown-table">
            <thead><tr><th>Composant</th><th className="num">Valeur</th><th className="num">Durée</th><th className="num">Dotation annuelle</th></tr></thead>
            <tbody>{comps.map((c) => (
              <tr key={c.label}><td>{c.label}</td><td className="num">{money2(c.base)}</td><td className="num">{c.years ? `${c.years} ans` : 'non amortissable'}</td><td className="num">{c.years ? money2(c.base / c.years) : '—'}</td></tr>
            ))}</tbody>
            <tfoot><tr className="total"><td>Total</td><td className="num">{money2(total ?? 0)}</td><td /><td className="num">{money2(comps.reduce((a, c) => a + (c.years ? c.base / c.years : 0), 0))}</td></tr></tfoot>
          </table>
        </div>
      )}
      {total !== null && (cost === null || Math.abs(total - cost) >= 1) && (
        <p className="note note-info">{cost === null ? `Coût d’acquisition réel non renseigné ; total de la décomposition : ${money2(total)}.` : `Le total de la décomposition (${money2(total)}) diffère du coût d’acquisition réel (${money2(cost)}).`}{' '}
          <button type="button" className="link" onClick={() => set('acquisition_cost', total)}>Reprendre {money2(total)} comme coût d’acquisition</button></p>
      )}
    </Section>
  );
}
