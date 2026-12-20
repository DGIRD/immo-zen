import { useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import type { Property, Scenario } from '../data/types.ts';
import { money, pct, todayParis } from '../domain/format.ts';
import { proposedRate } from '../domain/loanRates.ts';
import {
  applyOfferScenario, bestCashflowIndex, isRetained, MAX_OFFER_SCENARIOS, negotiationPct, nextOfferScenario, offerScenarioResult,
  readOfferScenarios, type OfferScenario,
} from '../domain/offerScenarios.ts';
import { prospectFieldsFromSimulation } from '../domain/property.ts';
import { ENGINE_VERSION, normalizeInputs, simulate, simulatedCashflow, summarize, type SimulationInputs, type SimulationResult } from '../domain/simulator.ts';
import { Button, Help, Modal, NumberInput, Section, Select, TextInput } from '../ui/components.tsx';
import { useLoanData } from '../ui/LoanRateHint.tsx';
import { PurchaseOfferButton } from './PurchaseOffer.tsx';

const YEARS = [10, 15, 20, 25] as const;
const tone = (n: number | null) => (n === null ? '' : n < 0 ? 'neg' : 'pos');

/**
 * « Scénarios d'offre » (onglet Simulation d'un bien en prospection) : jusqu'à 4 variantes de la simulation du bien,
 * comparées côte à côte. « Retenir » applique un scénario à la simulation et à la fiche ; l'offre d'achat (PDF)
 * part du scénario retenu.
 */
export function OfferScenariosPanel({ property: p, main, recipient }: { property: Property; main: Scenario; recipient?: string }) {
  const { update, notify } = useStore();
  const base = useMemo(() => normalizeInputs(main.inputs), [main.inputs]);
  const list = readOfferScenarios(p.offer_scenarios);
  const results = list.map((s) => offerScenarioResult(base, s));
  const best = bestCashflowIndex(results);
  const askingFai = base.askingPrice || p.asking_price || 0;
  const [editing, setEditing] = useState<{ s: OfferScenario; isNew: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveList(next: OfferScenario[], message: string) {
    setBusy(true);
    try {
      const up = await update('properties', p, { offer_scenarios: next }, `Le bien « ${p.title} »`);
      if (up) notify(message);
      return !!up;
    } finally { setBusy(false); }
  }

  async function retain(s: OfferScenario) {
    const inputs = applyOfferScenario(base, s);
    const out = simulate(inputs);
    if (!out.ok) { notify('Ce scénario a des valeurs incohérentes (apport supérieur au coût, par exemple) : modifiez-le.', 'error'); return; }
    setBusy(true);
    try {
      const saved = await update('scenarios', main, { inputs, results: summarize(out.result), engine_version: ENGINE_VERSION }, 'La simulation');
      if (!saved) return;
      const fields = { ...prospectFieldsFromSimulation(inputs, out.result), ...(s.works > 0 || p.works_budget ? { works_budget: s.works } : {}) };
      const up = await update('properties', p, fields, `Le bien « ${p.title} »`);
      if (up) notify(`« ${s.name} » retenu : la simulation et le prix proposé sont mis à jour.`);
    } finally { setBusy(false); }
  }

  const add = () => setEditing({ s: nextOfferScenario(base, list, crypto.randomUUID()), isNew: true });

  return (
    <Section title={<>Scénarios d’offre <span className="muted small">{list.length} sur {MAX_OFFER_SCENARIOS}</span></>}
      actions={<Button size="sm" disabled={busy || list.length >= MAX_OFFER_SCENARIOS} onClick={add}>Ajouter un scénario</Button>}>
      <Help>Chaque scénario ne change que le prix proposé, les travaux, l’apport et la durée du crédit. Le loyer, les charges et les frais viennent de la simulation.</Help>
      {!list.length ? (
        <p className="muted">Aucun scénario. Ajoutez-en un pour comparer plusieurs prix d’offre ou financements (4 au plus).</p>
      ) : (
        <div className="dt-scroll">
          <table className="compare offer-scenarios">
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">Critère</span></th>
                {list.map((s, i) => {
                  const retained = isRetained(base, s);
                  return (
                    <th key={s.id} scope="col" className={retained ? 'retained' : ''}>
                      <span className="offer-name">{s.name}</span>
                      {retained && <span className="offer-tag">retenu · simulation du bien</span>}
                      {!retained && best === i && <span className="offer-tag pos">meilleur cash-flow</span>}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              <Row label="Prix proposé" list={list} base={base} cell={(s) => <strong>{money(s.price)}</strong>} />
              <Row label="Négociation" list={list} base={base} cell={(s) => { const n = negotiationPct(askingFai, s.price); return n === null ? '—' : `${n > 0 ? '+' : ''}${pct(n)}`; }} />
              <Row label="Travaux" list={list} base={base} cell={(s) => money(s.works)} />
              {base.useLoan && <Row label="Apport" list={list} base={base} cell={(s) => money(s.downPayment)} />}
              {base.useLoan && <Row label="Crédit" list={list} base={base} cell={(s) => `${s.loanYears} ans à ${pct(s.interestRate)}`} />}
              <Row label="Coût total" list={list} base={base} cell={(_, r) => (r ? money(r.totalCost) : '—')} />
              {base.useLoan && <Row label="Mensualité" list={list} base={base} cell={(_, r) => (r ? money(r.monthlyPaymentWithInsurance) : '—')} />}
              <Row label="Rendement brut" list={list} base={base} cell={(_, r) => (r ? pct(r.grossYield) : '—')} />
              <Row label="Cash-flow / mois" list={list} base={base} cell={(_, r) => { const cf = simulatedCashflow(r); return cf === null ? '—' : <strong className={tone(cf)}>{money(cf)}</strong>; }} />
              <tr className="offer-actions">
                <th scope="row"><span className="sr-only">Actions</span></th>
                {list.map((s, i) => {
                  const r = results[i] ?? null;
                  const retained = isRetained(base, s);
                  return (
                    <td key={s.id} className={retained ? 'retained' : ''}>
                      <div className="row">
                        <Button size="sm" disabled={busy} onClick={() => setEditing({ s, isNew: false })} aria-label={`Modifier « ${s.name} »`}>Modifier</Button>
                        {retained
                          ? r && <PurchaseOfferButton property={p} inputs={applyOfferScenario(base, s)} result={r} notify={notify} recipient={recipient} />
                          : <Button size="sm" disabled={busy || !r} onClick={() => void retain(s)} aria-label={`Retenir « ${s.name} »`}>Retenir</Button>}
                      </div>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <OfferScenarioDialog base={base} initial={editing.s} isNew={editing.isNew} askingFai={askingFai} busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (s) => {
            const next = editing.isNew ? [...list, s] : list.map((x) => (x.id === s.id ? s : x));
            if (await saveList(next, editing.isNew ? `Scénario « ${s.name} » ajouté.` : `Scénario « ${s.name} » enregistré.`)) setEditing(null);
          }}
          onDelete={editing.isNew ? undefined : async () => {
            if (await saveList(list.filter((x) => x.id !== editing.s.id), `Scénario « ${editing.s.name} » supprimé.`)) setEditing(null);
          }} />
      )}
    </Section>
  );
}

function Row({ label, list, base, cell }: {
  label: string; list: OfferScenario[]; base: SimulationInputs; cell: (s: OfferScenario, r: SimulationResult | null) => React.ReactNode;
}) {
  return (
    <tr>
      <th scope="row">{label}</th>
      {list.map((s) => <td key={s.id} className={isRetained(base, s) ? 'retained' : ''}>{cell(s, offerScenarioResult(base, s))}</td>)}
    </tr>
  );
}

function OfferScenarioDialog({ base, initial, isNew, askingFai, busy, onClose, onSave, onDelete }: {
  base: SimulationInputs; initial: OfferScenario; isNew: boolean; askingFai: number; busy: boolean;
  onClose: () => void; onSave: (s: OfferScenario) => void | Promise<void>; onDelete?: () => void | Promise<void>;
}) {
  const [s, setS] = useState<OfferScenario>(initial);
  const loanData = useLoanData();
  const set = (patch: Partial<OfferScenario>) => setS((x) => ({ ...x, ...patch }));
  // le taux suit la durée : celui de la simulation pour sa durée, sinon le taux de référence du marché
  function setYears(years: number) {
    const rate = years === base.loanYears ? base.interestRate
      : (loanData ? proposedRate(loanData.benchmarks, years, todayParis())?.rate : undefined) ?? s.interestRate;
    set({ loanYears: years, interestRate: rate });
  }
  const r = offerScenarioResult(base, s);
  const nego = negotiationPct(askingFai, s.price);
  const cf = simulatedCashflow(r);
  const years = YEARS.includes(s.loanYears as never) ? YEARS : [...YEARS, s.loanYears].sort((a, b) => a - b);
  const valid = s.name.trim() !== '' && s.price > 0 && !!r;
  return (
    <Modal open title={isNew ? 'Nouveau scénario d’offre' : 'Modifier le scénario d’offre'} onClose={onClose}
      footer={<>
        {onDelete && <Button variant="danger" className="offer-delete" disabled={busy} onClick={() => void onDelete()}>Supprimer</Button>}
        <Button onClick={onClose}>Annuler</Button>
        <Button variant="primary" disabled={busy || !valid} onClick={() => void onSave({ ...s, name: s.name.trim().slice(0, 60) })}>Enregistrer</Button>
      </>}>
      <p className="muted small">{isNew && initial.price > 0 ? 'Prérempli à partir du scénario précédent (5 % moins cher). ' : ''}Le loyer, les charges et les frais viennent de la simulation du bien.</p>
      <div className="grid">
        <TextInput label="Nom" value={s.name} onChange={(v) => set({ name: v })} maxLength={60} wide />
        <NumberInput label="Prix proposé (frais d’agence inclus)" value={s.price} onChange={(v) => set({ price: v ?? 0 })} suffix="€" min={0}
          hint={nego === null ? undefined : `${nego > 0 ? '+' : ''}${pct(nego)} par rapport au prix affiché`} />
        <NumberInput label="Travaux" value={s.works} onChange={(v) => set({ works: v ?? 0 })} suffix="€" min={0} />
        {base.useLoan && <NumberInput label="Apport" value={s.downPayment} onChange={(v) => set({ downPayment: v ?? 0 })} suffix="€" min={0} />}
        {base.useLoan && <Select label="Durée du crédit" value={String(s.loanYears)} onChange={(v) => v && setYears(Number(v))}
          options={years.map((y) => [String(y), `${y} ans`] as const)} hint={`Taux ${pct(s.interestRate)} pour cette durée`} />}
      </div>
      <div className="offer-preview" aria-live="polite">
        {r ? <>
          {base.useLoan && <div><span className="muted small">Mensualité</span><strong>{money(r.monthlyPaymentWithInsurance)}</strong></div>}
          <div><span className="muted small">Cash-flow / mois</span><strong className={tone(cf)}>{cf === null ? '—' : money(cf)}</strong></div>
          <div><span className="muted small">Rendement brut</span><strong>{pct(r.grossYield)}</strong></div>
          <div><span className="muted small">Coût total</span><strong>{money(r.totalCost)}</strong></div>
        </> : <p className="muted small">Valeurs incohérentes (apport supérieur au coût, prix nul…) : corrigez-les pour voir le résultat.</p>}
      </div>
    </Modal>
  );
}
