import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EntryChoice, EntryModeToggle, useSimpleEntry } from '../ui/entryMode.tsx';
import { AutosaveStatus, useAutosave, useSerial } from '../ui/autosave.tsx';
import { useStore } from '../data/store.tsx';
import type { Property, PropertyStatus, PropertyType, Scenario } from '../data/types.ts';
import { DPE_VALUES, STATUS_LABELS, STATUS_ORDER, TYPE_LABELS } from '../domain/labels.ts';
import { AddressFields } from '../ui/AddressFields.tsx';
import { downloadBlob, stamp, toXlsx } from '../domain/exporting.ts';
import { BankDossierButton } from './BankDossier.tsx';
import { PurchaseOfferButton } from './PurchaseOffer.tsx';
import { money, money2, pct, todayParis } from '../domain/format.ts';
import { autoTitle, inputsFromProperty, isProspect, primaryScenario, prospectFieldsFromSimulation } from '../domain/property.ts';
import { maxPriceFor } from '../domain/simLevers.ts';
import { autoProvisionMonthly, autoRecoverableAnnual, ENGINE_VERSION, normalizeInputs, simulate, simulatedCashflow, summarize, type FieldError, type SimulationInputs } from '../domain/simulator.ts';
import { ActionGroup, Button, focusFirstError, Checkbox, Help, NumberInput, PageHeader, Section, Select, TextArea, TextInput } from '../ui/components.tsx';
import { EstimatePanel, type EstimateFields } from '../ui/EstimatePanel.tsx';
import { MarketRentPanel } from '../ui/MarketRentPanel.tsx';
import { RentComplementFields } from '../ui/RentComplement.tsx';
import { LoanRateHint, useLoanData } from '../ui/LoanRateHint.tsx';
import { proposedRate, rateScenarios } from '../domain/loanRates.ts';
import type { MarketRentSnapshot } from '../domain/marketRent.ts';
import { ListingImport } from '../ui/ListingImport.tsx';
import type { ListingData, ListingField } from '../../supabase/functions/_shared/listing.ts';
import { SimResult } from '../ui/SimResult.tsx';
import { SimLevers } from './SimLevers.tsx';
import { href, navigate, useRoute } from '../ui/router.ts';
import { cleanListingUrl, clearHandoff, peekHandoff } from '../domain/listingHandoff.ts';

/**
 * Fiche d'un bien en prospection et sa simulation, saisies dans un seul écran (une seule simulation par bien).
 * Sans `propertyId` : création d'un bien en prospection. Bien détenu : simulation seule, la fiche se modifie dans Mes biens.
 */
export function SimulatorPage({ propertyId }: { propertyId?: string }) {
  const { data, simulatorDefaults, create, update, notify } = useStore();
  const initialProperty = propertyId ?? null;
  const property = initialProperty ? data.properties.find((p) => p.id === initialProperty) : undefined;
  const scenario = property ? primaryScenario(property, data.scenarios) ?? undefined : undefined;
  const scenarioId = scenario?.id;

  const initial = useMemo<SimulationInputs>(() => {
    if (scenario) {
      const base = normalizeInputs(scenario.inputs, simulatorDefaults);
      // champs ajoutés après l'enregistrement du scénario : repris du bien lié
      if (property && !base.surface && property.surface) base.surface = property.surface;
      if (property && !base.askingPrice && property.asking_price) base.askingPrice = property.asking_price;
      return base;
    }
    if (property) return inputsFromProperty(property, simulatorDefaults);
    return { ...simulatorDefaults };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario?.id, property?.id]);

  const [inputs, setInputs] = useState<SimulationInputs>(initial);
  const [linked, setLinked] = useState<string | null>(initialProperty);
  // Fiche du bien saisie dans le même écran (prospection) : une seule saisie pour le bien et sa simulation
  const bienOf = (p?: Property): Bien => ({
    title: p?.title ?? '', address: p?.address ?? null, zip: p?.zip ?? null, city: p?.city ?? null, property_type: p?.property_type ?? 'appartement',
    rooms: p?.rooms ?? null, dpe: p?.dpe ?? null, listing_url: p?.listing_url ?? null, status: p?.status ?? 'repere',
    agency_id: p?.agency_id ?? null, agent_id: p?.agent_id ?? null, next_action: p?.next_action ?? null, follow_up_date: p?.follow_up_date ?? null,
    visit_at: p?.visit_at ?? null, comments: p?.comments ?? null, vigilance: p?.vigilance ?? [],
    estimate_low: p?.estimate_low ?? null, estimate_high: p?.estimate_high ?? null, estimate_median: p?.estimate_median ?? null,
    estimate_on: p?.estimate_on ?? null, estimate_source: p?.estimate_source ?? null, estimate_details: p?.estimate_details ?? null,
    furnished: p?.furnished ?? null, construction_year: p?.construction_year ?? null, rent_zone: p?.rent_zone ?? null, market_rent: p?.market_rent ?? null,
    rent_complement: p?.rent_complement ?? null, rent_complement_reason: p?.rent_complement_reason ?? null,
  });
  // nouvelle agence ou nouvel agent créés à l'enregistrement
  const [newAgency, setNewAgency] = useState('');
  const [newAgent, setNewAgent] = useState('');
  /** Saisie essentielle : quatre informations, le reste dans des blocs à ouvrir ; mémorisée sur cet appareil. */
  const [simple, setSimple] = useSimpleEntry();
  /** Hypothèse avancée : affichée en saisie complète, ou dès qu'elle a une valeur (rien n'est jamais caché s'il compte dans le calcul). */
  const adv = (k: keyof SimulationInputs, def: unknown = 0) => !simple || (inputs[k] !== def && inputs[k] !== null && inputs[k] !== undefined);
  /** Erreurs affichées sous les champs après un enregistrement refusé. */
  const [showErrors, setShowErrors] = useState(false);
  // nouvelle fiche ouverte depuis une annonce (« Ajouter depuis une annonce » ou favori « Envoyer à Immo-Zen ») : lecture dès l'ouverture
  const query = useRoute().query;
  const [autoDone, setAutoDone] = useState(false); // une seule lecture, même si l'on change ensuite de niveau de saisie
  const [autoRead] = useState(() => {
    if (initialProperty) return null;
    const handoff = query.get('depuis') === 'favori' ? peekHandoff() : null;
    const url = handoff?.url ?? cleanListingUrl(query.get('annonce'));
    return handoff || url ? { url, html: handoff?.html ?? null, apply: true, done: () => { clearHandoff(); setAutoDone(true); } } : null;
  });
  const [bien, setBien] = useState<Bien>(() => ({ ...bienOf(property), ...(autoRead?.url ? { listing_url: autoRead.url } : {}) }));
  const [bienBase, setBienBase] = useState<Bien>(() => bienOf(property));
  const setB = <K extends keyof Bien>(k: K, v: Bien[K]) => setBien((b) => ({ ...b, [k]: v }));
  const [detail, setDetail] = useState<'annuel' | 'mensuel' | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setInputs(initial); }, [initial]);

  const outcome = useMemo(() => simulate(inputs), [inputs]);
  const err = (f: keyof SimulationInputs) => (!outcome.ok ? outcome.errors.find((e: FieldError) => e.field === f)?.message : undefined);
  const set = <K extends keyof SimulationInputs>(k: K, v: SimulationInputs[K] | null) => setInputs((i) => ({ ...i, [k]: v ?? (typeof i[k] === 'number' ? 0 : i[k]) }));
  const num = (k: keyof SimulationInputs, label: string, suffix: string, hint?: string) => (
    <NumberInput label={label} suffix={suffix} value={inputs[k] as number} onChange={(v) => set(k, (v ?? 0) as never)} error={err(k)} hint={hint} />
  );
  // Charges de copropriété : part récupérable et provision proposées à 80 %, sauf si elles ont été modifiées à la main
  const setCopro = (v: number | null) => setInputs((i) => {
    const copro = v ?? 0;
    const next = { ...i, coproChargesAnnual: copro };
    if (!i.coproRecoverableAnnual || i.coproRecoverableAnnual === autoRecoverableAnnual(i.coproChargesAnnual)) next.coproRecoverableAnnual = autoRecoverableAnnual(copro);
    if (!i.chargesProvisionMonthly || i.chargesProvisionMonthly === autoProvisionMonthly(i.coproChargesAnnual)) next.chargesProvisionMonthly = autoProvisionMonthly(copro);
    return next;
  });
  const live = outcome.ok ? outcome.result : null;
  /** Prix demandé (saisie essentielle) : le prix proposé le suit, frais d'agence inclus, tant qu'il n'a pas été changé. */
  const setAsking = (v: number | null) => setInputs((i) => {
    const asking = v ?? 0;
    if (!i.price) return { ...i, askingPrice: asking, price: asking, priceMode: 'honoraires_inclus', agencyFees: 0 };
    return { ...i, askingPrice: asking, ...(i.price === i.askingPrice ? { price: asking } : {}) };
  });
  /** Titre enregistré : celui saisi, sinon « Appartement 62 m², Orléans ». */
  const title = bien.title.trim() || autoTitle({ ...bien, surface: inputs.surface }) || '';
  /** Rubrique repliée avec son résumé en saisie essentielle, dépliée en saisie complète. */
  const fold = (summary: string) => (simple ? { collapsible: true, defaultOpen: false, summary } : {});
  /** Prix d'équilibre, frais d'agence inclus : seulement quand le loyer ne couvre pas tout. */
  const zeroPrice = useMemo(() => (live && live.cashflowMonthlyYear1 < 0 ? maxPriceFor(inputs, live.monthlyRent, 0) : null), [live, inputs]);
  // projet déjà chiffré : les curseurs passent en premier, la fiche se replie ; ordre figé pendant la saisie
  const [opened] = useState(() => (property && (initial.price > 0 || initial.askingPrice > 0) ? initial : null));
  const [leversOpen, setLeversOpen] = useState(false);
  /** Loyer au m² : en saisie essentielle, affiché seulement s'il sert au calcul (le loyer se règle au curseur). */
  const rentPerM2 = !simple || (inputs.rentMode !== 'manuel' && (inputs.rentM2Low > 0 || inputs.rentM2High > 0));
  const loanData = useLoanData();
  // charges mensuelles du bien, pour passer du loyer charges comprises au loyer hors charges
  const chargesMonthly = inputs.chargesProvisionMonthly > 0 ? inputs.chargesProvisionMonthly : inputs.coproChargesAnnual > 0 ? autoProvisionMonthly(inputs.coproChargesAnnual) : null;
  /** Reprend la fourchette de marché (hors charges) dans la simulation : uniquement sur clic. */
  function applyMarketRange(m: MarketRentSnapshot) {
    const s2 = inputs.surface || m.surface;
    if (!s2) return;
    const lo = m.hc?.low ?? m.low, hi = m.hc?.high ?? m.high;
    setInputs((i) => ({ ...i, rentM2Low: Math.round((lo / s2) * 100) / 100, rentM2High: Math.round((hi / s2) * 100) / 100, rentMode: i.rentMode === 'manuel' ? 'bas' : i.rentMode }));
    notify(`Loyers au m² repris de la fourchette de marché${m.hc ? ' (hors charges)' : ' (charges comprises : renseignez la provision sur charges)'}.`);
  }
  function applyMarketMid(m: MarketRentSnapshot) {
    setInputs((i) => ({ ...i, rentMode: 'manuel', monthlyRent: m.hc?.mid ?? m.mid }));
    notify(`Loyer central de marché repris : ${money(m.hc?.mid ?? m.mid)} ${m.hc ? 'hors charges' : 'charges comprises'} par mois.`);
  }
  /** Cash-flow selon le loyer (bas, central, haut de marché) et le taux (bas, référence, haut). */
  const sensitivity = useMemo(() => {
    if (!outcome.ok || !outcome.result.monthlyRent) return null;
    const run = (patch: Partial<SimulationInputs>) => { const o = simulate({ ...inputs, ...patch }); return o.ok ? o.result : null; };
    const m = bien.market_rent;
    const rents = m && m.high > 0 ? ([['Loyer bas de marché', m.hc?.low ?? m.low], ['Loyer central de marché', m.hc?.mid ?? m.mid], ['Loyer haut de marché', m.hc?.high ?? m.high]] as const)
      .map(([label, rent]) => ({ label, detail: `${money(rent)} / mois`, r: run({ rentMode: 'manuel', monthlyRent: rent }) })) : [];
    const ref = loanData ? proposedRate(loanData.benchmarks, inputs.loanYears, todayParis())?.rate ?? inputs.interestRate : inputs.interestRate;
    const rates = inputs.useLoan ? rateScenarios(ref).map((x) => ({ label: x.label, detail: `${pct(x.rate)}`, r: run({ interestRate: x.rate }) })) : [];
    return [...rents, ...rates];
  }, [outcome, inputs, bien.market_rent, loanData]);

  /** Reprend dans la fiche et la simulation les caractéristiques retenues de l'annonce. */
  function applyListing(l: ListingData, fields: ListingField[], finalUrl: string | null) {
    const has = (k: ListingField) => fields.includes(k) && l[k] !== null;
    setBien((b) => {
      const n = { ...b };
      if (has('title')) n.title = l.title!.slice(0, 200);
      if (has('property_type')) n.property_type = l.property_type!;
      if (has('rooms')) n.rooms = Math.round(l.rooms!);
      if (has('address')) n.address = l.address;
      if (has('zip')) n.zip = l.zip;
      if (has('city')) n.city = l.city;
      if (has('dpe')) n.dpe = l.dpe;
      if (finalUrl && !n.listing_url) n.listing_url = finalUrl;
      // détails sans champ dédié : notés dans les commentaires
      const notes = [has('bedrooms') ? `${l.bedrooms} chambre${l.bedrooms! > 1 ? 's' : ''}` : null, has('floor') ? (l.floor === 0 ? 'rez-de-chaussée' : `${l.floor}e étage`) : null,
        has('furnished') && l.furnished ? 'vendu meublé' : null].filter(Boolean).join(', ');
      if (notes && !(n.comments ?? '').includes('D’après l’annonce')) n.comments = [n.comments, `D’après l’annonce : ${notes}.`].filter(Boolean).join('\n');
      if (has('dpe') && (l.dpe === 'F' || l.dpe === 'G') && !n.vigilance.some((x) => /DPE/.test(x))) n.vigilance = [...n.vigilance, `DPE ${l.dpe} : location interdite ou loyer gelé, travaux à prévoir`];
      return n;
    });
    setInputs((i) => {
      const n = { ...i };
      // prix proposé vide : il part du prix affiché, honoraires inclus (montant des honoraires connu ou à saisir)
      if (has('price')) { n.askingPrice = l.price!; if (!i.price) { n.price = l.price!; n.priceMode = 'honoraires_inclus'; n.agencyFees = 0; } }
      if (has('agency_fees') && (n.priceMode === 'honoraires_inclus')) n.agencyFees = l.agency_fees!;
      if (has('surface')) n.surface = l.surface!;
      if (has('property_tax_annual')) n.propertyTaxAnnual = l.property_tax_annual!;
      if (has('copro_charges_annual')) {
        const c = l.copro_charges_annual!;
        if (!i.coproRecoverableAnnual || i.coproRecoverableAnnual === autoRecoverableAnnual(i.coproChargesAnnual)) n.coproRecoverableAnnual = autoRecoverableAnnual(c);
        if (!i.chargesProvisionMonthly || i.chargesProvisionMonthly === autoProvisionMonthly(i.coproChargesAnnual)) n.chargesProvisionMonthly = autoProvisionMonthly(c);
        n.coproChargesAnnual = c;
      }
      return n;
    });
    notify(`${fields.length} caractéristique${fields.length > 1 ? 's' : ''} reprise${fields.length > 1 ? 's' : ''} de l’annonce : vérifiez-les avant d’enregistrer.`);
  }
  // la fourchette de marché calculée automatiquement n'est pas une modification de l'utilisateur (enregistrée avec le reste)
  const sansMarche = (b: Bien) => JSON.stringify({ ...b, market_rent: null });
  const dirty = JSON.stringify(inputs) !== JSON.stringify(initial) || linked !== initialProperty || sansMarche(bien) !== sansMarche(bienBase);

  const linkedProp = linked ? data.properties.find((p) => p.id === linked) : undefined;
  // enregistrement automatique : bien et simulation enregistrés après une pause de saisie (un nouveau bien est créé dès qu'il a un titre)
  const auto = useAutosave({ dirty, ready: blockerLite(), snapshot: [inputs, bien, newAgency, newAgent, linked], save: () => save(true) });
  function blockerLite() { return blocker() === null; }
  /** Ce qui empêche d'enregistrer (null : prêt). */
  function blocker(): string | null {
    if (!outcome.ok) return 'Corrigez les valeurs signalées avant d’enregistrer.';
    const editable = !linkedProp || isProspect(linkedProp);
    if (editable && !title) return simple ? 'Indiquez la ville ou l’adresse du bien.' : 'Donnez un titre au bien.';
    if (editable && bien.listing_url && !/^https?:\/\//i.test(bien.listing_url)) return 'Le lien de l’annonce doit commencer par http:// ou https://';
    if (bien.agency_id === NEW && !newAgency.trim()) return 'Indiquez le nom de la nouvelle agence.';
    if (bien.agent_id === NEW && !newAgent.trim()) return 'Indiquez le nom du nouvel agent.';
    return null;
  }
  /** Erreurs par champ (le titre manquant n'est signalé qu'après une tentative d'enregistrement). */
  function fieldErrors(all = showErrors) {
    const editable = !linkedProp || isProspect(linkedProp);
    return {
      title: all && editable && !title ? 'Donnez un titre au bien, ou indiquez sa ville.' : undefined,
      listing_url: editable && bien.listing_url && !/^https?:\/\//i.test(bien.listing_url) ? 'Le lien de l’annonce doit commencer par http:// ou https://' : undefined,
      agency: all && bien.agency_id === NEW && !newAgency.trim() ? 'Indiquez le nom de la nouvelle agence.' : undefined,
      agent: all && bien.agent_id === NEW && !newAgent.trim() ? 'Indiquez le nom du nouvel agent.' : undefined,
    };
  }
  const fe = fieldErrors();
  const serial = useSerial();
  const lastScenario = useRef<Scenario | null>(null);
  const lastProp = useRef<Property | null>(null);
  const saveNowRef = useRef(saveNow); saveNowRef.current = saveNow;
  function save(silent = false): Promise<boolean> { return serial(() => saveNowRef.current(silent)); }
  async function saveNow(silent: boolean): Promise<boolean> {
    const why = blocker();
    if (why || !outcome.ok) {
      if (!silent && why) {
        // erreur rattachée à un champ : message sous le champ et défilement jusqu'à lui ; sinon notification
        if (Object.values(fieldErrors(true)).some(Boolean)) { setShowErrors(true); focusFirstError(); } else notify(why, 'error');
      }
      return false;
    }
    setBusy(true);
    try {
      const fields = prospectFieldsFromSimulation(inputs, outcome.result);
      // contacts créés depuis la fiche
      let agencyId = bien.agency_id, agentId = bien.agent_id;
      if (agencyId === NEW) { const c = await create('pro_contacts', { kind: 'agence', name: newAgency.trim() } as never); if (!c) return false; agencyId = (c as { id: string }).id; setNewAgency(''); }
      if (agentId === NEW) { const c = await create('pro_contacts', { kind: 'agent', name: newAgent.trim(), organization_id: agencyId } as never); if (!c) return false; agentId = (c as { id: string }).id; setNewAgent(''); }
      const bienOut: Partial<Property> = { ...bien, agency_id: agencyId, agent_id: agentId, title: title.slice(0, 200) };
      // estimation : envoyée seulement si renseignée (base pas encore migrée)
      for (const k of ['estimate_low', 'estimate_high', 'estimate_median', 'estimate_on', 'estimate_source', 'estimate_details', 'furnished', 'construction_year', 'rent_zone', 'market_rent', 'rent_complement', 'rent_complement_reason'] as const) if (bienOut[k] == null && !(k.startsWith('rent_complement') && linkedProp?.[k] != null)) delete bienOut[k];
      let prop: Property | null | undefined = linkedProp;
      // bien créé ou modifié par l'enregistrement précédent : sa dernière version
      const lp = lastProp.current;
      if (lp && (!prop || (lp.id === prop.id && lp.version >= prop.version))) prop = lp;
      let created = false;
      if (!prop) {
        // Le simulateur alimente la prospection : nouveau bien « Repéré » avec les valeurs simulées
        prop = await create('properties', { ...bienOut, ...fields } as never);
        if (!prop) return false;
        created = true;
        lastProp.current = prop;
        setLinked(prop.id);
      }
      // une seule simulation par bien : elle est mise à jour, ou créée au premier enregistrement
      const payload = { inputs, results: summarize(outcome.result), engine_version: ENGINE_VERSION, property_id: prop.id };
      // dernière version connue de la simulation du bien (celle que l'enregistrement précédent vient d'écrire, au besoin)
      const last = lastScenario.current?.property_id === prop.id ? lastScenario.current : null;
      const sc = last && (!scenario || last.version >= scenario.version) ? last : scenario;
      const saved: Scenario | null = sc && !created
        ? await update('scenarios', sc, payload, 'La simulation')
        : await create('scenarios', { ...payload, name: 'Simulation' });
      if (!saved) return false;
      lastScenario.current = saved;
      const patch: Partial<Property> = {};
      if (prop.primary_scenario_id !== saved.id) patch.primary_scenario_id = saved.id;
      // la simulation met à jour la fiche du bien en prospection (titre, adresse, statut… et prix, surface, travaux, loyer)
      if (isProspect(prop) && !created) {
        for (const [k, v] of Object.entries({ ...bienOut, ...fields }) as [keyof Property, never][]) if (prop[k] !== v) (patch as Record<string, unknown>)[k] = v;
      }
      if (Object.keys(patch).length) { const up = await update('properties', prop, patch, `Le bien « ${prop.title} »`); if (up) lastProp.current = up; }
      const saved2 = { ...bien, agency_id: agencyId, agent_id: agentId };
      setBien(saved2); setBienBase(saved2);
      if (!silent || created) notify(created ? `Bien « ${prop.title} » ajouté à vos projets d’achat avec sa simulation.` : 'Bien et simulation enregistrés.');
      // création par l'enregistrement automatique : on reste sur la même saisie (adresse mise à jour sans recharger l'écran)
      if (created) { if (silent) history.replaceState(null, '', `#/bien/${prop.id}/modifier`); else navigate(`/bien/${prop.id}/modifier`); }
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function exportAmortization() {
    if (!outcome.ok) return;
    const r = outcome.result;
    const blob = await toXlsx([
      { name: 'Par année', rows: r.years, columns: [
        { label: 'Année', value: (y) => y.year, kind: 'number' }, { label: 'Échéances crédit', value: (y) => y.payments, kind: 'money' },
        { label: 'Intérêts', value: (y) => y.interest, kind: 'money' }, { label: 'Capital remboursé', value: (y) => y.principal, kind: 'money' },
        { label: 'Assurance', value: (y) => y.insurance, kind: 'money' }, { label: 'Capital restant dû', value: (y) => y.balance, kind: 'money' },
      ] },
      { name: 'Par mois', rows: r.amortization, columns: [
        { label: 'Mois', value: (m) => m.month, kind: 'number' }, { label: 'Phase', value: (m) => m.phase },
        { label: 'Échéance crédit', value: (m) => m.payment, kind: 'money' }, { label: 'Intérêts', value: (m) => m.interest, kind: 'money' },
        { label: 'Intérêts capitalisés', value: (m) => m.capitalized, kind: 'money' }, { label: 'Capital', value: (m) => m.principal, kind: 'money' },
        { label: 'Assurance', value: (m) => m.insurance, kind: 'money' }, { label: 'Capital restant dû', value: (m) => m.balance, kind: 'money' },
      ] },
    ]);
    downloadBlob(blob, `immo-zen-amortissement-${stamp()}.xlsx`);
  }

  if (propertyId && !property) return <PageHeader title="Bien introuvable" subtitle="Il a peut-être été supprimé." />;
  const r = outcome.ok ? outcome.result : null;
  const linkedProperty = linked ? data.properties.find((p) => p.id === linked) : undefined;

  const marketHc = bien.market_rent ? { low: bien.market_rent.hc?.low ?? bien.market_rent.low, mid: bien.market_rent.hc?.mid ?? bien.market_rent.mid, high: bien.market_rent.hc?.high ?? bien.market_rent.high } : null;
  const listingImport = (
                    <ListingImport url={bien.listing_url}
                      current={{ title: bien.title, property_type: bien.property_type, price: inputs.askingPrice, surface: inputs.surface, rooms: bien.rooms, address: bien.address,
                        zip: bien.zip, city: bien.city, dpe: bien.dpe, copro_charges_annual: inputs.coproChargesAnnual, property_tax_annual: inputs.propertyTaxAnnual,
                        agency_fees: inputs.priceMode === 'honoraires_inclus' ? inputs.agencyFees : null }}
                      onApply={applyListing} auto={autoDone ? null : autoRead} />
  );

  /** Prix, loyer et apport à faire varier. En saisie complète, à ouvrir : les champs détaillés sont déjà à l'écran. */
  const levers = (
    <Section title="Faire varier le prix et le loyer"
      actions={!simple && <Button size="sm" aria-expanded={leversOpen} onClick={() => setLeversOpen(!leversOpen)}>{leversOpen ? 'Fermer les curseurs' : 'Ouvrir les curseurs'}</Button>}>
      {simple || leversOpen ? <SimLevers inputs={inputs} market={marketHc} start={opened} onChange={setInputs} />
        : <p className="muted small">Prix, loyer et apport au curseur, tableau des combinaisons et prix maximum selon votre objectif.</p>}
    </Section>
  );

  return (
    <>
      {linkedProperty && <p className="crumbs"><a href={href(isProspect(linkedProperty) ? '/prospection' : '/biens')}>{isProspect(linkedProperty) ? 'Projets d’achat' : 'Biens détenus'}</a>, <a href={href(`/bien/${linkedProperty.id}`)}>{linkedProperty.title}</a></p>}
      <PageHeader title={!linkedProperty ? 'Ajouter un projet d’achat' : isProspect(linkedProperty) ? `Modifier « ${linkedProperty.title} »` : `Simulation – ${linkedProperty.title}`}
        subtitle={!linkedProperty ? simple ? 'La ville, la surface et le prix demandé suffisent. Réglez ensuite le loyer au curseur.' : 'Fiche du bien et simulation en une seule saisie : à l’enregistrement, le bien est ajouté à vos projets d’achat.'
          : isProspect(linkedProperty) ? 'Fiche du bien et sa simulation : une seule simulation par bien, modifiable à tout moment.' : 'Hypothèses d’achat du bien. Sa fiche se modifie dans Mes biens.'}
        actions={<>
          {linkedProperty && <Button onClick={() => navigate(`/bien/${linkedProperty.id}`)}>Voir la fiche</Button>}
          {linkedProperty && isProspect(linkedProperty) && <Button onClick={() => navigate(`/bien/${linkedProperty.id}?onglet=simulation`)}>Scénarios d’offre</Button>}
          {/* documents à produire (dossiers banque, offre d'achat) : regroupés, utiles une fois le prix saisi */}
          <ActionGroup label="Documents" disabled={!inputs.price && !inputs.askingPrice} hint={!inputs.price && !inputs.askingPrice ? 'Saisissez d’abord le prix du bien' : 'Dossiers banque et offre d’achat en PDF'}>
            <BankDossierButton kind="particulier" property={{ ...bien, title: title || linkedProperty?.title || 'Projet', property_type: bien.property_type, furnished: bien.furnished ?? linkedProperty?.furnished ?? null }}
              inputs={inputs} result={r} notify={notify} propertyId={linkedProperty?.id} />
            <BankDossierButton kind="societe" property={{ ...bien, title: title || linkedProperty?.title || 'Projet', property_type: bien.property_type, furnished: bien.furnished ?? linkedProperty?.furnished ?? null }}
              inputs={inputs} result={r} notify={notify} propertyId={linkedProperty?.id} />
            {linkedProperty?.status !== 'acquis' && (
              <PurchaseOfferButton property={{ ...bien, title: title || linkedProperty?.title || 'Bien', property_type: bien.property_type }} inputs={inputs} result={r} notify={notify}
                recipient={[data.contacts.find((c) => c.id === bien.agent_id)?.name, data.contacts.find((c) => c.id === bien.agency_id)?.name].filter(Boolean).join(', ') || undefined} />
            )}
          </ActionGroup>
          <Button variant="primary" onClick={() => void save()} disabled={busy || !outcome.ok} title="La fiche s’enregistre aussi toute seule après chaque saisie">{busy ? 'Enregistrement…' : 'Enregistrer'}</Button>
        </>} />
      <div className="sim-topbar">
        <p className="autosave-line"><AutosaveStatus state={auto.state} savedAt={auto.savedAt} /></p>
        <EntryModeToggle simple={simple} onChange={setSimple} />
      </div>
      {!propertyId && !linkedProperty && !autoRead && <EntryChoice owned={false} locked={dirty} />}
      {/* sommaire collant : la fiche est longue, chaque rubrique est à un clic */}
      {!simple && <nav className="sim-toc" aria-label="Rubriques de la fiche">
        {([['sim-bien', 'Le bien'], ...((!linkedProperty || isProspect(linkedProperty)) ? [['sim-prix', 'Prix et loyer de marché']] : []), ['sim-acquisition', 'Acquisition'], ['sim-financement', 'Financement'], ['sim-loyers', 'Loyers et charges'],
          ...((!linkedProperty || isProspect(linkedProperty)) ? [['sim-suivi', 'Suivi']] : []), ['sim-resultats', 'Résultats']] as [string, string][]).map(([id, l]) => (
          <button key={id} type="button" className="link" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{l}</button>
        ))}
      </nav>}
      {scenario?.engine_version === 'legacy-idf-invest' && (
        <p className="note">Simulation reprise de l’ancienne version. Les frais de notaire saisis à l’époque sont conservés en montant. Les résultats sont recalculés avec les formules actuelles : le cash-flow peut différer de l’ancienne version, qui mélangeait deux méthodes (« mode simplifié »).</p>
      )}

      <div className={`sim-layout${simple ? ' sim-simple' : ''}`}>
        <div>
          {opened && levers}
          <div id="sim-bien" className="anchor" />
          {simple && (!linkedProperty || isProspect(linkedProperty)) ? (
            <Section title="L’essentiel" {...(opened ? fold([inputs.surface ? `${String(inputs.surface).replace('.', ',')} m²` : null, bien.city, inputs.askingPrice ? `${money(inputs.askingPrice)} demandés` : null].filter(Boolean).join(', ') || 'Adresse, surface, prix demandé') : {})}>
              <div className="grid">
                <TextInput label="Lien de l’annonce" type="url" wide error={fe.listing_url} value={bien.listing_url} onChange={(v) => setB('listing_url', v || null)} placeholder="https://" hint="Facultatif : prix, surface et ville sont lus dans l’annonce." />
                <div className="field field-full">{listingImport}</div>
                <AddressFields value={bien} onChange={(a) => setBien((b) => ({ ...b, ...a }))} />
                {num('surface', 'Surface', 'm²')}
                <NumberInput label="Prix demandé" suffix="€" value={inputs.askingPrice} onChange={setAsking} error={err('askingPrice')} />
              </div>
              <details className="more-fields" open={!!fe.title || undefined}>
                <summary>Préciser le bien <span className="muted small">{[TYPE_LABELS[bien.property_type], bien.rooms ? `${bien.rooms} pièces` : null, bien.dpe ? `DPE ${bien.dpe}` : null, STATUS_LABELS[bien.status]].filter(Boolean).join(', ')}</span></summary>
                <div className="grid">
                  <TextInput label="Titre du bien" wide error={fe.title} value={bien.title} onChange={(v) => setB('title', v)} maxLength={200} placeholder={title || 'Ex. T2 lumineux proche gare'} hint="Vide : type, surface et ville." />
                  <Select label="Statut" value={bien.status} onChange={(v) => setB('status', (v ?? 'repere') as PropertyStatus)}
                    options={STATUS_ORDER.filter((x) => x !== 'acquis' && x !== 'archive').map((x) => [x, STATUS_LABELS[x]] as const)} />
                  <Select label="Type" value={bien.property_type} onChange={(v) => setB('property_type', (v ?? 'appartement') as PropertyType)} options={Object.entries(TYPE_LABELS) as [PropertyType, string][]} />
                  <NumberInput label="Pièces" value={bien.rooms} onChange={(v) => setB('rooms', v === null ? null : Math.round(v))} />
                  <Select label="DPE" value={bien.dpe} onChange={(v) => setB('dpe', v)} allowEmpty="Non renseigné" options={DPE_VALUES.map((d) => [d, d] as const)} />
                </div>
              </details>
            </Section>
          ) : (
          <Section title="Le bien">
            <div className="grid">
              {(!linkedProperty || isProspect(linkedProperty)) ? (
                <>
                  <TextInput label="Titre du bien" required wide error={fe.title} value={bien.title} onChange={(v) => setB('title', v)} maxLength={200} placeholder="Ex. T2 lumineux proche gare" />
                  <Select label="Statut" value={bien.status} onChange={(v) => setB('status', (v ?? 'repere') as PropertyStatus)}
                    options={STATUS_ORDER.filter((x) => x !== 'acquis' && x !== 'archive').map((x) => [x, STATUS_LABELS[x]] as const)} />
                  <AddressFields value={bien} onChange={(a) => setBien((b) => ({ ...b, ...a }))} />
                  <Select label="Type" value={bien.property_type} onChange={(v) => setB('property_type', (v ?? 'appartement') as PropertyType)} options={Object.entries(TYPE_LABELS) as [PropertyType, string][]} />
                  {num('askingPrice', 'Prix affiché, frais d’agence inclus', '€')}
                  {num('surface', 'Surface du logement', 'm²', 'Surface habitable (loi Carrez en copropriété)')}
                  <NumberInput label="Pièces" value={bien.rooms} onChange={(v) => setB('rooms', v === null ? null : Math.round(v))} />
                  <Select label="DPE" value={bien.dpe} onChange={(v) => setB('dpe', v)} allowEmpty="Non renseigné" options={DPE_VALUES.map((d) => [d, d] as const)} />
                  <TextInput label="Lien de l’annonce" type="url" wide error={fe.listing_url} value={bien.listing_url} onChange={(v) => setB('listing_url', v || null)} placeholder="https://" />
                  <div className="field field-full">
                    {listingImport}
                  </div>
                </>
              ) : <p className="muted small field-full">Bien détenu : sa fiche se modifie dans Mes biens. La simulation ne la change pas.</p>}
            </div>
            {(!linkedProperty || isProspect(linkedProperty)) && <Help>Une seule fiche : tout ce qui est saisi ici (bien, estimation, simulation, suivi des actions) est enregistré ensemble et repris tel quel dans vos projets d’achat.</Help>}
          </Section>
          )}

          {!opened && levers}

          {(!linkedProperty || isProspect(linkedProperty)) && (
            <>
              <div id="sim-prix" className="anchor" />
              <Section key={`Estimation du prix-${simple}`} title="Estimation du prix" {...fold(bien.estimate_low != null && bien.estimate_high != null ? `${money(bien.estimate_low)} à ${money(bien.estimate_high)}` : 'Ventes réelles du quartier (DVF)')}>
                <EstimatePanel value={bien} input={{ ...bien, surface: inputs.surface }} onChange={(p) => setBien((b) => ({ ...b, ...p }))}
                  compareTo={live?.offerFai || null} compareLabel="Prix proposé (frais d’agence inclus)" />
              </Section>
              <Section key={`Loyer de marché-${simple}`} title="Loyer de marché" {...fold(marketHc ? `${money(marketHc.low)} à ${money(marketHc.high)} hors charges` : 'Loyers d’annonce et encadrement')}>
                <MarketRentPanel value={bien.market_rent}
                  input={{ ...bien, surface: inputs.surface, chargesMonthly }}
                  onChange={(m) => setB('market_rent', m)}
                  fields={{ onFurnished: (v) => setB('furnished', v), onYear: (v) => setB('construction_year', v), onZone: (v) => setB('rent_zone', v) }}
                  rentHc={live?.monthlyRent || null} rentLabel="Loyer de la simulation" complement={bien.rent_complement}
                  actions={(m) => <>
                    <Button size="sm" onClick={() => applyMarketRange(m)}>Reprendre bas et haut dans la simulation</Button>
                    <Button size="sm" onClick={() => applyMarketMid(m)}>Utiliser le loyer central</Button>
                  </>} />
                {bien.market_rent?.cap_hc != null || bien.rent_complement ? (
                  <RentComplementFields amount={bien.rent_complement} reason={bien.rent_complement_reason}
                    onChange={(a, r) => setBien((b) => ({ ...b, rent_complement: a, rent_complement_reason: r }))}
                    rentHc={live?.monthlyRent || null} capHc={bien.market_rent?.cap_hc ?? null} dpe={bien.dpe} rentLabel="loyer de la simulation"
                    onUseRent={(v) => { setInputs((i) => ({ ...i, rentMode: 'manuel', monthlyRent: v })); notify(`Loyer de la simulation : ${money(v)} hors charges (plafond + complément de loyer).`); }} />
                ) : null}
              </Section>
            </>
          )}

          <div id="sim-acquisition" className="anchor" />
          <Section key={`Acquisition-${simple}`} title="Acquisition" {...fold(!inputs.price ? 'Prix proposé, travaux, frais' : `Prix proposé ${money(inputs.price)}, travaux ${money(inputs.works)}, coût total ${money(live?.totalCost ?? 0)}`)}>
            <div className="grid">
              {linkedProperty && !isProspect(linkedProperty) && num('askingPrice', 'Prix affiché, frais d’agence inclus', '€')}
              {linkedProperty && !isProspect(linkedProperty) && num('surface', 'Surface du logement', 'm²')}
              {adv('priceMode', 'hors_honoraires') && <Select label="Le prix proposé est" value={inputs.priceMode} onChange={(v) => set('priceMode', v ?? 'hors_honoraires')}
                options={[['hors_honoraires', 'Hors honoraires'], ['honoraires_inclus', 'Honoraires inclus']] as const} />}
              {num('price', 'Prix proposé', '€')}
              {num('agencyFees', inputs.priceMode === 'honoraires_inclus' ? 'Dont honoraires d’agence' : 'Frais d’agence', '€')}
              <div className="field">
                <span className="label" id="nego">Négociation</span>
                <output className="computed" aria-labelledby="nego">
                  {live?.negotiationAmount != null ? <>{money(live.negotiationAmount)}<small> soit {pct(live.negotiationPct)}</small></> : <small>Renseignez les deux prix</small>}
                </output>
                <small className="muted">Prix affiché − prix proposé{inputs.priceMode === 'hors_honoraires' ? ' + frais d’agence' : ''} ({money(live?.offerFai)} frais d’agence inclus).</small>
              </div>
              {adv('notaryMode', 'percent') && <Select label="Frais de notaire" value={inputs.notaryMode} onChange={(v) => set('notaryMode', v ?? 'percent')}
                options={[['percent', 'En % du prix'], ['amount', 'Montant connu']] as const} />}
              {inputs.notaryMode === 'percent' ? num('notaryRate', 'Taux frais de notaire', '%') : num('notaryAmount', 'Montant frais de notaire', '€')}
              {num('works', 'Travaux', '€')}
              {adv('furniture') && num('furniture', 'Mobilier', '€')}
              {adv('guaranteeFees') && num('guaranteeFees', 'Frais de garantie', '€', 'Caution ou hypothèque')}
              {adv('dossierFees') && num('dossierFees', 'Frais de dossier', '€')}
            </div>
          </Section>

          <div id="sim-financement" className="anchor" />
          <Section key={`Financement-${simple}`} title="Financement" {...fold(inputs.useLoan ? `Apport ${money(inputs.downPayment)}, ${inputs.loanYears} ans à ${pct(inputs.interestRate)}` : 'Sans crédit')}>
            <Checkbox label="Financer par un crédit" checked={inputs.useLoan} onChange={(v) => set('useLoan', v)} />
            {inputs.useLoan && (
              <div className="grid">
                {!simple && num('downPayment', 'Apport', '€')}
                {num('interestRate', 'Taux du crédit', '% / an', 'Taux nominal, hors assurance')}
                {num('loanYears', 'Durée', 'ans')}
                {num('insuranceRate', 'Assurance emprunteur', '% / an', 'Sur le capital initial')}
                {adv('deferralType', 'aucun') && <Select label="Différé" value={inputs.deferralType} onChange={(v) => set('deferralType', v ?? 'aucun')}
                  options={[['aucun', 'Aucun'], ['partiel', 'Partiel : intérêts seuls'], ['total', 'Total : intérêts capitalisés']] as const}
                  hint={inputs.deferralType === 'partiel' ? 'Pendant le différé, seuls les intérêts et l’assurance sont payés.' : inputs.deferralType === 'total' ? 'Pendant le différé, rien n’est payé hors assurance ; les intérêts s’ajoutent au capital.' : undefined} />}
                {inputs.deferralType !== 'aucun' && num('deferralMonths', 'Durée du différé', 'mois', 'Comprise dans la durée totale')}
                {adv('borrower', 'particulier') && <Select label="Emprunteur" value={inputs.borrower} onChange={(v) => set('borrower', v ?? 'particulier')}
                  options={[['particulier', 'Particulier'], ['personne_morale', 'Société (SCI…)']] as const} hint="Détermine le taux d’usure applicable" />}
                {inputs.loanYears > 0 && (
                  <LoanRateHint years={inputs.loanYears} rate={inputs.interestRate} onUseRate={(x) => set('interestRate', x)}
                    amount={live?.loanAmount ?? 0} insuranceRate={inputs.insuranceRate} fees={inputs.guaranteeFees + inputs.dossierFees} borrower={inputs.borrower} />
                )}
              </div>
            )}
          </Section>

          <div id="sim-loyers" className="anchor" />
          <Section key={`Loyers et charges-${simple}`} title="Loyers et charges" {...fold(`Taxe foncière ${money(inputs.propertyTaxAnnual)}, copropriété ${money(inputs.coproChargesAnnual)}, assurance ${money(inputs.pnoAnnual)} par an`)}>
            {rentPerM2 && <div className="rent-mode" role="radiogroup" aria-label="Loyer hors charges calculé avec">
              <span className="label">Loyer calculé avec le prix au m²</span>
              {([['bas', 'Bas'], ['haut', 'Haut'], ['manuel', 'Saisie libre']] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={inputs.rentMode === k} className={`seg${inputs.rentMode === k ? ' on' : ''}`} onClick={() => set('rentMode', k)}>{l}</button>
              ))}
            </div>}
            <div className="grid">
              {rentPerM2 && num('rentM2Low', 'Loyer au m² bas', '€ / m²', 'Hors charges, par mois')}
              {rentPerM2 && num('rentM2High', 'Loyer au m² haut', '€ / m²', 'Hors charges, par mois')}
              {inputs.rentMode === 'manuel' ? !simple && num('monthlyRent', 'Loyer hors charges', '€ / mois') : rentPerM2 && (
                <div className="field">
                  <span className="label" id="rent-hc">Loyer hors charges</span>
                  <output className="computed" aria-labelledby="rent-hc">{money2(live?.monthlyRent ?? 0)}<small> / mois</small></output>
                  <small className="muted">{inputs.surface ? `${String(inputs.surface).replace('.', ',')} m² × ${String(inputs.rentMode === 'bas' ? inputs.rentM2Low : inputs.rentM2High).replace('.', ',')} € (prix ${inputs.rentMode})` : 'Renseignez la surface du logement.'}</small>
                </div>
              )}
              {num('chargesProvisionMonthly', 'Provision sur charges', '€ / mois', 'Versée par le locataire ; proposée à 80 % des charges de copropriété')}
              <div className="field">
                <span className="label" id="rent-cc">Loyer charges comprises</span>
                <output className="computed" aria-labelledby="rent-cc">{money2(live?.monthlyRentWithCharges ?? 0)}<small> / mois</small></output>
                <small className="muted">Loyer hors charges + provision.</small>
              </div>
              <NumberInput label="Charges de copropriété" suffix="€ / an" value={inputs.coproChargesAnnual} onChange={setCopro} error={err('coproChargesAnnual')} />
              {num('coproRecoverableAnnual', 'dont récupérables', '€ / an', 'Proposé à 80 % des charges de copropriété, modifiable')}
              {num('propertyTaxAnnual', 'Taxe foncière', '€ / an')}
              {adv('propertyTaxRecoverableAnnual') && num('propertyTaxRecoverableAnnual', 'dont part récupérable', '€ / an', 'Taxe d’enlèvement des ordures ménagères')}
              {num('pnoAnnual', 'Assurance du propriétaire', '€ / an')}
              {adv('managementAnnual') && num('managementAnnual', 'Gestion locative', '€ / an')}
              {adv('gliAnnual') && num('gliAnnual', 'Assurance loyers impayés', '€ / an')}
              {adv('maintenanceAnnual') && num('maintenanceAnnual', 'Entretien', '€ / an')}
              {adv('vacancyAnnual') && num('vacancyAnnual', 'Vacance locative', '€ / an', 'Loyers perdus estimés')}
              {adv('otherChargesAnnual') && num('otherChargesAnnual', 'Autres charges', '€ / an')}
            </div>
            {simple && <p className="muted small">Gestion locative, assurance loyers impayés, entretien, vacance, frais de garantie, différé… sont à zéro et masqués.{' '}
              <button type="button" className="link" onClick={() => setSimple(false)}>Afficher toutes les hypothèses</button></p>}
          </Section>
        </div>

        <aside className="sim-results" id="sim-resultats" aria-live="polite">
          {simple && <h2>Est-ce une bonne affaire ?</h2>}
          {!outcome.ok ? (
            <div className="results-error" role="alert">
              <h2>Valeurs à corriger</h2>
              <ul>{outcome.errors.map((e) => <li key={e.field + e.message}>{e.message}</li>)}</ul>
            </div>
          ) : r && (
            <>
              {simulatedCashflow(r) === null ? (
                <div className="cashflow pending" role="status">
                  <span>Cash-flow avant fiscalité</span>
                  <strong>—</strong>
                  <span className="muted small">{simple ? 'Indiquez le prix, puis réglez le loyer possible pour voir ce qui reste chaque mois.' : inputs.rentMode === 'manuel' ? 'Saisissez le loyer hors charges pour lancer la simulation du cash-flow.' : !inputs.surface ? 'Renseignez la surface et le loyer au m² pour lancer la simulation du cash-flow.' : `Renseignez le loyer au m² ${inputs.rentMode} pour lancer la simulation du cash-flow.`}</span>
                </div>
              ) : (
                <SimResult r={r} balance={zeroPrice} />
              )}
              {simulatedCashflow(r) !== null && inputs.useLoan && inputs.deferralType !== 'aucun' && <p className="muted small">Après le différé : {money(r.cashflowMonthlySteady)} / mois.</p>}
              <ResultsFold fold={simple}>
              {!inputs.price && !inputs.askingPrice ? <p className="muted small results-empty">Renseignez le prix pour afficher le coût de l’opération, le financement et la rentabilité.</p> : <dl className="results">
                {r.negotiationAmount !== null && <div><dt>Négociation</dt><dd>{money(r.negotiationAmount)} ({pct(r.negotiationPct)})</dd></div>}
                {r.pricePerM2 !== null && <div><dt>Prix au m² (frais d’agence inclus)</dt><dd>{money(r.pricePerM2)}</dd></div>}
                <div><dt>Coût total de l’opération</dt><dd>{money(r.totalCost)}</dd></div>
                <div className="sub"><dt>Prix hors honoraires</dt><dd>{money(r.netPrice)}</dd></div>
                <div className="sub"><dt>Frais de notaire</dt><dd>{money(r.notaryFees)}</dd></div>
                <div className="sub"><dt>Frais d’agence</dt><dd>{money(r.agencyFees)}</dd></div>
                <div><dt>Apport utilisé</dt><dd>{money(r.equity)}</dd></div>
                <div><dt>Emprunt</dt><dd>{money(r.loanAmount)}</dd></div>
                <div><dt>Mensualité de crédit</dt><dd>{money2(r.monthlyPayment)}</dd></div>
                <div><dt>Assurance mensuelle</dt><dd>{money2(r.monthlyInsurance)}</dd></div>
                <div><dt>Mensualité totale</dt><dd>{money2(r.monthlyPaymentWithInsurance)}</dd></div>
                <div><dt>Coût du financement</dt><dd>{money(r.financingCost)}</dd></div>
                <div className="sub"><dt>Intérêts</dt><dd>{money(r.totalInterest)}</dd></div>
                <div className="sub"><dt>Assurance</dt><dd>{money(r.totalInsurance)}</dd></div>
                <div className="sub"><dt>Garantie et dossier</dt><dd>{money(r.financingFees)}</dd></div>
                <div><dt>Loyer hors charges</dt><dd>{money2(r.monthlyRent)} / mois</dd></div>
                <div><dt>Loyer charges comprises</dt><dd>{money2(r.monthlyRentWithCharges)} / mois</dd></div>
                <div><dt>Loyers annuels</dt><dd>{money(r.annualRent)}</dd></div>
                <div><dt>Charges non récupérables</dt><dd>{money(r.annualOwnerCharges)}</dd></div>
                <div><dt>Vacance</dt><dd>{money(r.annualVacancy)}</dd></div>
                {r.monthlyRent > 0 && <>
                  <div><dt>Revenu net avant crédit</dt><dd>{money(r.annualNetOperatingIncome)}</dd></div>
                  <div><dt>Rendement brut</dt><dd>{pct(r.grossYield)}</dd></div>
                  <div><dt>Rendement après charges</dt><dd>{pct(r.netYield)}</dd></div>
                </>}
                <div><dt>Capital remboursé année 1</dt><dd>{money(r.year1PrincipalRepaid)}</dd></div>
              </dl>}
              <Help>Le capital remboursé n’est pas une charge : il diminue la trésorerie mais constitue votre patrimoine. Aucune fiscalité n’est calculée.</Help>
              {linkedProperty && <p className="small"><a href={href(`/structures?bien=${linkedProperty.id}`)}>LMNP, SCI à l’IS ou Jeanbrun ? Comparer la fiscalité de ce bien jusqu’à la revente →</a></p>}
              {r.warnings.length > 0 && <ul className="warnings">{r.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
              {sensitivity && sensitivity.length > 0 && (
                <div className="sensitivity">
                  <h3>Scénarios</h3>
                  <table className="dt-table">
                    <thead><tr><th>Hypothèse</th><th className="num">Cash-flow / mois</th><th className="num">Rendement brut</th></tr></thead>
                    <tbody>{sensitivity.map((x) => (
                      <tr key={x.label}><td><span>{x.label}</span><small className="muted"> {x.detail}</small></td><td className="num">{money(x.r?.cashflowMonthlyYear1)}</td><td className="num">{pct(x.r?.grossYield)}</td></tr>
                    ))}</tbody>
                  </table>
                  <p className="muted small">Autres hypothèses inchangées. Taux bas et haut : référence ± 0,3 point.</p>
                </div>
              )}
              </ResultsFold>
            </>
          )}
        </aside>
      </div>

      {r && r.amortization.length > 0 && (inputs.price > 0 || inputs.askingPrice > 0) && (
        <Section title="Tableau d’amortissement" actions={<>
          <Button size="sm" onClick={() => setDetail(detail === 'annuel' ? null : 'annuel')}>{detail === 'annuel' ? 'Masquer' : 'Par année'}</Button>
          <Button size="sm" onClick={() => setDetail(detail === 'mensuel' ? null : 'mensuel')}>{detail === 'mensuel' ? 'Masquer' : 'Par mois'}</Button>
          <Button size="sm" onClick={() => void exportAmortization()}>Excel (.xlsx)</Button>
        </>}>
          {detail === 'annuel' && (
            <div className="dt-scroll"><table className="dt-table compact">
              <thead><tr><th>Année</th><th className="num">Échéances</th><th className="num">Intérêts</th><th className="num">Capital</th><th className="num">Assurance</th><th className="num">Restant dû</th></tr></thead>
              <tbody>{r.years.map((y) => <tr key={y.year}><td>{y.year}</td><td className="num">{money2(y.payments)}</td><td className="num">{money2(y.interest)}</td><td className="num">{money2(y.principal)}</td><td className="num">{money2(y.insurance)}</td><td className="num">{money2(y.balance)}</td></tr>)}</tbody>
            </table></div>
          )}
          {detail === 'mensuel' && (
            <div className="dt-scroll tall"><table className="dt-table compact">
              <thead><tr><th>Mois</th><th className="num">Échéance</th><th className="num">Intérêts</th><th className="num">Capital</th><th className="num">Assurance</th><th className="num">Restant dû</th></tr></thead>
              <tbody>{r.amortization.map((m) => <tr key={m.month}><td>{m.month}{m.phase !== 'amortissement' ? ' (différé)' : ''}</td><td className="num">{money2(m.payment)}</td><td className="num">{money2(m.interest || m.capitalized)}</td><td className="num">{money2(m.principal)}</td><td className="num">{money2(m.insurance)}</td><td className="num">{money2(m.balance)}</td></tr>)}</tbody>
            </table></div>
          )}
          {!detail && <p className="muted">{r.months} mensualités. Choisissez une vue par année ou par mois.</p>}
        </Section>
      )}

      {(!linkedProperty || isProspect(linkedProperty)) && (<>
      <div id="sim-suivi" className="anchor" />
      <Section key={`Suivi des actions-${simple}`} title="Suivi des actions" {...fold([bien.next_action, bien.follow_up_date ? `relance le ${bien.follow_up_date.split('-').reverse().join('/')}` : null].filter(Boolean).join(', ') || 'Agence, visite, points à vérifier')}>
        <div className="grid">
          <Select label="Agence" value={bien.agency_id} onChange={(v) => setB('agency_id', v)} allowEmpty="Aucune"
            options={[...data.contacts.filter((c) => c.kind === 'agence' && !c.archived_at).map((c) => [c.id, c.name] as const), [NEW, '+ Nouvelle agence…'] as const]} />
          {bien.agency_id === NEW && <TextInput label="Nom de la nouvelle agence" error={fe.agency} value={newAgency} onChange={setNewAgency} maxLength={200} />}
          <Select label="Agent" value={bien.agent_id} onChange={(v) => setB('agent_id', v)} allowEmpty="Aucun"
            options={[...data.contacts.filter((c) => c.kind === 'agent' && !c.archived_at && (!bien.agency_id || bien.agency_id === NEW || !c.organization_id || c.organization_id === bien.agency_id)).map((c) => [c.id, c.name] as const), [NEW, '+ Nouvel agent…'] as const]} />
          {bien.agent_id === NEW && <TextInput label="Nom du nouvel agent" error={fe.agent} value={newAgent} onChange={setNewAgent} maxLength={200} />}
          <TextInput label="Prochaine action" wide value={bien.next_action} onChange={(v) => setB('next_action', v || null)} maxLength={300} placeholder="Ex. Demander les PV d’AG" />
          <TextInput label="Date de relance" type="date" value={bien.follow_up_date} onChange={(v) => setB('follow_up_date', v || null)} />
          <TextInput label="Date et heure de visite" type="datetime-local" value={bien.visit_at ? toLocalInput(bien.visit_at) : ''} onChange={(v) => setB('visit_at', v ? new Date(v).toISOString() : null)} />
          <TextArea label="Commentaires" value={bien.comments} onChange={(v) => setB('comments', v || null)} rows={3} />
          <TextArea label="Points de vigilance (un par ligne)" value={bien.vigilance.join('\n')} onChange={(v) => setB('vigilance', v.split('\n').map((x) => x.trim()).filter(Boolean))} rows={3} />
        </div>
      </Section>
      </>)}

      {/* téléphone : le cash-flow reste visible pendant la saisie ; un appui remonte aux résultats */}
      {r && <button type="button" className="sim-mobile-bar" onClick={() => document.getElementById('sim-resultats')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
        <span>Cash-flow avant impôts</span>
        <strong className={simulatedCashflow(r) == null ? '' : simulatedCashflow(r)! >= 0 ? 'pos' : 'neg'}>{simulatedCashflow(r) == null ? 'loyer à saisir' : `${money(simulatedCashflow(r))} / mois`}</strong>
        <span aria-hidden="true">▴</span>
      </button>}

      <details className="method">
        <summary>Méthode de calcul</summary>
        <ul>
          <li>Négociation = prix affiché − prix proposé, tous deux frais d’agence inclus ; en % du prix affiché.</li>
          <li>Loyer hors charges = surface × loyer au m² (bas ou haut), ou montant saisi en « saisie libre ». Loyer charges comprises = loyer hors charges + provision.</li>
          <li>Charges récupérables et provision proposées à 80 % des charges de copropriété (par an, et par mois), arrondies à l’euro supérieur ; modifiables.</li>
          <li>Coût total = prix hors honoraires + frais d’agence + frais de notaire + travaux + mobilier + garantie + dossier.</li>
          <li>Frais de notaire en % : appliqués au prix hors honoraires d’agence (le prix proposé, ou le prix diminué des honoraires s’ils sont inclus).</li>
          <li>Emprunt = coût total − apport (jamais négatif). Mensualité constante : capital × t / (1 − (1 + t)<sup>−n</sup>), t = taux annuel / 12 ; capital / n si le taux est nul.</li>
          <li>Intérêts du mois = capital restant × t, arrondis au centime ; la dernière mensualité solde exactement le capital.</li>
          <li>Assurance mensuelle = capital initial × taux annuel / 12, constante, due aussi pendant un différé.</li>
          <li>Charges non récupérables = copropriété − part récupérable + taxe foncière − part récupérable + assurance du propriétaire + gestion + assurance loyers impayés + entretien + autres. Les provisions versées par le locataire sont supposées égales aux charges récupérables.</li>
          <li>Rendement brut = loyers annuels / coût total. Rendement après charges = (loyers − vacance − charges non récupérables) / coût total.</li>
          <li>Cash-flow avant fiscalité = loyers − vacance − charges non récupérables − mensualités et assurance (capital compris, car il sort de la trésorerie).</li>
        </ul>
      </details>
    </>
  );
}

/** Saisie essentielle : le détail du calcul se déplie sous le résultat. */
function ResultsFold({ fold, children }: { fold: boolean; children: ReactNode }) {
  return fold ? <details className="more-fields"><summary>Voir tout le calcul</summary>{children}</details> : <>{children}</>;
}

type Bien = Pick<Property, 'title' | 'address' | 'zip' | 'city' | 'property_type' | 'rooms' | 'dpe' | 'listing_url' | 'status'
  | 'agency_id' | 'agent_id' | 'next_action' | 'follow_up_date' | 'visit_at' | 'comments' | 'vigilance' | 'furnished' | 'construction_year' | 'rent_zone' | 'market_rent' | 'rent_complement' | 'rent_complement_reason'> & EstimateFields;
const NEW = '__new__';
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
