import { useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { todayParis } from '../domain/format.ts';
import { REVIEW_PREF, reviewLater, reviewMilestone, shouldAskReview, TRUSTPILOT_REVIEW_URL } from '../domain/reviewRequest.ts';
import { Button } from './components.tsx';
import { useNewsletterProposed } from './NewsletterPrompt.tsx';

/** Demande d'avis Trustpilot, sur le tableau de bord après la première quittance ou simulation (voir domain/reviewRequest.ts). */
export function ReviewPrompt() {
  const { repo, data, platform, saveSettings } = useStore();
  const [hidden, setHidden] = useState(false);
  const newsletter = useNewsletterProposed();
  const milestone = useMemo(() => reviewMilestone(data), [data.receipts, data.scenarios]);
  const prefs = (data.settings?.ui_prefs ?? {}) as Record<string, unknown>;
  const today = todayParis();
  // une seule sollicitation à la fois : la lettre d'information passe d'abord
  if (hidden || !data.settings || newsletter) return null;
  if (!shouldAskReview({ mode: repo.mode, isAdmin: platform?.access.is_admin ?? null, answer: prefs[REVIEW_PREF], milestone, today })) return null;

  const answer = (value: string) => { setHidden(true); void saveSettings({ ui_prefs: { ...prefs, [REVIEW_PREF]: value } }); };

  return (
    <section className="note review-prompt" aria-labelledby="review-prompt-title">
      <p id="review-prompt-title"><strong>Votre avis sur Immo-Zen</strong></p>
      <p className="small">Partagez votre expérience sur Trustpilot, en quelques mots et en toute franchise. Votre avis aide les autres bailleurs à se faire une idée et nous aide à améliorer l’application.</p>
      <div className="row">
        <a className="btn btn-primary btn-sm" href={TRUSTPILOT_REVIEW_URL} target="_blank" rel="noopener noreferrer" onClick={() => answer('oui')}>Donner mon avis</a>
        <Button size="sm" onClick={() => answer(reviewLater(today))}>Plus tard</Button>
        <Button size="sm" variant="ghost" onClick={() => answer('non')}>Ne plus demander</Button>
      </div>
    </section>
  );
}
