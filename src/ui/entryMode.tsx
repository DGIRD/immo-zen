/**
 * Niveau de saisie, mémorisé sur l'appareil : « essentielle » (quelques informations, le reste replié) ou « complète ».
 * Essentielle par défaut ; commun à la fiche d'un projet, d'un bien détenu et d'une dépense.
 */
import { useState } from 'react';
import { navigate } from './router.ts';

const KEY = 'immozen:saisie-simple';
export function readSimpleEntry(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}
export function useSimpleEntry(): [boolean, (v: boolean) => void] {
  const [simple, set] = useState(readSimpleEntry);
  return [simple, (v) => { set(v); try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* facultatif */ } }];
}

export function EntryModeToggle({ simple, onChange }: { simple: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="period-toggle sim-mode" role="group" aria-label="Niveau de détail de la saisie">
      <button type="button" aria-pressed={simple} className={simple ? 'on' : ''} onClick={() => onChange(true)} title="Quelques informations, le reste à ouvrir au besoin">Saisie essentielle</button>
      <button type="button" aria-pressed={!simple} className={!simple ? 'on' : ''} onClick={() => onChange(false)} title="Tous les champs affichés">Saisie complète</button>
    </div>
  );
}

/** Première question d'un nouveau bien : à acheter, ou déjà détenu. Figée dès que la saisie a commencé (elle est enregistrée au fur et à mesure). */
export function EntryChoice({ owned, locked = false }: { owned: boolean; locked?: boolean }) {
  const title = locked ? 'Saisie commencée : fermez cette fiche pour changer' : undefined;
  return (
    <div className="entry-choice" role="group" aria-label="Ce bien">
      <button type="button" aria-pressed={!owned} disabled={owned && locked} title={owned ? title : undefined} onClick={() => owned && navigate('/bien/nouveau')}>Je pense l’acheter</button>
      <button type="button" aria-pressed={owned} disabled={!owned && locked} title={owned ? undefined : title} onClick={() => !owned && navigate('/bien/nouveau?mode=owned')}>Il est déjà à moi</button>
    </div>
  );
}
