import { useId, type ReactNode } from 'react';
import { useStore } from '../data/store.tsx';
import type { Expense, TaxInputs } from '../data/types.ts';
import { todayParis } from '../domain/format.ts';
import { expenseYear, lateQuestion, markLate, unmarkLate } from '../domain/regularisation.ts';

export type LateAnswer = 'oubliee' | 'declaree';
export const LATE_REQUIRED = 'Précisez si la dépense figurait dans la déclaration déjà faite.';

/** Dépense d'une année déjà déclarée : y figurait-elle, ou a-t-elle été oubliée ? */
export function LateChoice({ year, value, onChange, many, children }: { year: number; value: LateAnswer | null; onChange: (v: LateAnswer) => void; many?: boolean; children?: ReactNode }) {
  const name = useId();
  const s = many ? 's' : '';
  const option = (v: LateAnswer, label: string, hint: string) => (
    <label className="late-option"><input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />
      <span><strong>{label}</strong><br /><span className="muted small">{hint}</span></span></label>
  );
  return (
    <fieldset className="note note-warn late-choice">
      <legend>Les revenus {year} sont déjà déclarés. {many ? 'Ces dépenses y figuraient-elles' : 'Cette dépense y figurait-elle'} ?</legend>
      {option('oubliee', `Non, oubliée${s}`, `Mise${s} de côté dans « À régulariser » : la déclaration ${year} ne change pas tant que la rectification n’est pas déposée.`)}
      {option('declaree', `Oui, déjà dans la déclaration ${year}`, `Comptée${s} dans ${year}. À choisir aussi si cette déclaration n’est pas encore déposée.`)}
      {children}
    </fieldset>
  );
}

/** Marquage des dépenses oubliées, enregistré avec les saisies fiscales. */
export function useLate() {
  const { data, saveSettings } = useStore();
  const inputs: TaxInputs = data.settings?.tax_inputs ?? {};
  const today = todayParis();
  return {
    inputs, today,
    question: (e: Pick<Expense, 'expense_date' | 'paid_on' | 'payment_status' | 'category' | 'property_id'>) =>
      lateQuestion(e, data.properties.find((p) => p.id === e.property_id), inputs, today),
    mark: (list: Expense[]) => {
      const items = list.flatMap((e) => { const year = expenseYear(e); return year ? [{ id: e.id, year }] : []; });
      return items.length ? saveSettings({ tax_inputs: markLate(inputs, items, today) }) : Promise.resolve(true);
    },
    unmark: (ids: string[]) => saveSettings({ tax_inputs: unmarkLate(inputs, ids) }),
  };
}
