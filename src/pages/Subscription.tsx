import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { usePlan, useStore } from '../data/store.tsx';
import { ACCESS_REASONS, STATUS_LABELS, type Plan, type SocieteOffer } from '../data/platform.ts';
import { describeError } from '../data/repo.ts';
import { date, money2 } from '../domain/format.ts';
import { CGU_URL } from '../domain/legal.ts';
import { FISCAL_PACK_PRICE, planUsage, sizeLabel, SOCIETY_OFFER, TIERS, tierDef, type TierDef } from '../domain/plans.ts';
import { Button, Help, KeyValue, NotAvailable, NumberInput, Pill, Section, Tabs } from '../ui/components.tsx';
import { useRoute } from '../ui/router.ts';
import { AccountHeader } from './Account.tsx';
import { isAndroidApp } from '../domain/androidApp.ts';

export const planPrice = (p: Plan) => `${money2(p.amount_cents / 100)} / ${p.billing_interval === 'month' ? 'mois' : 'an'}`;

/** Ce que comprend une formule, en quelques lignes. */
export function tierHighlights(t: TierDef): string[] {
  const l = t.limits, f = t.features;
  return [
    l.owned === null ? 'Biens détenus illimités' : l.owned === 1 ? '1 bien détenu' : `Jusqu’à ${l.owned} biens détenus`,
    l.prospects === null ? 'Prospection illimitée' : `${l.prospects} biens en prospection`,
    'Simulation de rentabilité pour chaque bien',
    f.contacts ? 'Contacts, relances agence, comparaison de biens' : 'Sans contacts ni comparaison',
    f.automations ? 'Quittances envoyées automatiquement, relances d’impayés' : 'Quittances PDF à la main',
    ...(f.consolidated ? ['Cash-flow consolidé'] : []),
    f.fiscal ? 'Déclaration fiscale incluse' : t.code === 'decouverte' ? '' : `Déclaration fiscale en option (${FISCAL_PACK_PRICE} €/an)`,
    ...(f.sharing ? [`Une société suivie incluse, puis ${money2(SOCIETY_OFFER.optionMonthly)}/mois par société`, `Création de SCI à ${SOCIETY_OFFER.sciCreationProHt} € HT`] : []),
    `${sizeLabel(l.storage_mb ?? 0)} de documents`,
  ].filter(Boolean);
}

function Meter({ label, used, max, format = String }: { label: string; used: number; max: number | null; format?: (n: number) => string }) {
  const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="meter">
      <div className="meter-head"><span>{label}</span><span className="muted small">{format(used)}{max === null ? ' · illimité' : ` sur ${format(max)}`}</span></div>
      {max !== null && <div className="meter-bar" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span className={pct >= 100 ? 'full' : ''} style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}

export function SubscriptionPage() {
  const { platform, refreshPlatform, repo, notify, data } = useStore();
  const plan = usePlan();
  const route = useRoute();
  const [busy, setBusy] = useState<string | null>(null);
  const [period, setPeriod] = useState<'year' | 'month'>('year');
  const back = route.query.get('retour');
  useEffect(() => { void refreshPlatform(); }, [refreshPlatform]);
  // périodicité affichée par défaut : celle de l'abonnement en cours
  const currentInterval = platform?.subscription?.plan_code ? platform.plans.find((p) => p.code === platform.subscription?.plan_code)?.billing_interval : undefined;
  useEffect(() => { if (currentInterval) setPeriod(currentInterval === 'month' ? 'month' : 'year'); }, [currentInterval]);

  async function download(id: string) {
    setBusy('facture' + id);
    try { window.open(await repo.platform.invoiceUrl(id), '_blank', 'noopener'); }
    catch (e) { notify(describeError(e), 'error'); }
    finally { setBusy(null); }
  }

  async function go(kind: 'checkout' | 'portal' | 'pack', code?: Plan['code']) {
    setBusy(kind + (code ?? ''));
    try {
      const url = kind === 'checkout' ? await repo.platform.checkout(code!) : kind === 'pack' ? await repo.platform.buyFiscalPack() : await repo.platform.portal(code);
      location.assign(url);
    } catch (e) {
      notify(describeError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  if (platform === undefined) return <><AccountHeader tab="abonnement" /><p className="muted">Chargement…</p></>;
  if (platform === null) {
    return (
      <>
        <AccountHeader tab="abonnement" />
        <NotAvailable>La base de données n’est pas encore à jour pour les abonnements (migration du lot 3 à exécuter). Votre accès n’est pas limité.</NotAvailable>
      </>
    );
  }
  const { access, subscription: s, plans, config } = platform;
  const invoices = platform.invoices ?? [];
  const running = s?.source === 'stripe' && ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(s.status);
  const usage = planUsage(data);
  const current = tierDef(plan.tier);
  const offer = (tier: string) => plans.find((p) => p.tier === tier && p.kind !== 'option' && p.billing_interval === period && p.code !== 'mensuel' && p.code !== 'annuel');
  const pack = plans.find((p) => p.code === 'pack_fiscal');
  const packOpen = !!pack?.active && !!pack.stripe_price_id;
  const packValid = s?.fiscal_pack_until && new Date(s.fiscal_pack_until) > new Date() ? s.fiscal_pack_until : null;
  const subPlan = s?.plan_code ? plans.find((p) => p.code === s.plan_code) : undefined;
  // formule payée (indépendante de l'accès effectif, ouvert à tous pendant la phase de lancement)
  const paidTier = running ? subPlan?.tier ?? null : null;
  const rank = (code: string | null | undefined) => TIERS.findIndex((t) => t.code === code);
  // Application Android (Play Store) : aucun achat ni lien vers un paiement externe (règles Google Play)
  const android = isAndroidApp();
  const showPack = !android && (!!packValid || paidTier === 'essentiel' || paidTier === 'patrimoine' || (plan.enforce && (plan.tier === 'essentiel' || plan.tier === 'patrimoine')));

  return (
    <>
      <AccountHeader tab="abonnement" />
      <p className="muted">{android ? 'Votre formule et ce qu’elle comprend.' : 'Votre formule, ce qu’elle comprend, et le passage à une autre formule.'}</p>
      {back === 'ok' && <p className="note" role="status">Paiement transmis. L’abonnement s’active dès que Stripe le confirme : quelques secondes par carte, jusqu’à quelques jours ouvrés par prélèvement SEPA. Rechargez la page si besoin.</p>}
      {back === 'pack' && <p className="note" role="status">Paiement du pack fiscal transmis : la déclaration fiscale s’ouvre dès que Stripe confirme le paiement.</p>}
      {back === 'bilan' && <p className="note" role="status">Paiement du bilan de structuration transmis : nous vous contactons sous 48 heures ouvrées pour fixer le rendez-vous. La création de votre SCI est comprise.</p>}
      {back === 'annule' && <p className="note" role="status">Paiement annulé : aucun montant n’a été prélevé.</p>}
      {back === 'formule' && <p className="note" role="status">Changement de formule transmis à Stripe : votre nouvelle formule s’affiche dès sa confirmation (quelques secondes). Rechargez la page si besoin.</p>}

      <Section title="Ma formule">
        <p className="current-tier"><Pill tone={plan.tier === 'decouverte' ? 'neutral' : 'ok'}>{current.label}</Pill> {ACCESS_REASONS[plan.reason] ?? ACCESS_REASONS[access.reason] ?? access.reason}</p>
        {!plan.enforce ? (
          <p className="muted small">Phase de lancement : toutes les fonctions sont ouvertes sans abonnement jusqu’au 28 février 2027. Les limites ci-dessous s’appliqueront à partir du 1er mars 2027.</p>
        ) : (
          <div className="meters">
            <Meter label="Biens détenus" used={usage.owned} max={plan.limits.owned} />
            <Meter label="Biens en prospection" used={usage.prospects} max={plan.limits.prospects} />
            <Meter label="Documents" used={Math.round(usage.storage_bytes / 1048576)} max={plan.limits.storage_mb} format={(n) => sizeLabel(n)} />
          </div>
        )}
        <KeyValue items={[
          ['Abonnement', s ? `${STATUS_LABELS[s.status]}${s.source === 'manuel' ? ' (accordé par Immo-Zen)' : ''}` : STATUS_LABELS.none],
          ...(subPlan ? [['Offre', subPlan.label] as [string, string]] : []),
          ...(access.until ? [[access.reason === 'essai' ? 'Fin de l’offre Découverte' : access.reason === 'decouverte_terminee' ? 'Offre Découverte terminée le' : 'Accès jusqu’au', date(access.until)] as [string, string]] : []),
          ...(s?.current_period_end && running ? [[s.cancel_at_period_end ? 'Fin d’accès' : 'Prochaine échéance', date(s.current_period_end)] as [string, string]] : []),
          ...(packValid ? [['Pack fiscal', `valable jusqu’au ${date(packValid)}`] as [string, string]] : []),
        ]} />
        {access.reason === 'essai' && plan.enforce && <p className="muted">Offre {tierDef(plan.trial_tier ?? 'decouverte').label} pendant vos 30 premiers jours, sans carte bancaire. Ensuite, sans abonnement, votre compte reste gratuit avec les limites de l’offre Découverte (1 bien détenu) : rien n’est supprimé.</p>}
        {access.reason === 'decouverte_terminee' && <p className="form-error">Votre offre Découverte de 30 jours est terminée : vos données restent consultables et exportables.{android ? '' : ' Choisissez une formule pour continuer à les modifier.'}</p>}
        {s?.cancel_at_period_end && s.status !== 'canceled' && <p className="muted">Résiliation programmée : l’abonnement reste actif jusqu’au {date(s.current_period_end)}, puis le compte revient à l’offre Découverte gratuite, sans nouveau prélèvement.</p>}
        {s?.status === 'past_due' && <p className="form-error">Le dernier prélèvement a échoué. Stripe va le retenter ; mettez à jour votre moyen de paiement pour éviter l’interruption.</p>}
        {plan.enforce && plan.tier === 'decouverte' && access.has_access && <p>Avec l’offre Découverte, gratuite et sans limite de durée, les ajouts au-delà des limites sont bloqués ; vos données restent modifiables et exportables.</p>}
      </Section>

      {android && (
        <Section title="Application Android">
          <p className="muted">L’abonnement ne se souscrit ni ne se modifie dans l’application Android. Votre formule, vos données et vos factures restent les mêmes sur tous vos appareils.</p>
        </Section>
      )}

      {running && !android && (
        <Section title="Gérer mon abonnement">
          <p>Factures, moyen de paiement et résiliation se font dans l’espace client sécurisé de Stripe. Pour changer de formule, choisissez-la ci-dessous : une formule supérieure s’applique immédiatement, au prorata ; une formule inférieure prend effet à la fin de la période payée.</p>
          <Button variant="primary" disabled={!!busy} onClick={() => void go('portal')}>{busy === 'portal' ? 'Ouverture…' : 'Ouvrir l’espace client'}</Button>
        </Section>
      )}
      {!android && <Section title={running ? 'Changer de formule' : 'Choisir une formule'} actions={<Tabs tabs={[['year', 'Annuel : 2 mois offerts'], ['month', 'Mensuel']]} value={period} onChange={setPeriod} />}>
        <div className="plans tiers">
          {TIERS.filter((t) => t.code !== 'decouverte').map((t) => {
            const o = offer(t.code);
            const open = !!o?.active && !!o.stripe_price_id && (o.amount_cents ?? 0) > 0;
            const euros = o?.amount_cents ? o.amount_cents / 100 : period === 'year' ? t.annual : t.monthly;
            const isCurrent = running ? subPlan?.code === o?.code : t.code === plan.tier && plan.enforce;
            const sameTier = running && paidTier === t.code;
            const label = !open ? 'Bientôt disponible'
              : isCurrent ? 'Votre formule actuelle'
              : !running ? `Choisir ${t.label}`
              : sameTier ? `Passer en ${period === 'year' ? 'annuel' : 'mensuel'}`
              : rank(t.code) > rank(paidTier) ? `Passer à ${t.label}` : `Changer pour ${t.label}`;
            return (
              <div key={t.code} className={`plan${t.code === 'patrimoine' ? ' plan-featured' : ''}${isCurrent || (!running && t.code === plan.tier && plan.enforce) ? ' plan-current' : ''}`}>
                <p className="plan-badges">
                  {(isCurrent || (!running && t.code === plan.tier && plan.enforce)) && <span className="pill pill-ok">Votre formule</span>}
                  {t.code === 'patrimoine' && !isCurrent && <span className="pill pill-info">Recommandée</span>}
                </p>
                <h3>{t.label}</h3>
                <p className="plan-price">{money2(euros)} <span className="muted small">TTC / {period === 'year' ? 'an' : 'mois'}</span></p>
                {period === 'year' && <p className="muted small">soit {money2(euros / 12)} par mois</p>}
                <p className="small">{t.pitch}</p>
                <ul className="plan-list">{tierHighlights(t).map((h) => <li key={h}>{h}</li>)}</ul>
                <Button variant={isCurrent ? 'secondary' : t.code === 'patrimoine' ? 'primary' : 'secondary'} disabled={!open || isCurrent || !!busy || repo.mode === 'demo'}
                  onClick={() => void go(running ? 'portal' : 'checkout', o!.code)}>
                  {busy === (running ? 'portal' : 'checkout') + o?.code ? 'Redirection…' : label}
                </Button>
                {running && open && !isCurrent && !sameTier && rank(t.code) < rank(paidTier) && <p className="muted small">Prend effet à la fin de la période payée.</p>}
              </div>
            );
          })}
        </div>
        <TierCompare />
        <p className="muted small">En vous abonnant, vous acceptez les <a href={CGU_URL} target="_blank" rel="noopener">conditions générales de vente</a> : sans engagement, et 14 jours pour vous rétracter avec remboursement intégral.</p>
        {!plans.some((p) => p.tier && p.active && p.stripe_price_id) && (
          <NotAvailable>Le paiement en ligne n’est pas encore ouvert.{config?.support_email ? <> Contact : <a href={`mailto:${config.support_email}`}>{config.support_email}</a>.</> : null}</NotAvailable>
        )}
        {!running && <Help>Offre Découverte gratuite, sans limite de durée : 1 bien détenu, 5 biens en prospection avec leur simulation, 100 Mo de documents. Paiement sécurisé par Stripe (carte bancaire, Apple Pay, Google Pay ou prélèvement SEPA) : Immo-Zen ne voit jamais vos coordonnées bancaires. Sans engagement : résiliation en ligne à tout moment, effective à la fin de la période payée.</Help>}
        {!running && s?.stripe_customer_id && <Button size="sm" disabled={!!busy} onClick={() => void go('portal')}>Mes factures</Button>}
      </Section>}

      {showPack && (
        <Section title="Pack fiscal">
          <p>Déclaration des revenus fonciers (2044, micro-foncier) et des locations meublées (micro-BIC, LMNP au réel avec amortissements), cases à reporter et export Excel, pendant 12 mois : <strong>{money2((pack?.amount_cents ?? FISCAL_PACK_PRICE * 100) / 100)} TTC</strong>, paiement unique. Inclus dans la formule Pro.</p>
          {packValid ? <p><Pill tone="ok">Actif</Pill> jusqu’au {date(packValid)}</p> : (
            <Button variant="primary" disabled={!packOpen || !running || !!busy || repo.mode === 'demo'} onClick={() => void go('pack')}>
              {busy === 'pack' ? 'Redirection…' : !packOpen ? 'Bientôt disponible' : 'Ajouter le pack fiscal'}
            </Button>
          )}
        </Section>
      )}

      {!android && <SocieteSection running={running} plans={plans} enforce={plan.enforce} />}

      {(invoices.length > 0 || !!s?.stripe_customer_id) && (
        <Section title="Mes factures">
          {invoices.length === 0 ? <p className="muted small">Aucune facture pour l’instant. Chaque paiement (abonnement, renouvellement, changement de formule, pack fiscal) produit une facture, envoyée par e-mail et disponible ici.</p> : (
            <div className="dt-scroll"><table className="dt-table">
              <thead><tr><th>Date</th><th>Objet</th><th>Période</th><th>N°</th><th className="num">Montant TTC</th><th><span className="sr-only">Télécharger</span></th></tr></thead>
              <tbody>
                {invoices.map((f) => (
                  <tr key={f.id}>
                    <td>{date(f.invoice_date)}</td>
                    <td>{f.description ?? 'Immo-Zen'}</td>
                    <td>{f.period_start && f.period_end && f.plan_code !== 'pack_fiscal' ? `${date(f.period_start)} – ${date(f.period_end)}` : '—'}</td>
                    <td>{f.number ?? '—'}</td>
                    <td className="num">{money2(f.amount_paid_cents / 100)}</td>
                    <td><Button size="sm" disabled={!!busy || repo.mode === 'demo'} onClick={() => void download(f.id)}>{busy === 'facture' + f.id ? 'Ouverture…' : 'Télécharger (PDF)'}</Button></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          <Help>{android ? 'Les factures sont aussi envoyées par e-mail à chaque paiement.' : 'Les factures sont aussi envoyées par e-mail à chaque paiement et restent consultables dans l’espace client Stripe.'}</Help>
        </Section>
      )}
    </>
  );
}

/** Tableau comparatif des formules, replié par défaut. */
function TierCompare() {
  const tiers = TIERS;
  const lim = (v: number | null, unit = '') => (v == null ? 'Illimité' : `${v.toLocaleString('fr-FR')}${unit}`);
  const yes = (b: boolean) => (b ? <span aria-label="inclus">✓</span> : <span className="muted" aria-label="non inclus">—</span>);
  const rows: [string, (t: (typeof TIERS)[number]) => ReactNode][] = [
    ['Prix TTC', (t) => (t.monthly ? `${money2(t.monthly)}/mois ou ${t.annual} €/an` : 'Gratuit')],
    ['Nombre de biens détenus', (t) => lim(t.limits.owned)],
    ['Nombre de biens en prospection', (t) => lim(t.limits.prospects)],
    ['Simulations par bien', (t) => lim(t.limits.scenarios)],
    ['Documents', (t) => (t.limits.storage_mb == null ? 'Illimité' : t.limits.storage_mb >= 1024 ? `${t.limits.storage_mb / 1024} Go` : `${t.limits.storage_mb} Mo`)],
    ['Contacts et comparaison de biens', (t) => yes(t.features.contacts)],
    ['Quittances et relances automatiques', (t) => yes(t.features.automations)],
    ['Cash-flow consolidé', (t) => yes(t.features.consolidated)],
    ['Déclaration fiscale', (t) => (t.features.fiscal ? yes(true) : <span className="muted small">pack fiscal en option</span>)],
    ['Sociétés suivies et partage', (t) => (t.features.sharing ? '1 incluse' : <span className="muted small">option par société</span>)],
  ];
  return (
    <details className="tier-compare">
      <summary>Comparer les formules en détail</summary>
      <div className="dt-scroll"><table className="dt-table compact">
        <thead><tr><th>Fonction</th>{tiers.map((t) => <th key={t.code} className="num">{t.label}</th>)}</tr></thead>
        <tbody>{rows.map(([l, f]) => <tr key={l}><td>{l}</td>{tiers.map((t) => <td key={t.code} className="num">{f(t)}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  );
}

/** Offre société : sociétés suivies (option par structure), création de SCI et bilan de structuration. */
function SocieteSection({ running, plans, enforce }: { running: boolean; plans: Plan[]; enforce: boolean }) {
  const { repo, notify, refreshPlatform } = useStore();
  const [offer, setOffer] = useState<SocieteOffer | null | undefined>(undefined);
  const [slots, setSlots] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => { try { const o = await repo.platform.societeOffer(); setOffer(o); setSlots(o?.slots ?? 0); } catch { setOffer(null); } };
  useEffect(() => { void load(); }, [repo]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (code: string) => { const p = plans.find((x) => x.code === code); return !!p?.active && !!p.stripe_price_id; };
  const demo = repo.mode === 'demo';
  async function buy(item: 'creation_sci' | 'bilan_structuration') {
    setBusy(item);
    try { location.assign(await repo.platform.buyAddon(item)); } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(null); }
  }
  async function saveSlots() {
    setBusy('slots');
    try {
      await repo.platform.setSocieteSlots(Math.max(0, Math.round(slots ?? 0)));
      notify('Option société transmise à Stripe : le nombre de sociétés s’actualise dès sa confirmation (quelques secondes).');
      setTimeout(() => { void load(); void refreshPlatform(); }, 4000);
    } catch (e) { notify(describeError(e), 'error'); } finally { setBusy(null); }
  }
  if (offer === null) return null;
  return (
    <Section title="Offre société">
      <KeyValue items={[
        ['Sociétés suivies', offer === undefined ? '…' : offer.allowance === null ? `${offer.used} (sans limite ${enforce ? 'pour votre compte' : 'pendant la phase de lancement'})` : `${offer.used} sur ${offer.allowance}`],
        ['Option société', `${money2(SOCIETY_OFFER.optionMonthly)} TTC par mois et par société, en plus de celle incluse dans la formule Pro`],
        ...(offer && offer.sci_credits > 0 ? [['Création de SCI payée', `${offer.sci_credits} disponible${offer.sci_credits > 1 ? 's' : ''}`] as [string, string]] : []),
        ...(offer && offer.bilans > 0 ? [['Bilan de structuration', `${offer.bilans} payé${offer.bilans > 1 ? 's' : ''}`] as [string, string]] : []),
      ]} />
      <div className="grid">
        <NumberInput label="Sociétés en option" value={slots} onChange={setSlots} min={0} step="1"
          hint={running ? 'Facturé au prorata dès maintenant, sur votre abonnement.' : 'Complète une formule payante : abonnez-vous d’abord.'} />
      </div>
      <div className="actions">
        <Button disabled={demo || !running || !open('option_societe') || !!busy || slots === (offer?.slots ?? 0)} onClick={() => void saveSlots()}>
          {busy === 'slots' ? 'Envoi…' : !open('option_societe') ? 'Bientôt disponible' : 'Mettre à jour l’option société'}
        </Button>
      </div>
      <p><strong>Création de SCI</strong> : {SOCIETY_OFFER.sciCreationHt} € HT ({SOCIETY_OFFER.sciCreationProHt} € HT avec Pro), questionnaire, statuts types et formalités. Le paiement se fait au moment de télécharger les statuts, depuis <a href="#/creer-sci">Créer une SCI</a>.</p>
      <p><strong>Bilan de structuration</strong> : {SOCIETY_OFFER.structuringReview} € TTC. Votre situation chiffrée, les structures comparées et une synthèse écrite ; la création de votre SCI est ensuite comprise.</p>
      <Button variant="primary" disabled={demo || !open('bilan_structuration') || !!busy} onClick={() => void buy('bilan_structuration')}>
        {busy === 'bilan_structuration' ? 'Redirection…' : !open('bilan_structuration') ? 'Bientôt disponible' : 'Payer le bilan de structuration'}
      </Button>
    </Section>
  );
}
