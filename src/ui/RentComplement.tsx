import { useState } from 'react';
import { money } from '../domain/format.ts';
import { COMPLEMENT_BLOCKERS, COMPLEMENT_EXAMPLES, complementIssues, rentWithComplement } from '../domain/rentComplement.ts';
import { Button, Checkbox, NumberInput, TextArea } from './components.tsx';

/**
 * Complément de loyer (zone encadrée) : montant mensuel, caractéristiques qui le justifient, contrôles (loyer de base au
 * plafond, défauts qui l'interdisent). Utilisé dans la prospection, le bail et le contrat de bail.
 */
export function RentComplementFields({ amount, reason, onChange, rentHc, capHc, dpe, onUseRent, rentLabel = 'loyer' }: {
  amount: number | null | undefined;
  reason: string | null | undefined;
  onChange: (amount: number | null, reason: string | null) => void;
  /** Loyer hors charges total (loyer de base + complément). */
  rentHc: number | null | undefined;
  capHc: number | null | undefined;
  dpe?: string | null;
  /** Fixe le loyer hors charges total (plafond + complément). */
  onUseRent?: (rentHc: number) => void;
  rentLabel?: string;
}) {
  const [open, setOpen] = useState(!!(amount && amount > 0));
  const check = complementIssues({ complement: amount, reason, rentHc, capHc, dpe });
  const blocked = dpe === 'F' || dpe === 'G';
  return (
    <div className="rent-complement">
      <Checkbox label="Appliquer un complément de loyer" checked={open} onChange={(v) => { setOpen(v); if (!v) onChange(null, null); }} />
      {open && (
        <>
          {blocked && <p className="form-error" role="alert">Logement classé {dpe} : aucun complément de loyer n’est possible.</p>}
          <div className="grid">
            <NumberInput label="Complément de loyer" suffix="€/mois" value={amount ?? null} onChange={(v) => onChange(v && v > 0 ? v : null, reason ?? null)}
              hint={capHc != null ? `S’ajoute au loyer de base fixé au plafond (${money(capHc)} hors charges)` : 'S’ajoute au loyer de base fixé au loyer de référence majoré'} />
          </div>
          {capHc != null && amount != null && amount > 0 && onUseRent && (
            <div className="row">
              <Button size="sm" onClick={() => onUseRent(rentWithComplement(capHc, amount))}>Fixer le {rentLabel} à {money(rentWithComplement(capHc, amount))} HC (plafond + complément)</Button>
            </div>
          )}
          <TextArea label="Caractéristiques qui justifient le complément" value={reason ?? ''} rows={2} onChange={(v) => onChange(amount ?? null, v || null)}
            hint={`Mentionnées au bail. Localisation ou confort exceptionnels par rapport aux logements comparables du secteur, non pris en compte par le loyer de référence (nombre de pièces, époque de construction). Par exemple : ${COMPLEMENT_EXAMPLES}.`} />
          <details className="small">
            <summary>Défauts qui interdisent tout complément (un seul suffit)</summary>
            <ul>{COMPLEMENT_BLOCKERS.map((b) => <li key={b}>{b}</li>)}</ul>
            <p>Le locataire peut contester le complément devant la commission départementale de conciliation dans l’année qui suit la signature du bail.</p>
          </details>
          {check.errors.map((e) => <p key={e} className="form-error" role="alert">{e}</p>)}
          {check.warnings.map((w) => <p key={w} className="note-warn note" role="status">{w}</p>)}
        </>
      )}
    </div>
  );
}
