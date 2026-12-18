/**
 * Comparer les structures de détention (nom propre, LMNP, Jeanbrun, SCI à l'IS, holding) pour un bien de la
 * prospection ou un projet libre. Moteur : src/domain/structures.ts (le même que l'outil gratuit du site).
 */
import { useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { money } from '../domain/format.ts';
import { metrics } from '../domain/property.ts';
import { normalizeInputs } from '../domain/simulator.ts';
import {
  compareStructures, STRUCTURE_DEFAULTS, STRUCTURE_HYPOTHESES, STRUCTURE_LABELS, structureInputsFromSimulation, structureVerdict,
  type StructureInputs,
} from '../domain/structures.ts';
import { Checkbox, Help, KeyValue, NumberInput, PageHeader, Section, Select, Tabs } from '../ui/components.tsx';
import { TRANSFER_DEFAULTS, transferCost, type TransferInputs } from '../domain/transfer.ts';
import { bestCashOut, cashOutWays, CASH_OUT_DEFAULTS, type CashOutInputs } from '../domain/cashOut.ts';
import { patrimonyLines } from '../domain/patrimony.ts';
import { todayParis } from '../domain/format.ts';
import { href } from '../ui/router.ts';

type NumKey = Exclude<keyof StructureInputs, 'exit'>;
const FIELDS: [NumKey, string, string][][] = [
  [['price', 'Prix du bien (frais d’agence inclus)', '€'], ['acquisitionFees', 'Frais de notaire et de garantie', '€'], ['works', 'Travaux', '€'],
    ['furniture', 'Mobilier (meublé)', '€'], ['landShare', 'Part du terrain', '%'], ['downPayment', 'Apport', '€'],
    ['rate', 'Taux du crédit', '%'], ['loanYears', 'Durée du crédit', 'ans'], ['insuranceRate', 'Assurance emprunteur', '% / an']],
  [['furnishedRent', 'Loyers en meublé, vacance déduite', '€ / an'], ['unfurnishedRent', 'Loyers en location nue, vacance déduite', '€ / an'],
    ['charges', 'Charges non récupérables', '€ / an'], ['rentGrowth', 'Hausse annuelle des loyers et charges', '%'], ['priceGrowth', 'Hausse annuelle du prix', '%']],
  [['horizon', 'Durée de détention', 'ans'], ['tmi', 'Tranche marginale d’imposition', '%'], ['otherLmnpDepreciation', 'Amortissement LMNP déjà déduit par vos autres meublés', '€ / an'],
    ['jeanbrunDiscount', 'Décote du loyer Jeanbrun', '%'], ['lmnpFees', 'Comptabilité LMNP au réel', '€ / an'], ['companyFees', 'Frais annuels de la société', '€ / an'],
    ['companySetup', 'Création de la société', '€']],
];
const GROUP_TITLES = ['Le bien et son financement', 'Les loyers et les charges', 'Votre situation'];

export function StructuresPage({ propertyId, tab: initialTab, siteInputs }: { propertyId?: string; tab?: 'projet' | 'transfert' | 'sortie'; siteInputs?: StructureInputs | null }) {
  const [tab, setTab] = useState<'projet' | 'transfert' | 'sortie'>(initialTab ?? 'projet');
  return (
    <>
      <PageHeader
        title="Choisir la structure"
        subtitle="Nom propre, LMNP, Jeanbrun, SCI à l’IS ou holding : impôts, effort mensuel et enrichissement net, de l’achat à la revente."
      />
      <Tabs tabs={[['projet', 'Nouveau projet'], ['transfert', 'Passer un bien détenu en société'], ['sortie', 'Sortir l’argent de la société']]} value={tab} onChange={setTab} />
      {tab === 'projet' ? <ProjectComparison propertyId={propertyId} siteInputs={siteInputs} /> : tab === 'transfert' ? <TransferSimulation propertyId={propertyId} /> : <CashOutSimulation />}
    </>
  );
}

function ProjectComparison({ propertyId, siteInputs }: { propertyId?: string; siteInputs?: StructureInputs | null }) {
  const { data, simulatorDefaults, platform } = useStore();
  const candidates = useMemo(() => data.properties
    .filter((p) => p.status !== 'archive')
    .map((p) => ({ p, m: metrics(p, data.scenarios, simulatorDefaults) }))
    .filter((x) => x.m.result && x.m.scenario), [data.properties, data.scenarios, simulatorDefaults]);
  const fromProperty = (id: string | null): StructureInputs => {
    const c = candidates.find((x) => x.p.id === id);
    if (!c || !c.m.result || !c.m.scenario) return STRUCTURE_DEFAULTS;
    return structureInputsFromSimulation(normalizeInputs(c.m.scenario.inputs, simulatorDefaults), c.m.result);
  };
  const [source, setSource] = useState<string | null>(propertyId && candidates.some((c) => c.p.id === propertyId) ? propertyId : null);
  const [inputs, setInputs] = useState<StructureInputs>(() => (siteInputs && !source ? siteInputs : fromProperty(source)));
  const pick = (id: string | null) => { setSource(id); setInputs(fromProperty(id)); };
  const set = (k: NumKey) => (v: number | null) => setInputs((i) => ({ ...i, [k]: v ?? 0 }));

  const results = useMemo(() => (inputs.price > 0 ? compareStructures(inputs) : []), [inputs]);
  const best = results.find((r) => r.eligible);

  return (
    <>
      <Section title="Projet comparé">
        <div className="grid">
          <Select label="Reprendre la simulation d’un bien" value={source} onChange={pick} allowEmpty="Projet libre (valeurs d’exemple)"
            options={candidates.map((c) => [c.p.id, c.p.title] as const)} wide
            hint={source ? <a href={href(`/bien/${source}`)}>Ouvrir la fiche du bien</a> : siteInputs ? 'Chiffres repris du comparateur du site.' : 'Les valeurs restent modifiables ci-dessous.'} />
          <Select label="À la fin de la détention" value={inputs.exit} onChange={(v) => setInputs((i) => ({ ...i, exit: v ?? 'revente' }))}
            options={[['revente', 'Je revends le bien'], ['conservation', 'Je garde le bien (transmission)']] as const} />
        </div>
      </Section>
      {FIELDS.map((group, g) => (
        <Section key={g} title={GROUP_TITLES[g]} collapsible defaultOpen={g === 2}>
          <div className="grid">
            {group.map(([k, label, suffix]) => <NumberInput key={k} label={label} value={inputs[k]} onChange={set(k)} suffix={suffix} />)}
          </div>
        </Section>
      ))}
      <Section title="Résultat">
        {!best ? <p className="muted">Saisissez le prix du bien.</p> : (
          <>
            <p className="lead"><strong>{STRUCTURE_LABELS[best.key].label}</strong> : {structureVerdict(results)}</p>
            <div className="dt-scroll">
              <table className="compare structures-table">
                <thead><tr><th scope="col">Structure</th><th scope="col">Impôts pendant la détention</th><th scope="col">Effort mensuel moyen</th><th scope="col">Impôts à la sortie</th><th scope="col">Enrichissement net</th></tr></thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.key} className={r === best ? 'best' : r.eligible ? '' : 'muted'}>
                      <th scope="row">{r.label}</th>
                      <td>{money(Math.round(r.taxDuring))}</td>
                      <td>{money(Math.round(r.monthlyCash))} / mois</td>
                      <td>{money(Math.round(r.taxAtExit))}</td>
                      <td className={r === best ? 'best' : ''}>{r.eligible ? money(Math.round(r.wealth)) : 'non accessible'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {results.some((r) => r.warnings.length > 0) && (
              <ul className="small">{results.flatMap((r) => r.warnings.map((w) => <li key={r.key + w}>{STRUCTURE_LABELS[r.key].short} : {w}</li>))}</ul>
            )}
            <Help label="Hypothèses du calcul">
              <ul>{STRUCTURE_HYPOTHESES.map((h) => <li key={h}>{h}</li>)}</ul>
              Enrichissement net = trésorerie cumulée après impôts + somme nette à la revente − apport. Simulation indicative, à faire valider
              par un expert-comptable ou un avocat fiscaliste avant de choisir une structure.
            </Help>
          </>
        )}
      </Section>
      <Section title="Ensuite">
        <ul className="plain">
          <li><a href={href('/societes')}>Sociétés et indivisions</a> : déclarez la structure qui achète (SCI, holding, indivision) pour suivre associés et déclarations.</li>
          {platform?.access.is_admin && <li><a href={href('/creer-sci')}>Créer une SCI</a> : questionnaire et statuts types.</li>}
          <li><a href="https://immo-zen.fr/#accompagnement" target="_blank" rel="noopener">Bilan de structuration</a> : vos chiffres étudiés avec vous, synthèse à remettre à votre expert-comptable ou à votre notaire.</li>
        </ul>
      </Section>
    </>
  );
}

type TransferNum = Exclude<keyof TransferInputs, 'regime' | 'prepaymentPenalty'>;
const TRANSFER_FIELDS: [TransferNum, string, string][] = [
  ['value', 'Valeur actuelle du bien', '€'], ['purchasePrice', 'Prix d’achat', '€'], ['purchaseFees', 'Frais d’achat', '€'],
  ['yearsHeld', 'Années de détention', 'ans'], ['depreciationDeducted', 'Amortissements LMNP déjà déduits', '€'],
  ['remainingLoan', 'Capital restant dû', '€'], ['loanRate', 'Taux du crédit actuel', '%'], ['annualResult', 'Loyers − charges − intérêts', '€ / an'],
  ['transferDutiesRate', 'Droits de mutation', '%'], ['deedFeesRate', 'Frais d’acte', '%'], ['landShare', 'Part du terrain', '%'],
  ['companyLoanRate', 'Taux du crédit de la société', '%'], ['companyFees', 'Frais annuels de la société', '€ / an'],
  ['tmi', 'Tranche marginale d’imposition', '%'], ['otherLmnpDepreciation', 'Amortissement LMNP de vos autres meublés', '€ / an'],
];

function TransferSimulation({ propertyId }: { propertyId?: string }) {
  const { data } = useStore();
  const today = todayParis();
  const owned = useMemo(() => data.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif'), [data.properties]);
  const lines = useMemo(() => new Map(patrimonyLines(owned, today).map((l) => [l.id, l])), [owned, today]);
  const fromProperty = (id: string | null): TransferInputs => {
    const p = owned.find((x) => x.id === id);
    if (!p) return TRANSFER_DEFAULTS;
    const l = lines.get(p.id);
    const price = p.acquisition_breakdown?.price ?? (p.acquisition_cost ? Math.round(p.acquisition_cost / 1.08) : TRANSFER_DEFAULTS.purchasePrice);
    const years = p.acquired_at ? Math.max(0, (Date.parse(today) - Date.parse(p.acquired_at)) / (365.25 * 864e5)) : TRANSFER_DEFAULTS.yearsHeld;
    const remaining = l?.remaining ?? 0;
    const rate = p.loan_rate ?? TRANSFER_DEFAULTS.loanRate;
    const charges = (p.property_tax_annual ?? 0) + (p.copro_charges_annual ?? 0) + (p.pno_annual ?? 0) + (p.management_annual ?? 0) + (p.gli_annual ?? 0) + (p.other_charges_annual ?? 0);
    return {
      ...TRANSFER_DEFAULTS,
      regime: p.tax_regime === 'reel_foncier' || p.tax_regime === 'micro_foncier' ? 'nu' : 'lmnp',
      value: l?.value ?? price,
      purchasePrice: price,
      purchaseFees: (p.acquisition_breakdown?.notary ?? 0) + (p.acquisition_breakdown?.agency ?? 0) || Math.round(price * 0.08),
      yearsHeld: Math.round(years * 10) / 10,
      depreciationDeducted: 0,
      remainingLoan: remaining,
      loanRate: rate,
      annualResult: Math.round((p.estimated_rent ?? 0) * 12 - charges - remaining * rate / 100),
      landShare: p.acquisition_breakdown?.land_pct ?? TRANSFER_DEFAULTS.landShare,
    };
  };
  const [source, setSource] = useState<string | null>(propertyId && owned.some((p) => p.id === propertyId) ? propertyId : null);
  const [inputs, setInputs] = useState<TransferInputs>(() => fromProperty(source));
  const pick = (id: string | null) => { setSource(id); setInputs(fromProperty(id)); };
  const r = useMemo(() => transferCost(inputs), [inputs]);
  return (
    <>
      <Section title="Le bien à transférer">
        <div className="grid">
          <Select label="Bien détenu" value={source} onChange={pick} allowEmpty="Exemple (valeurs modifiables)" options={owned.map((p) => [p.id, p.title] as const)} wide />
          <Select label="Régime actuel" value={inputs.regime} onChange={(v) => setInputs((i) => ({ ...i, regime: v ?? 'lmnp' }))}
            options={[['lmnp', 'Location meublée (LMNP)'], ['nu', 'Location nue']] as const} />
        </div>
        <div className="grid">
          {TRANSFER_FIELDS.map(([k, label, suffix]) => (
            <NumberInput key={k} label={label} value={inputs[k]} onChange={(v) => setInputs((i) => ({ ...i, [k]: v ?? 0 }))} suffix={suffix} />
          ))}
        </div>
        <Checkbox label="Indemnités de remboursement anticipé prévues au contrat de prêt" checked={inputs.prepaymentPenalty} onChange={(v) => setInputs((i) => ({ ...i, prepaymentPenalty: v }))} />
        <Help>Les amortissements déjà déduits figurent dans le suivi de vos liasses (Impôts › Déclaration fiscale) ; ils augmentent la plus-value imposable en location meublée.</Help>
      </Section>
      <Section title="Résultat">
        <p className="lead">{r.verdict}</p>
        <div className="two-col">
          <div>
            <h3>Coût immédiat</h3>
            <KeyValue items={[
              ['Droits de mutation', money(r.duties)], ['Frais d’acte', money(r.deedFees)],
              ['Plus-value imposable', money(r.capitalGain)], ['Impôt sur la plus-value', money(r.capitalGainTax)],
              ['Indemnités de remboursement anticipé', money(r.prepayment)], ['Total', <strong key="t">{money(r.cost)}</strong>],
            ]} />
          </div>
          <div>
            <h3>Chaque année ensuite</h3>
            <KeyValue items={[
              ['Impôt actuel sur ce bien', money(r.taxToday)], ['Impôt sur les sociétés estimé', money(r.taxCompany)],
              ['Intérêts en plus (nouveau crédit)', money(r.extraInterest)], ['Frais de la société', money(inputs.companyFees)],
              ['Gain annuel', <strong key="g">{money(r.annualGain)}</strong>],
              ['Rentabilisé en', r.paybackYears === null ? 'jamais' : `${Math.max(1, Math.round(r.paybackYears))} ans`],
            ]} />
          </div>
        </div>
        <Help label="Hypothèses du calcul">
          Vente ou apport à la société taxés comme une vente : droits de mutation (6,32 % dans la plupart des départements) et frais d’acte. La plus-value privée
          est imposée le jour du transfert, avec les abattements pour durée de détention et la réintégration des amortissements LMNP (loi de finances pour 2025).
          La société emprunte la valeur du bien et les frais ; le crédit actuel est remboursé. L’impôt de sortie de la société n’est pas compté ici : voyez
          l’onglet Nouveau projet pour une comparaison jusqu’à la revente. Estimation à valider avec un notaire et un expert-comptable.
        </Help>
      </Section>
    </>
  );
}

type CashOutNum = keyof CashOutInputs;
const CASH_OUT_FIELDS: [CashOutNum, string, string, string?][] = [
  ['amount', 'Somme à percevoir', '€', 'Avant vos impôts personnels.'],
  ['profit', 'Bénéfice de l’année avant IS', '€'],
  ['currentAccount', 'Compte courant encore remboursable', '€', 'Sommes que vous avez prêtées à la société.'],
  ['tmi', 'Votre tranche marginale d’imposition', '%'],
  ['socialRate', 'Cotisations sociales sur une rémunération', '%', 'Environ 45 % pour un gérant non salarié.'],
];

function CashOutSimulation() {
  const { data } = useStore();
  const accounts = data.entities.filter((e) => e.kind === 'sci_is' || e.kind === 'holding');
  const [inputs, setInputs] = useState<CashOutInputs>(() => {
    const cc = accounts[0]?.members.reduce((s, m) => s + (Number(m.current_account) || 0), 0) ?? 0;
    return { ...CASH_OUT_DEFAULTS, currentAccount: cc };
  });
  const ways = useMemo(() => cashOutWays(inputs), [inputs]);
  const best = bestCashOut(ways);
  return (
    <>
      <Section title="Votre situation">
        <div className="grid">
          {CASH_OUT_FIELDS.map(([k, label, suffix, hint]) => (
            <NumberInput key={k} label={label} suffix={suffix} hint={hint} value={inputs[k]} onChange={(v) => setInputs((i) => ({ ...i, [k]: v ?? 0 }))} />
          ))}
        </div>
        {accounts.length > 0 && <p className="muted small">Compte courant repris de {accounts[0]!.name} (Sociétés et indivisions).</p>}
      </Section>
      <Section title="Résultat">
        {best && <p className="lead"><strong>{best.label}</strong> : {best.key === 'compte_courant' ? 'rembourser d’abord votre compte courant, sans impôt.' : `${money(Math.round(best.per100))} nets pour 100 € de bénéfice mobilisé.`}</p>}
        <div className="dt-scroll">
          <table className="compare structures-table">
            <thead><tr><th scope="col">Voie</th><th scope="col">Versé</th><th scope="col">Impôts et cotisations</th><th scope="col">Net perçu</th><th scope="col">Net pour 100 € de bénéfice</th></tr></thead>
            <tbody>
              {ways.map((w) => (
                <tr key={w.key} className={w === best ? 'best' : w.possible ? '' : 'muted'}>
                  <th scope="row">{w.label}<br /><small className="muted">{w.note}</small></th>
                  <td>{money(Math.round(w.paid))}</td>
                  <td>{money(Math.round(w.taxes))}</td>
                  <td className={w === best ? 'best' : ''}>{w.possible ? money(Math.round(w.net)) : 'non possible'}</td>
                  <td>{w.possible ? `${Math.round(w.per100)} €` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Help label="Hypothèses du calcul">
          IS à 15 % jusqu’à 42 500 € de bénéfice puis 25 %. Dividendes : PFU de 31,4 % (12,8 % d’impôt et 18,6 % de prélèvements sociaux) ou barème
          après abattement de 40 %, CSG déductible de 6,8 %. Rémunération : déductible du résultat, cotisations au taux indiqué, impôt au barème après
          10 % d’abattement. Sans plafonds de cotisations ni autres revenus du foyer : simulation indicative, à valider avec l’expert-comptable de la société.
        </Help>
      </Section>
    </>
  );
}
