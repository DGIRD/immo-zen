/**
 * Propositions de l'assistant IA (bien en prospection, dépense) → lignes à enregistrer, une fois validées par l'utilisateur.
 * L'enregistrement passe par les mêmes règles que la saisie à la main (droits, limites de la formule, contrôles de la base).
 */
import type { Expense, Insert, Property } from '../data/types.ts';
import type { ExpenseProposal, PropertyProposal } from '../../supabase/functions/_shared/assistantAgent.ts';
import { defaultNature } from './rental.ts';

/** Bien proposé → nouvelle fiche de prospection (statut « Repéré »). Les valeurs absentes ne sont pas envoyées. */
export function propertyFromProposal(p: PropertyProposal): Insert<Property> {
  const row: Insert<Property> = { title: p.title.slice(0, 200) || 'Bien repéré', status: 'repere', property_type: p.property_type };
  const optional: [keyof Insert<Property>, unknown][] = [
    ['listing_url', p.listing_url], ['asking_price', p.asking_price], ['surface', p.surface], ['rooms', p.rooms], ['zip', p.zip], ['city', p.city],
    ['address', p.address], ['dpe', p.dpe], ['estimated_rent', p.estimated_rent], ['copro_charges_annual', p.copro_charges_annual],
    ['property_tax_annual', p.property_tax_annual], ['comments', p.comments],
  ];
  for (const [k, v] of optional) if (v !== null && v !== undefined) (row as Record<string, unknown>)[k] = v;
  return row;
}

/** Ce qui manque avant d'ajouter la dépense (null : prête). */
export function expenseProblem(p: Pick<ExpenseProposal, 'property_id' | 'expense_date' | 'amount'>): string | null {
  if (!p.property_id) return 'Choisissez le bien';
  if (!p.expense_date || !/^\d{4}-\d{2}-\d{2}$/.test(p.expense_date)) return 'Indiquez la date';
  if (!(p.amount && p.amount > 0)) return 'Indiquez le montant';
  return null;
}

/** Dépense proposée (complétée par l'utilisateur) → ligne de dépense. */
export function expenseFromProposal(p: ExpenseProposal): Insert<Expense> {
  if (expenseProblem(p)) throw new Error(expenseProblem(p)!);
  return {
    property_id: p.property_id!, expense_date: p.expense_date!, category: p.category, nature: defaultNature(p.category),
    amount: Math.round(p.amount! * 100) / 100, recoverable_amount: 0, payment_status: p.paid ? 'paye' : 'a_payer', paid_on: p.paid ? p.expense_date : null,
    supplier: p.supplier, label: p.label,
  };
}
