import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewLater, reviewMilestone, shouldAskReview } from '../src/domain/reviewRequest.ts';

test('avis : première quittance ou première simulation chiffrée', () => {
  const none = { receipts: [], scenarios: [] };
  assert.equal(reviewMilestone(none), false);
  assert.equal(reviewMilestone({ ...none, receipts: [{ kind: 'quittance', cancelled_at: null }] }), true);
  assert.equal(reviewMilestone({ ...none, receipts: [{ kind: 'quittance', cancelled_at: '2026-12-01T00:00:00Z' }] }), false);
  assert.equal(reviewMilestone({ ...none, receipts: [{ kind: 'recu', cancelled_at: null }] }), false);
  assert.equal(reviewMilestone({ ...none, scenarios: [{ inputs: { price: 150000, rentMode: 'manuel', monthlyRent: 750 } }] }), true);
  assert.equal(reviewMilestone({ ...none, scenarios: [{ inputs: { price: 150000 } }] }), false);
});

test('avis : même demande pour tous, une seule réponse, rappel 30 jours après « Plus tard »', () => {
  const base = { mode: 'supabase', isAdmin: false, answer: undefined, milestone: true, today: '2026-12-23' };
  assert.equal(shouldAskReview(base), true);
  assert.equal(shouldAskReview({ ...base, milestone: false }), false);
  assert.equal(shouldAskReview({ ...base, answer: 'oui' }), false);
  assert.equal(shouldAskReview({ ...base, answer: 'non' }), false);
  assert.equal(shouldAskReview({ ...base, answer: reviewLater('2026-12-23') }), false);
  assert.equal(shouldAskReview({ ...base, answer: reviewLater('2026-12-23'), today: '2027-01-21' }), false);
  assert.equal(shouldAskReview({ ...base, answer: reviewLater('2026-12-23'), today: '2027-01-22' }), true);
  assert.equal(shouldAskReview({ ...base, isAdmin: true }), false);
  assert.equal(shouldAskReview({ ...base, isAdmin: null }), false);
  assert.equal(shouldAskReview({ ...base, mode: 'demo' }), false);
});
