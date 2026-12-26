import type { SimulationResult } from '../domain/simulator.ts';
import { money, pct } from '../domain/format.ts';

/** Résultat d'une simulation en un coup d'œil : ce qui reste chaque mois, où part le loyer, trois chiffres clés. */
export function SimResult({ r, balance, wide }: { r: SimulationResult; /** Prix d'équilibre, s'il est connu. */ balance?: number | null; wide?: boolean }) {
  const cf = r.cashflowMonthlyYear1, up = cf >= 0;
  const credit = r.year1DebtService / 12, charges = (r.annualOwnerCharges + r.annualVacancy) / 12;
  const low = Math.min(0, cf), span = Math.max(r.monthlyRent, 1) - low;
  const bar = (label: string, a: number, b: number, value: number, kind: string) => (
    <div className={`sim-bar ${kind}`}>
      <dt>{label}</dt>
      <dd><span className="sim-bar-track" aria-hidden="true"><i style={{ left: `${((Math.min(a, b) - low) / span) * 100}%`, width: `${(Math.abs(b - a) / span) * 100}%` }} /></span><b>{money(value)}</b></dd>
    </div>
  );
  return (
    <div className={`cashflow sim-hero ${up ? 'pos' : 'neg'}${wide ? ' wide' : ''}`}>
      <div>
        <span>{up ? 'Il vous reste' : 'Il vous manque'}</span>
        <strong>{money(Math.abs(cf))}<small> / mois</small></strong>
        <p>{up ? 'Le loyer couvre le crédit et les charges saisies.'
          : balance ? <><b>Pour ne rien ajouter de votre poche :</b> achetez autour de {money(balance)}, ou augmentez l’apport.</>
            : 'Le loyer ne couvre pas les charges et le crédit.'}</p>
      </div>
      <dl className="sim-bars">
        {bar('Loyer', 0, r.monthlyRent, r.monthlyRent, 'rent')}
        {credit > 0 && bar('Crédit', r.monthlyRent - credit, r.monthlyRent, -credit, 'credit')}
        {charges > 0 && bar('Charges', cf, cf + charges, -charges, 'charges')}
        {bar(up ? 'Reste' : 'Manque', 0, cf, cf, 'rest')}
      </dl>
      <dl className="sim-kpis">
        <div><dt>Rendement brut</dt><dd>{pct(r.grossYield)}</dd></div>
        <div><dt>Mensualité</dt><dd>{money(r.monthlyPaymentWithInsurance)}</dd></div>
        <div><dt>Coût total</dt><dd>{money(r.totalCost)}</dd></div>
      </dl>
      <p className="sim-hero-note">Moyenne de l’année 1, avant impôts.</p>
    </div>
  );
}
