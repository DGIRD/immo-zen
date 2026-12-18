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
import { Help, NumberInput, PageHeader, Section, Select } from '../ui/components.tsx';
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

export function StructuresPage({ propertyId }: { propertyId?: string }) {
  const { data, simulatorDefaults } = useStore();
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
  const [inputs, setInputs] = useState<StructureInputs>(() => fromProperty(source));
  const pick = (id: string | null) => { setSource(id); setInputs(fromProperty(id)); };
  const set = (k: NumKey) => (v: number | null) => setInputs((i) => ({ ...i, [k]: v ?? 0 }));

  const results = useMemo(() => (inputs.price > 0 ? compareStructures(inputs) : []), [inputs]);
  const best = results.find((r) => r.eligible);

  return (
    <>
      <PageHeader
        title="Choisir la structure"
        subtitle="Nom propre, LMNP, Jeanbrun, SCI à l’IS ou holding : impôts, effort mensuel et enrichissement net, de l’achat à la revente."
      />
      <Section title="Projet comparé">
        <div className="grid">
          <Select label="Reprendre la simulation d’un bien" value={source} onChange={pick} allowEmpty="Projet libre (valeurs d’exemple)"
            options={candidates.map((c) => [c.p.id, c.p.title] as const)} wide
            hint={source ? <a href={href(`/bien/${source}`)}>Ouvrir la fiche du bien</a> : 'Les valeurs restent modifiables ci-dessous.'} />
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
    </>
  );
}
