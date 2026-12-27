import { useId, useMemo, useState, type CSSProperties } from 'react';
import { money } from '../domain/format.ts';
import {
  applyLevers, LEVER_STEP, leverGrid, leverRange, maxPriceFor, minRentFor, readLevers, referencePrice,
  type LeverKey, type Levers, type MarketRange,
} from '../domain/simLevers.ts';
import type { SimulationInputs } from '../domain/simulator.ts';
import { Button } from '../ui/components.tsx';

type View = 'curseurs' | 'tableau' | 'objectif';
const VIEWS: [View, string][] = [['curseurs', 'Curseurs'], ['tableau', 'Tableau'], ['objectif', 'Objectif']];
const LABEL: Record<LeverKey, string> = { price: 'Prix d’achat', rent: 'Loyer possible', down: 'Apport' };
const THE: Record<LeverKey, string> = { price: 'le prix', rent: 'le loyer', down: 'l’apport' };
const GOALS = [0, 100, 200, 300, 500];
const percent = (x: number) => `${Math.round(x)} %`;
type Chip = [label: string, value: number];

/**
 * « Faire varier » : prix, loyer et apport au curseur, toutes les combinaisons prix × loyer, ou le prix maximum pour un objectif.
 * Les valeurs choisies sont celles de la simulation du bien ; « Annuler mes essais » reprend celles de l'ouverture.
 */
export function SimLevers({ inputs, market, start, onChange }: {
  inputs: SimulationInputs; market: MarketRange | null;
  /** Simulation à l'ouverture de l'écran (null : nouveau bien, rien à reprendre). */
  start: SimulationInputs | null;
  onChange: (next: SimulationInputs) => void;
}) {
  const [view, setView] = useState<View>('curseurs');
  const [goal, setGoal] = useState(0);
  const now = readLevers(inputs);
  const ref = referencePrice(inputs);
  const set = (l: Partial<Levers>) => onChange(applyLevers(inputs, l));
  const before = start ? readLevers(start) : null;
  const changed = !!before && (before.price !== now.price || before.rent !== now.rent || before.down !== now.down);
  const undo = () => start && onChange({ ...inputs, price: start.price, rentMode: start.rentMode, monthlyRent: start.monthlyRent, downPayment: start.downPayment });

  const balance = useMemo(() => maxPriceFor(inputs, now.rent, 0), [inputs, now.rent]);
  const chips: Record<LeverKey, Chip[]> = {
    price: [...(inputs.askingPrice > 0 ? [['Demandé', ref] as Chip] : []),
      ...[5, 10, 15].map((p): Chip => [`−${p} %`, Math.round((ref * (1 - p / 100)) / 1000) * 1000]),
      ...(balance && balance < ref ? [['Équilibre', balance] as Chip] : [])],
    rent: market ? [['Marché bas', market.low], ['Marché central', market.mid], ['Marché haut', market.high]] : [],
    down: [['Sans', 0], ['10 %', Math.round((now.price * 0.1) / 1000) * 1000], ['20 %', Math.round((now.price * 0.2) / 1000) * 1000]],
  };
  const lever = (k: LeverKey) => <Lever key={k} name={k} value={now[k]} range={leverRange(k, ref, now[k], market)} chips={chips[k]} onChange={(v) => set({ [k]: v })} />;

  // sans prix : le loyer se règle déjà, le reste attend le prix demandé
  if (!ref) return <div className="levers"><p className="muted">Indiquez le prix du bien pour faire aussi varier le prix et l’apport.</p>{lever('rent')}</div>;
  return (
    <div className="levers">
      <div className="levers-head">
        <div className="period-toggle" role="group" aria-label="Façon de faire varier la simulation">
          {VIEWS.map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}
        </div>
        {changed && <button type="button" className="link" onClick={undo}>Annuler mes essais</button>}
      </div>
      {view === 'curseurs' && <>{lever('price')}{lever('rent')}{inputs.useLoan && lever('down')}</>}
      {view === 'tableau' && <Grid inputs={inputs} market={market} onPick={set} />}
      {view === 'objectif' && (
        <>
          <fieldset className="lever-goal">
            <legend>Chaque mois, je veux garder au moins</legend>
            <div className="lever-chips">
              {GOALS.map((g) => <button key={g} type="button" aria-pressed={goal === g} onClick={() => setGoal(g)}>{g ? money(g) : '0 €, l’équilibre'}</button>)}
            </div>
          </fieldset>
          {lever('rent')}
          <Goal inputs={inputs} market={market} goal={goal} onUse={(price) => { set({ price }); setView('curseurs'); }} />
        </>
      )}
    </div>
  );
}

function Lever({ name, value, range, chips, onChange }: {
  name: LeverKey; value: number; range: { min: number; max: number }; chips: Chip[]; onChange: (v: number) => void;
}) {
  const id = useId();
  const [text, setText] = useState<string | null>(null); // saisie en cours ; sinon la valeur mise en forme
  const step = LEVER_STEP[name];
  const part = range.max > range.min ? (value - range.min) / (range.max - range.min) : 0;
  const shown = Math.round(value).toLocaleString('fr-FR');
  return (
    <div className="lever">
      <div className="lever-top">
        <label htmlFor={id}>{LABEL[name]}</label>
        <div className="lever-value">
          <button type="button" aria-label={`Baisser ${THE[name]}`} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - step))}>−</button>
          <div className="input-suffix">
            <input id={id} inputMode="numeric" value={text ?? shown} onFocus={() => setText(shown)} onBlur={() => setText(null)}
              onChange={(e) => {
                setText(e.target.value);
                const n = Number(e.target.value.replace(/\s/g, '').replace(',', '.'));
                if (Number.isFinite(n) && n >= 0) onChange(n);
              }} />
            <span aria-hidden="true">{name === 'rent' ? '€ / mois' : '€'}</span>
          </div>
          <button type="button" aria-label={`Augmenter ${THE[name]}`} onClick={() => onChange(value + step)}>+</button>
        </div>
      </div>
      <input type="range" aria-label={`Régler ${THE[name]} au curseur`} aria-valuetext={money(value)} min={range.min} max={range.max} step={step} value={value}
        style={{ '--fill': `calc(${part * 100}% + ${14 - 28 * part}px)` } as CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
      {chips.length > 0 && (
        <div className="lever-chips">
          {chips.map(([l, v]) => <button key={l} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{l}{v > 0 && <> <b>{money(v)}</b></>}</button>)}
        </div>
      )}
    </div>
  );
}

function Grid({ inputs, market, onPick }: { inputs: SimulationInputs; market: MarketRange | null; onPick: (l: Partial<Levers>) => void }) {
  const g = useMemo(() => leverGrid(inputs, market), [inputs, market]);
  if (!g) return <p className="muted">Réglez d’abord un loyer possible pour voir les combinaisons.</p>;
  const { price, rent } = readLevers(inputs);
  const ref = referencePrice(inputs);
  return (
    <>
      <p className="muted small">Ce qui vous reste chaque mois selon le prix d’achat et le loyer. Choisissez une case pour l’appliquer.</p>
      <div className="dt-scroll">
        <table className="lever-grid">
          <thead><tr><th scope="col">Loyer</th>{g.prices.map((p) => (
            <th key={p} scope="col">{money(p)}<small>{p === ref ? (inputs.askingPrice > 0 ? 'demandé' : 'actuel') : `${p < ref ? '−' : '+'}${percent(Math.abs(1 - p / ref) * 100)}`}</small></th>
          ))}</tr></thead>
          <tbody>{g.rents.map((y, j) => (
            <tr key={y}><th scope="row">{money(y)}</th>{g.prices.map((x, k) => {
              const c = g.cells[j]![k] ?? null;
              return (
                <td key={x}>{c === null ? '—' : (
                  <button type="button" className={Math.round(c) < 0 ? 'neg' : 'pos'} aria-pressed={x === price && y === rent} aria-label={`Prix ${money(x)}, loyer ${money(y)} : ${money(c)} par mois`}
                    style={{ '--strength': `${Math.min(45, 10 + Math.abs(c) / 14)}%` } as CSSProperties} onClick={() => onPick({ price: x, rent: y })}>{c >= 0.5 ? '+' : ''}{money(c)}</button>
                )}</td>
              );
            })}</tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function Goal({ inputs, market, goal, onUse }: { inputs: SimulationInputs; market: MarketRange | null; goal: number; onUse: (price: number) => void }) {
  const { rent } = readLevers(inputs);
  const ref = referencePrice(inputs);
  const rows = useMemo(() => {
    const list: Chip[] = [['Votre loyer', rent], ...(market ? [['Marché bas', market.low], ['Marché central', market.mid], ['Marché haut', market.high]] as Chip[] : [])];
    return list.filter(([, v]) => v > 0).sort((a, b) => a[1] - b[1]).map(([label, v]) => ({ label, rent: v, price: maxPriceFor(inputs, v, goal) }));
  }, [inputs, market, goal, rent]);
  if (!inputs.useLoan) return <p className="muted">Sans crédit, le prix ne change pas ce qui reste chaque mois : l’objectif se calcule sur un achat financé.</p>;
  if (!rent) return <p className="muted">Réglez un loyer possible pour connaître le prix à ne pas dépasser.</p>;
  const price = maxPriceFor(inputs, rent, goal);
  const need = minRentFor(inputs, ref, goal);
  const top = Math.max(ref, ...rows.map((x) => x.price ?? 0)) * 1.03;
  return (
    <>
      <div className="goal-answer" role="status">
        {price ? <>
          <div><span>N’achetez pas au-dessus de</span><strong>{money(price)}</strong>
            <span>{price >= ref ? 'Le prix demandé convient déjà.' : `Soit ${percent((1 - price / ref) * 100)} sous le prix demandé.`}</span></div>
          {price < ref && <Button variant="primary" onClick={() => onUse(price)}>Simuler ce prix</Button>}
        </> : <strong className="none">Ce loyer ne permet pas d’atteindre l’objectif, quel que soit le prix.</strong>}
        {need !== null && <p>À {money(ref)}, il faudrait un loyer de <b>{money(need)}</b>.</p>}
      </div>
      {rows.length > 1 && <>
        <h3>Prix maximum selon le loyer obtenu</h3>
        <p className="muted small">Le trait marque le prix demandé, {money(ref)}.</p>
        <dl className="goal-bars">{rows.map((x) => (
          <div key={x.label}><dt>{x.label}, {money(x.rent)}</dt><dd>{x.price ? money(x.price) : 'hors d’atteinte'}</dd>
            <span aria-hidden="true"><i style={{ width: `${((x.price ?? 0) / top) * 100}%` }} /><u style={{ left: `${(ref / top) * 100}%` }} /></span></div>
        ))}</dl>
      </>}
    </>
  );
}
