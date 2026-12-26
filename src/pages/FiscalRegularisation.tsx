import { useState } from 'react';
import type { Property } from '../data/types.ts';
import { date, money2, todayParis } from '../domain/format.ts';
import type { LateYear } from '../domain/regularisation.ts';
import { claimLetter, DEPRECIABLE_TEXT, OUTCOME_TEXT, rectificationSteps, type LetterInput } from '../domain/regularisationPdf.ts';
import { round2 } from '../domain/simulator.ts';
import { Button, Modal, Section, TextInput } from '../ui/components.tsx';

/** La correction modifie un montant reporté sur l'année suivante (déficit ou stock d'amortissements). */
const carried = (y: LateYear) => y.outcome === 'deficit' || y.outcome === 'stock' || y.lines.some((l) => l.label.includes('stock') && l.before !== l.after);

/**
 * « À régulariser » : dépenses oubliées d'années déjà déclarées, effet chiffré, documents de la rectification,
 * puis enregistrement du dépôt (les dépenses entrent alors dans leur année).
 */
export function RegularisationPanel({ years, properties, identity, declared, onDossier, onLiasse, onRectified, onUnmark, notify }: {
  years: LateYear[]; properties: Property[]; identity: Pick<LetterInput, 'name' | 'address'>;
  /** Année dont la déclaration est faite (années suivantes à corriger aussi). */
  declared: (year: number) => boolean;
  onDossier: (y: LateYear) => void; onLiasse: (y: LateYear) => void;
  onRectified: (y: LateYear, filedOn: string | null) => Promise<boolean>; onUnmark: (id: string) => void; notify: (m: string) => void;
}) {
  const [asking, setAsking] = useState<LateYear | null>(null);
  const [filedOn, setFiledOn] = useState(todayParis());
  const [busy, setBusy] = useState(false);
  if (!years.length) return null;
  const title = (id: string) => properties.find((p) => p.id === id)?.title ?? '—';
  const count = years.reduce((a, y) => a + y.pending.length, 0);
  const validDate = !!asking && /^\d{4}-\d{2}-\d{2}$/.test(filedOn) && filedOn > `${asking.year}-12-31` && filedOn <= todayParis();
  async function confirm() {
    if (!asking || !validDate) return;
    setBusy(true);
    try { if (await onRectified(asking, filedOn)) setAsking(null); } finally { setBusy(false); }
  }
  return (
    <Section title={count ? `À régulariser (${count})` : 'Régularisations déposées'} className="late-panel">
      {years.map((y) => (
        <div key={y.year} className="late-year">
          <h3>Revenus {y.year}</h3>
          {y.pending.length > 0 && <>
            <ul className="late-list">
              {y.pending.map((e) => (
                <li key={e.id}><span>{date(e.paid_on ?? e.expense_date)} · {title(e.property_id)} · {[e.supplier, e.label].filter(Boolean).join(' · ') || 'Dépense'}</span> <strong>{money2(e.amount)}</strong>
                  <button type="button" className="link small" onClick={() => onUnmark(e.id)}>Déjà dans la déclaration</button></li>
              ))}
            </ul>
            <div className="dt-scroll"><table className="dt-table compact">
              <thead><tr><th>Effet sur la déclaration {y.year}</th><th className="num">Avant</th><th className="num">Après</th><th className="num">Écart</th></tr></thead>
              <tbody>{y.lines.map((l) => <tr key={l.label}><td>{l.label}</td><td className="num">{money2(l.before)}</td><td className="num">{money2(l.after)}</td><td className="num">{money2(round2(l.after - l.before))}</td></tr>)}</tbody>
            </table></div>
            <p>{OUTCOME_TEXT[y.outcome]}</p>
            {y.expired
              ? <p className="note note-warn">Le délai de réclamation est en principe dépassé depuis le {date(y.deadline)} : interrogez un expert-comptable avant toute démarche.</p>
              : <p className="muted small">Réclamation possible jusqu’au {date(y.deadline)} en principe : vérifiez la date sur votre avis d’impôt.</p>}
            {y.depreciable && <p className="note note-warn">{DEPRECIABLE_TEXT}</p>}
            {declared(y.year + 1) && carried(y) && <p className="note note-info">Les revenus {y.year + 1} sont aussi déclarés : le déficit ou le stock d’amortissements repris au départ change, corrigez donc également cette déclaration.</p>}
            <details><summary>Marche à suivre</summary><ol>{rectificationSteps(y).map((s) => <li key={s}>{s}</li>)}</ol>
              <p className="muted small">Le calcul part des montants d’Immo-Zen : comparez-les d’abord à la déclaration déposée (Mes chiffres → Contrôles).</p></details>
            <div className="row">
              <Button onClick={() => onDossier(y)}>Dossier et lettre (PDF)</Button>
              {y.corrected.reelBic && <Button onClick={() => onLiasse(y)}>Liasse corrigée (PDF)</Button>}
              <Button onClick={() => { navigator.clipboard?.writeText(claimLetter({ y, ...identity, today: todayParis(), properties })).then(() => notify('Lettre copiée.'), () => notify('Copie impossible : utilisez le PDF.')); }}>Copier la lettre</Button>
              <Button variant="primary" onClick={() => { setFiledOn(todayParis()); setAsking(y); }}>Rectification déposée</Button>
            </div>
          </>}
          {y.filed.length > 0 && <p className="muted small">{y.filed.length} dépense{y.filed.length > 1 ? 's' : ''} ({money2(round2(y.filed.reduce((a, e) => a + e.amount, 0)))}) régularisée{y.filed.length > 1 ? 's' : ''}, rectification déposée le {date(y.filedOn)}.{' '}
            <button type="button" className="link" onClick={() => void onRectified(y, null)}>Annuler le dépôt</button></p>}
        </div>
      ))}
      <Modal open={!!asking} title={`Rectification des revenus ${asking?.year ?? ''}`} onClose={() => setAsking(null)}
        footer={<><Button onClick={() => setAsking(null)}>Annuler</Button><Button variant="primary" disabled={busy || !validDate} onClick={() => void confirm()}>Enregistrer le dépôt</Button></>}>
        <p>À enregistrer une fois la rectification envoyée à l’administration. Les dépenses oubliées entreront dans la déclaration {asking?.year}{asking?.corrected.reelBic ? ' et le stock d’amortissements reportables des années suivantes sera mis à jour' : ''}.</p>
        <TextInput label="Déposée le" type="date" value={filedOn} onChange={setFiledOn} />
      </Modal>
    </Section>
  );
}
