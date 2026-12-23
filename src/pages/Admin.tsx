import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { ACCESS_REASONS, STATUS_LABELS, type AdminUser, type AuditEntry, type Incident, type Lead, type LeadInput, type Plan, type Purchase, type SiteSubscriber, type StripeEventRow } from '../data/platform.ts';
import { downloadBlob, toCsv, type ExportColumn } from '../domain/exporting.ts';
import { describeError } from '../data/repo.ts';
import { date, dateTime, money2, todayParis } from '../domain/format.ts';
import { Button, Checkbox, EmptyState, Help, Modal, NotAvailable, NumberInput, PageHeader, Pill, Section, Select, Tabs, TextArea, TextInput, useConfirm } from '../ui/components.tsx';
import { planPrice } from './Subscription.tsx';
import { TIERS, tierDef, type TierCode } from '../domain/plans.ts';
import { MarketAdmin } from './MarketAdmin.tsx';
import { SciDossiersAdmin } from './SciDossiersAdmin.tsx';
import { navigate, useRoute } from '../ui/router.ts';
import { adminTodos, isSpamLead, marketDue, type AdminTab, type AdminTodo } from '../domain/adminInbox.ts';
import { MfaGate } from '../ui/Mfa.tsx';
import type { SciDossierRow } from '../data/sciDossiers.ts';

const TIER_OPTIONS = TIERS.map((t) => [t.code, t.label] as const);

/** Cinq entrées ; chaque onglet garde son adresse directe (#/admin?onglet=…), utilisée par les e-mails au support. */
type Group = 'traiter' | 'clients' | 'dossiers' | 'reglages' | 'suivi';
const GROUPS: [Group, string, [AdminTab, string][]][] = [
  ['traiter', 'À traiter', [['traiter', 'À traiter']]],
  ['clients', 'Clients', [['comptes', 'Comptes'], ['prospects', 'Prospects commerciaux'], ['inscrits', 'Inscrits du site']]],
  ['dossiers', 'Dossiers et achats', [['dossiers', 'Dossiers SCI'], ['achats', 'Achats']]],
  ['reglages', 'Réglages', [['offres', 'Offres et tarifs'], ['acces', 'Application des formules'], ['marche', 'Données de marché']]],
  ['suivi', 'Suivi technique', [['incidents', 'Incidents'], ['journal', 'Journal']]],
];
const groupOf = (tab: AdminTab) => GROUPS.find(([, , tabs]) => tabs.some(([k]) => k === tab))!;
const LEAD_STATUS: [Lead['status'], string][] = [['nouveau', 'Nouveau'], ['contacte', 'Contacté'], ['demo', 'Démonstration'], ['converti', 'Converti'], ['perdu', 'Perdu'], ['spam', 'Indésirable']];

export function AdminPage() {
  const { platform, refreshPlatform, repo, notify } = useStore();
  // onglet dans l'adresse : #/admin?onglet=dossiers&dossier=<id> (e-mails au support, retour arrière du navigateur)
  const asked = useRoute().query.get('onglet');
  const tab: AdminTab = GROUPS.flatMap(([, , tabs]) => tabs).find(([k]) => k === asked)?.[0] ?? 'traiter';
  const setTab = (t: AdminTab) => navigate(t === 'traiter' ? '/admin' : `/admin?onglet=${t}`);
  const [group, , tabs] = groupOf(tab);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | null> => {
    try { const r = await fn(); if (ok) notify(ok); return r; } catch (e) { notify(describeError(e), 'error'); return null; }
  }, [notify]);

  if (platform === undefined) return <PageHeader title="Administration" subtitle="Chargement…" />;
  if (!platform?.access.is_admin) {
    return <><PageHeader title="Administration" /><NotAvailable>Rubrique réservée aux administrateurs de la plateforme.</NotAvailable></>;
  }
  const api = repo.platform.admin;
  return (
    <MfaGate title="Administration">
      <PageHeader title="Administration" subtitle="Comptes, offres, contrôle d’accès, incidents et journal. Aucune donnée immobilière des abonnés n’est visible ici." />
      <Tabs tabs={GROUPS.map(([k, l]) => [k, l] as [Group, string])} value={group} onChange={(g) => setTab(GROUPS.find(([k]) => k === g)![2][0]![0])} />
      {tabs.length > 1 && <div className="subtabs"><Tabs tabs={tabs} value={tab} onChange={setTab} /></div>}
      {tab === 'traiter' && <Inbox run={run} api={api} open={(t) => navigate(`/admin?onglet=${t.tab}${t.tab === 'dossiers' ? `&dossier=${t.ref}` : ''}`)} />}
      {tab === 'comptes' && <Users run={run} api={api} />}
      {tab === 'offres' && <Plans plans={platform.plans} run={run} onSaved={refreshPlatform} api={api} />}
      {tab === 'acces' && <AccessConfig run={run} onSaved={refreshPlatform} api={api} />}
      {tab === 'dossiers' && <SciDossiersAdmin run={run} />}
      {tab === 'achats' && <Purchases run={run} api={api} />}
      {tab === 'marche' && <><MarketDates run={run} /><MarketAdmin run={run} /></>}
      {tab === 'incidents' && <Incidents run={run} api={api} />}
      {tab === 'journal' && <Journal run={run} api={api} />}
      {tab === 'prospects' && <Leads run={run} api={api} />}
      {tab === 'inscrits' && <Subscribers run={run} api={api} />}
    </MfaGate>
  );
}

type Run = <T>(fn: () => Promise<T>, ok?: string) => Promise<T | null>;
type Api = ReturnType<typeof useStore>['repo']['platform']['admin'];

function useLoad<T>(load: () => Promise<T>, run: Run): [T | null, () => void] {
  const [v, setV] = useState<T | null>(null);
  const reload = useCallback(() => { void run(load).then(setV); }, [load, run]);
  useEffect(reload, [reload]);
  return [v, reload];
}

function Users({ run, api }: { run: Run; api: Api }) {
  const [users, reload] = useLoad(useCallback(() => api.users(), [api]), run);
  const [manual, setManual] = useState<AdminUser | null>(null);
  const [until, setUntil] = useState('');
  const [note, setNote] = useState('');
  const [tier, setTier] = useState<TierCode>('pro');
  const [invite, setInvite] = useState('');
  const [summary, setSummary] = useState<{ user: AdminUser; data: Record<string, number> } | null>(null);
  const [q, setQ] = useState('');
  const list = (users ?? []).filter((u) => !q || u.email.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Section title="Inviter un utilisateur">
        <div className="row">
          <input aria-label="E-mail à inviter" type="email" value={invite} placeholder="adresse@exemple.fr" onChange={(e) => setInvite(e.target.value)} />
          <Button variant="primary" disabled={!invite.trim()} onClick={async () => { if (await run(() => api.invite(invite), `Invitation envoyée à ${invite}.`) !== null) setInvite(''); }}>Envoyer l’invitation</Button>
        </div>
        <Help>L’invité reçoit un lien et choisit lui-même son mot de passe : aucun mot de passe ne transite par e-mail.</Help>
      </Section>
      <Section title={`Comptes (${users?.length ?? '…'})`} actions={<input aria-label="Rechercher un compte" placeholder="Rechercher un e-mail" value={q} onChange={(e) => setQ(e.target.value)} />}>
        {!users ? <p className="muted">Chargement…</p> : (
          <div className="dt-scroll"><table className="dt-table compact">
            <thead><tr><th>E-mail</th><th>Créé le</th><th>Dernière connexion</th><th>Formule</th><th>Abonnement</th><th>Accès</th><th>Support</th><th /></tr></thead>
            <tbody>{list.map((u) => (
              <tr key={u.user_id}>
                <td>{u.email}{u.is_admin && <Pill>admin</Pill>}</td>
                <td>{date(u.created_at)}</td>
                <td>{u.last_sign_in_at ? dateTime(u.last_sign_in_at) : '—'}</td>
                <td>{u.tier ? tierDef(u.tier).label : '—'}{u.fiscal_pack_until && new Date(u.fiscal_pack_until) > new Date() ? ' + pack fiscal' : ''}</td>
                <td>{STATUS_LABELS[u.status]}{u.source === 'manuel' ? ' (manuel)' : ''}{u.current_period_end ? ` · ${u.cancel_at_period_end ? 'fin' : 'échéance'} ${date(u.current_period_end)}` : ''}</td>
                <td><Pill tone={u.has_access ? 'ok' : 'bad'}>{ACCESS_REASONS[u.access_reason] ?? u.access_reason}</Pill></td>
                <td>{u.support_until ? <Button size="sm" onClick={async () => { const d = await run(() => api.supportSummary(u.user_id)); if (d) setSummary({ user: u, data: d }); }}>Consulter (jusqu’au {date(u.support_until)})</Button> : <span className="muted">non autorisé</span>}</td>
                <td>{!u.is_admin && <Button size="sm" onClick={() => { setManual(u); setUntil(''); setNote(''); setTier('pro'); }}>Accès manuel</Button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Section>
      <Modal open={!!manual} title={`Accès manuel — ${manual?.email ?? ''}`} onClose={() => setManual(null)}
        footer={<>
          <Button onClick={() => setManual(null)}>Annuler</Button>
          <Button variant="danger" onClick={async () => { if (await run(() => api.setManualAccess(manual!.user_id, null, note || 'Accès retiré'), 'Accès manuel retiré.') !== null) { setManual(null); reload(); } }}>Retirer</Button>
          <Button variant="primary" disabled={!until} onClick={async () => { if (await run(() => api.setManualAccess(manual!.user_id, new Date(`${until}T23:59:59`).toISOString(), note, tier), 'Accès accordé.') !== null) { setManual(null); reload(); } }}>Accorder</Button>
        </>}>
        <p>Formule offerte sans paiement (partenaire, geste commercial). Impossible pour un compte ayant un abonnement Stripe en cours. L’action est journalisée.</p>
        <div className="grid">
          <Select label="Formule offerte" value={tier} onChange={(v) => setTier(v ?? 'pro')} options={TIER_OPTIONS.filter(([c]) => c !== 'decouverte')} />
          <TextInput label="Jusqu’au" type="date" value={until} onChange={setUntil} />
          <TextInput label="Motif" value={note} onChange={setNote} maxLength={300} />
        </div>
      </Modal>
      <Modal open={!!summary} title={`Accès support — ${summary?.user.email ?? ''}`} onClose={() => setSummary(null)} footer={<Button onClick={() => setSummary(null)}>Fermer</Button>}>
        <p className="muted small">Résumé chiffré autorisé par l’abonné ; cette consultation est inscrite au journal.</p>
        <ul>{summary && Object.entries(summary.data).map(([k, v]) => <li key={k}>{k.replaceAll('_', ' ')} : <strong>{v}</strong></li>)}</ul>
      </Modal>
    </>
  );
}

const LEGACY_PLANS = ['mensuel', 'annuel'];

function Plans({ plans, run, onSaved, api }: { plans: Plan[]; run: Run; onSaved: () => Promise<void>; api: Api }) {
  // anciennes offres d'avant les formules : jamais affichées (supprimées en base si aucun abonnement ne s'y rattache)
  const [draft, setDraft] = useState<Record<string, Plan>>(() => Object.fromEntries(plans.filter((p) => !LEGACY_PLANS.includes(p.code)).map((p) => [p.code, { ...p }])));
  return (
    <Section title="Offres">
      <p className="muted">Dans Stripe, créez un produit par formule (Essentiel, Patrimoine, Pro) avec deux prix récurrents, mensuel et annuel, et un produit « Pack fiscal » avec un prix <strong>ponctuel</strong>. Collez ici chaque identifiant <code>price_…</code>. Le montant affiché doit correspondre au prix Stripe, qui seul fait foi pour le paiement. Les limites de chaque formule sont dans la table <code>plan_tiers</code> (SQL).</p>
      <div className="plans">
        {Object.values(draft).map((p) => (
          <div key={p.code} className="plan">
            <p className="muted small">{p.kind === 'option' ? 'Option (paiement ponctuel)' : p.tier ? `Formule ${tierDef(p.tier).label} · ${p.billing_interval === 'month' ? 'mensuel' : 'annuel'}` : ''}</p>
            <TextInput label="Libellé" value={p.label} onChange={(v) => setDraft((d) => ({ ...d, [p.code]: { ...p, label: v } }))} maxLength={80} />
            <NumberInput label={p.kind === 'option' ? 'Prix TTC (12 mois)' : `Prix TTC par ${p.billing_interval === 'month' ? 'mois' : 'an'}`} suffix="€" value={p.amount_cents / 100} onChange={(v) => setDraft((d) => ({ ...d, [p.code]: { ...p, amount_cents: Math.round((v ?? 0) * 100) } }))} />
            <TextInput label="Identifiant du prix Stripe" value={p.stripe_price_id ?? ''} onChange={(v) => setDraft((d) => ({ ...d, [p.code]: { ...p, stripe_price_id: v.trim() || null } }))} placeholder="price_…" />
            <Checkbox label="Offre ouverte aux abonnements" checked={p.active} onChange={(v) => setDraft((d) => ({ ...d, [p.code]: { ...p, active: v } }))} />
            <p className="muted small">Affiché : {planPrice(p)}</p>
            <Button variant="primary" onClick={async () => {
              if (p.active && (!p.stripe_price_id || !p.amount_cents)) { await run(async () => { throw new Error('Une offre ouverte doit avoir un prix et un identifiant Stripe.'); }); return; }
              if (await run(() => api.updatePlan(p.code, { label: p.label, amount_cents: p.amount_cents, stripe_price_id: p.stripe_price_id, active: p.active }), 'Offre enregistrée.') !== null) await onSaved();
            }}>Enregistrer</Button>
          </div>
        ))}
      </div>
    </Section>
  );
}

function AccessConfig({ run, onSaved, api }: { run: Run; onSaved: () => Promise<void>; api: Api }) {
  const { platform } = useStore();
  const c = platform?.config;
  const { ask, dialog } = useConfirm();
  const [enforce, setEnforce] = useState(c?.enforce_subscription ?? false);
  const [trial, setTrial] = useState<number | null>(c?.trial_days ?? 30);
  const [email, setEmail] = useState(c?.support_email ?? '');
  const [trialTier, setTrialTier] = useState<TierCode>(c?.trial_tier ?? 'decouverte');
  const [demoTier, setDemoTier] = useState<TierCode>(c?.demo_tier ?? 'pro');
  const demo = useStore().repo.mode === 'demo';
  return (
    <Section title="Application des formules">
      <Checkbox label="Appliquer les limites des formules" checked={enforce} onChange={setEnforce} />
      <Help>Désactivé (phase de lancement) : tout le monde dispose de toutes les fonctions. Activé : chaque compte a les limites de sa formule. Un nouveau compte dispose de la formule d’essai choisie ci-dessous pendant la durée indiquée ; ensuite, sans abonnement ni accès manuel, il reste gratuitement en Découverte (1 bien détenu, 5 projets d’achat), sans limite de durée. Les administrateurs ont toujours la formule Pro.</Help>
      <div className="grid">
        <NumberInput label="Période d’essai à la création du compte" suffix="jours" value={trial} onChange={setTrial} hint="0 pour ne proposer que l’offre Découverte, gratuite sans limite de durée" />
        <Select label="Formule pendant l’essai" value={trialTier} onChange={(v) => setTrialTier(v ?? 'decouverte')} options={TIER_OPTIONS} />
        <TextInput label="E-mail du support" type="email" value={email} onChange={setEmail} />
        {demo && <Select label="Formule simulée (démonstration)" value={demoTier} onChange={(v) => setDemoTier(v ?? 'pro')} options={TIER_OPTIONS} hint="Mode démonstration : formule appliquée au compte local quand les limites sont activées." />}
      </div>
      <Button variant="primary" onClick={async () => {
        const days = Math.round(trial ?? 0);
        if (days < 0 || days > 365) { await run(async () => { throw new Error('Essai entre 0 et 365 jours.'); }); return; }
        if (enforce && !c?.enforce_subscription && !(await ask('Appliquer les formules', 'Les comptes sans abonnement ni accès manuel passeront en Découverte gratuite, sans limite de durée (ajouts au-delà de 1 bien détenu et 5 projets d’achat bloqués, données conservées). Vérifiez d’abord que les offres sont ouvertes et que le webhook Stripe fonctionne.', 'Appliquer'))) return;
        if (await run(() => api.setConfig(enforce, days, email, trialTier, demoTier), 'Configuration enregistrée.') !== null) await onSaved();
      }}>Enregistrer</Button>
      {dialog}
    </Section>
  );
}

const INCIDENT_KINDS: Record<Incident['kind'], string> = { email: 'E-mail', tache: 'Tâche serveur', stripe: 'Paiement (Stripe)' };

/** Actions d'un incident : relancer un e-mail abandonné, marquer traité ou rouvrir (absentes tant que la base n'est pas à jour). */
function useIncidentActions(run: Run, api: Api, reload: () => void) {
  const { ask, dialog } = useConfirm();
  const actions = (i: Incident) => (i.ref === undefined ? null : (
    <div className="row">
      {i.kind === 'email' && i.status === 'echec' && <Button size="sm" onClick={async () => {
        if (await ask('Relancer l’e-mail', `L’e-mail repart à son destinataire dans les 5 minutes : ${i.detail}`, 'Relancer') && (await run(() => api.retryEmail(i.ref!), 'E-mail remis en file.')) !== null) reload();
      }}>Relancer</Button>}
      <Button size="sm" variant="ghost" onClick={async () => { if (await run(() => api.incidentDone(i, !i.handled_at), i.handled_at ? 'Incident rouvert.' : 'Incident traité.') !== null) reload(); }}>{i.handled_at ? 'Rouvrir' : 'Traité'}</Button>
    </div>
  ));
  return { actions, dialog };
}

function Incidents({ run, api }: { run: Run; api: Api }) {
  const [list, reload] = useLoad(useCallback(() => api.incidents(), [api]), run);
  const [all, setAll] = useState(false);
  const { actions, dialog } = useIncidentActions(run, api, reload);
  const done = (list ?? []).filter((i) => i.handled_at).length;
  const shown = (list ?? []).filter((i) => all || !i.handled_at);
  return (
    <Section title="Incidents" actions={<Button size="sm" onClick={reload}>Actualiser</Button>}>
      <Help>Un e-mail en échec se relance ici. Un événement de paiement en erreur est renvoyé par Stripe pendant 3 jours. « Traité » retire la ligne de la liste sans rien effacer.</Help>
      {done > 0 && <Checkbox label={`Afficher les incidents traités (${done})`} checked={all} onChange={setAll} />}
      {!list ? <p className="muted">Chargement…</p> : shown.length === 0 ? <EmptyState title="Aucun incident">E-mails en échec, tâches serveur en erreur et événements Stripe non traités apparaîtront ici.</EmptyState> : (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Date</th><th>Type</th><th>État</th><th>Détail</th><th /></tr></thead>
          <tbody>{shown.map((i, n) => <tr key={i.ref ?? n}><td>{dateTime(i.at)}</td><td>{INCIDENT_KINDS[i.kind]}</td><td>{i.handled_at ? `Traité le ${date(i.handled_at)}` : i.status === 'a_envoyer' ? 'nouvel essai automatique' : i.status}</td><td className="wrap">{i.detail}</td><td>{actions(i)}</td></tr>)}</tbody>
        </table></div>
      )}
      {dialog}
    </Section>
  );
}

const TODO_KINDS: Record<AdminTodo['kind'], string> = { dossier: 'Dossier SCI', message: 'Message', bilan: 'Bilan', prospect: 'Prospect', incident: 'Incident', marche: 'Données de marché' };
const TODO_CTA: Record<AdminTodo['kind'], string> = { dossier: 'Ouvrir le dossier', message: 'Répondre', bilan: 'Voir l’achat', prospect: 'Voir la fiche', incident: 'Voir le détail', marche: 'Mettre à jour' };

/** À traiter : ce qui attend une action, toutes rubriques confondues. */
function Inbox({ run, api, open }: { run: Run; api: Api; open: (t: AdminTodo) => void }) {
  const { repo } = useStore();
  const [d, reload] = useLoad(useCallback(async () => {
    // une source en panne n'empêche pas d'afficher les autres : elle est nommée en haut de la liste
    const failed: string[] = [];
    const safe = async <T,>(label: string, p: Promise<T>, empty: T): Promise<T> => p.catch(() => { failed.push(label); return empty; });
    const [leads, dossiers, purchases, incidents, users, loan, caps] = await Promise.all([
      safe('prospects', api.leads(), [] as Lead[]), safe('dossiers SCI', repo.platform.sciDossiers.list(), [] as SciDossierRow[]), safe('achats', api.purchases(), [] as Purchase[]),
      safe('incidents', api.incidents(), [] as Incident[]), safe('comptes', api.users(), [] as AdminUser[]), safe('données de marché', repo.platform.market.loanData(), null), safe('plafonds de loyer', repo.platform.market.admin.caps(), []),
    ]);
    return { leads, dossiers, purchases, incidents, users, market: loan ? { usury: loan.usury, benchmarks: loan.benchmarks, caps } : null, failed };
  }, [api, repo]), run);
  const { actions, dialog } = useIncidentActions(run, api, reload);
  const todos = useMemo(() => (d ? adminTodos({ ...d, emailOf: (id) => d.users.find((u) => u.user_id === id)?.email ?? null }, todayParis()) : null), [d]);
  if (!d || !todos) return <Section title="À traiter"><p className="muted">Chargement…</p></Section>;
  const waiting = d.dossiers.filter((r) => r.status === 'depose').length;
  return (
    <Section title={todos.length ? `À traiter (${todos.length})` : 'À traiter'} actions={<Button size="sm" onClick={reload}>Actualiser</Button>}>
      {d.failed.length > 0 && <p className="note note-warn" role="alert">Lecture impossible : {d.failed.join(', ')}. La liste peut être incomplète.</p>}
      {todos.length === 0 ? <EmptyState title="Rien à traiter">Demandes du site, dossiers SCI, bilans payés, incidents et données de marché à mettre à jour apparaissent ici.</EmptyState> : (
        <ul className="home-list admin-todo">
          {todos.map((t) => (
            <li key={t.key}>
              <div><strong>{t.title}</strong><span className="muted"><Pill tone={t.urgent ? 'warn' : 'neutral'}>{TODO_KINDS[t.kind]}</Pill> {t.kind === 'marche' ? '' : `${date(t.at)} · `}{t.detail}</span></div>
              <div className="row">
                {t.incident && actions(t.incident)}
                {t.kind === 'prospect' && <Button size="sm" variant="ghost" onClick={async () => {
                  const l = d.leads.find((x) => x.id === t.ref)!;
                  if (await run(() => api.saveLead(l.id, { name: l.name, email: l.email, phone: l.phone, source: l.source, status: 'spam', notes: l.notes, next_follow_up: null }), 'Prospect classé indésirable.') !== null) reload();
                }}>Indésirable</Button>}
                <Button size="sm" onClick={() => open(t)}>{TODO_CTA[t.kind]}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {waiting > 0 && <p className="muted small">{waiting} dossier{waiting > 1 ? 's' : ''} SCI déposé{waiting > 1 ? 's' : ''} au guichet unique : rien à faire tant que le greffe n’a pas répondu.</p>}
      {dialog}
    </Section>
  );
}

const PURCHASE_LABELS: Record<Purchase['kind'], string> = { creation_sci: 'Création de SCI', bilan_structuration: 'Bilan de structuration' };

function Purchases({ run, api }: { run: Run; api: Api }) {
  const [d, reload] = useLoad(useCallback(async () => { const [rows, users] = await Promise.all([api.purchases(), api.users()]); return { rows, users }; }, [api]), run);
  const { ask, dialog } = useConfirm();
  return (
    <Section title="Achats">
      <Help>Paiements uniques de l’offre société. Les abonnements se suivent dans Comptes, les frais légaux dans chaque dossier SCI.</Help>
      {!d ? <p className="muted">Chargement…</p> : d.rows.length === 0 ? <EmptyState title="Aucun achat">Les créations de SCI et les bilans de structuration payés apparaissent ici.</EmptyState> : (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Date</th><th>Compte</th><th>Achat</th><th className="num">Montant TTC</th><th>État</th><th /></tr></thead>
          <tbody>{d.rows.map((p) => (
            <tr key={p.id}>
              <td>{date(p.created_at)}</td><td>{d.users.find((u) => u.user_id === p.user_id)?.email ?? '—'}</td><td>{PURCHASE_LABELS[p.kind]}{p.note ? <span className="muted small"> ({p.note})</span> : null}</td>
              <td className="num">{money2(p.amount_cents / 100)}</td>
              <td>{p.used_at ? `${p.used_for ?? 'Utilisé'}, le ${date(p.used_at)}` : <Pill tone={p.kind === 'bilan_structuration' ? 'warn' : 'neutral'}>{p.kind === 'bilan_structuration' ? 'À rendre' : 'Pas encore utilisé'}</Pill>}</td>
              <td>{p.kind === 'bilan_structuration' && !p.used_at && <Button size="sm" onClick={async () => { if (await ask('Bilan rendu', 'À confirmer une fois le bilan envoyé au client. Aucun e-mail ne part d’ici.', 'Marquer rendu') && (await run(() => api.purchaseDone(p.id), 'Bilan marqué rendu.')) !== null) reload(); }}>Marquer rendu</Button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {dialog}
    </Section>
  );
}

/** Échéance de chaque donnée de marché, en haut de l'onglet. */
function MarketDates({ run }: { run: Run }) {
  const { repo } = useStore();
  const [rows] = useLoad(useCallback(async () => {
    const [loan, caps] = await Promise.all([repo.platform.market.loanData(), repo.platform.market.admin.caps()]);
    return loan ? marketDue({ usury: loan.usury, benchmarks: loan.benchmarks, caps }, todayParis()) : [];
  }, [repo]), run);
  if (!rows?.length) return null;
  return <ul className="market-dates">{rows.map((m) => <li key={m.label}><Pill tone={m.late ? 'bad' : m.due ? 'warn' : 'ok'}>{m.late ? 'Périmé' : m.due ? 'Bientôt' : 'À jour'}</Pill> {m.label} : à mettre à jour avant le {date(m.before)}</li>)}</ul>;
}

function Journal({ run, api }: { run: Run; api: Api }) {
  const [audit] = useLoad(useCallback(() => api.audit(), [api]), run);
  const [events] = useLoad(useCallback(() => api.stripeEvents(), [api]), run);
  return (
    <>
      <Section title="Actions d’administration et accès support">
        {!audit?.length ? <p className="muted">Aucune action enregistrée.</p> : (
          <div className="dt-scroll"><table className="dt-table compact">
            <thead><tr><th>Date</th><th>Action</th><th>Détails</th></tr></thead>
            <tbody>{audit.map((a: AuditEntry) => <tr key={a.id}><td>{dateTime(a.at)}</td><td>{a.action.replaceAll('_', ' ')}</td><td className="wrap"><code>{JSON.stringify(a.details)}</code></td></tr>)}</tbody>
          </table></div>
        )}
      </Section>
      <Section title="Événements Stripe reçus">
        {!events?.length ? <p className="muted">Aucun événement reçu (webhook non configuré ou aucun paiement).</p> : (
          <div className="dt-scroll"><table className="dt-table compact">
            <thead><tr><th>Reçu le</th><th>Type</th><th>Traitement</th><th>Erreur</th></tr></thead>
            <tbody>{events.map((e: StripeEventRow) => <tr key={e.id}><td>{dateTime(e.received_at)}</td><td>{e.type}</td><td>{e.status}</td><td>{e.error ?? ''}</td></tr>)}</tbody>
          </table></div>
        )}
      </Section>
    </>
  );
}

const EMPTY_LEAD: LeadInput = { name: '', email: null, phone: null, source: null, status: 'nouveau', notes: null, next_follow_up: null };

function Leads({ run, api }: { run: Run; api: Api }) {
  const [list, reload] = useLoad(useCallback(() => api.leads(), [api]), run);
  const [edit, setEdit] = useState<{ id: string | null; v: LeadInput } | null>(null);
  const { ask, dialog } = useConfirm();
  const today = todayParis();
  const [spam, setSpam] = useState(false);
  const spams = (list ?? []).filter(isSpamLead).length;
  const shown = (list ?? []).filter((l) => spam || !isSpamLead(l));
  return (
    <Section title="Prospects commerciaux" actions={<Button variant="primary" onClick={() => setEdit({ id: null, v: { ...EMPTY_LEAD } })}>Ajouter</Button>}>
      <Help>Personnes intéressées par Immo-Zen (salons, démonstrations, partenaires). Ces fiches sont séparées des contacts des abonnés.</Help>
      {spams > 0 && <Checkbox label={`Afficher les indésirables (${spams})`} checked={spam} onChange={setSpam} />}
      {!list ? <p className="muted">Chargement…</p> : shown.length === 0 ? <EmptyState title="Aucun prospect" /> : (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>Nom</th><th>Contact</th><th>Origine</th><th>Statut</th><th>Relance</th><th /></tr></thead>
          <tbody>{shown.map((l) => (
            <tr key={l.id}>
              <td><button type="button" className="link" onClick={() => setEdit({ id: l.id, v: { name: l.name, email: l.email, phone: l.phone, source: l.source, status: l.status, notes: l.notes, next_follow_up: l.next_follow_up } })}>{l.name}</button></td>
              <td>{[l.email, l.phone].filter(Boolean).join(' · ') || '—'}</td>
              <td>{l.source ?? '—'}</td>
              <td>{isSpamLead(l) ? 'Indésirable' : LEAD_STATUS.find(([k]) => k === l.status)?.[1]}</td>
              <td className={l.next_follow_up && l.next_follow_up <= today ? 'neg' : ''}>{date(l.next_follow_up)}</td>
              <td className="row">{!isSpamLead(l) && <Button size="sm" variant="ghost" onClick={async () => { if (await run(() => api.saveLead(l.id, { name: l.name, email: l.email, phone: l.phone, source: l.source, status: 'spam', notes: l.notes, next_follow_up: null }), 'Prospect classé indésirable.') !== null) reload(); }}>Indésirable</Button>}
                <Button size="sm" variant="ghost" onClick={async () => { if (await ask('Supprimer le prospect', `« ${l.name} » sera supprimé.`, 'Supprimer') && (await run(() => api.deleteLead(l.id), 'Prospect supprimé.')) !== null) reload(); }}>Supprimer</Button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Modal open={!!edit} title={edit?.id ? 'Modifier le prospect' : 'Nouveau prospect'} onClose={() => setEdit(null)}
        footer={<><Button onClick={() => setEdit(null)}>Annuler</Button><Button variant="primary" disabled={!edit?.v.name.trim()} onClick={async () => {
          if (!edit) return;
          if (await run(() => api.saveLead(edit.id, { ...edit.v, name: edit.v.name.trim() }), 'Prospect enregistré.') !== null) { setEdit(null); reload(); }
        }}>Enregistrer</Button></>}>
        {edit && (
          <div className="grid">
            <TextInput label="Nom" required value={edit.v.name} onChange={(v) => setEdit({ ...edit, v: { ...edit.v, name: v } })} maxLength={200} />
            <TextInput label="E-mail" type="email" value={edit.v.email} onChange={(v) => setEdit({ ...edit, v: { ...edit.v, email: v || null } })} />
            <TextInput label="Téléphone" value={edit.v.phone} onChange={(v) => setEdit({ ...edit, v: { ...edit.v, phone: v || null } })} maxLength={40} />
            <TextInput label="Origine" value={edit.v.source} onChange={(v) => setEdit({ ...edit, v: { ...edit.v, source: v || null } })} maxLength={120} />
            <Select label="Statut" value={edit.v.status} onChange={(v) => setEdit({ ...edit, v: { ...edit.v, status: v ?? 'nouveau' } })} options={LEAD_STATUS} />
            <TextInput label="Date de relance" type="date" value={edit.v.next_follow_up} onChange={(v) => setEdit({ ...edit, v: { ...edit.v, next_follow_up: v || null } })} />
            <TextArea label="Notes" value={edit.v.notes} onChange={(v) => setEdit({ ...edit, v: { ...edit.v, notes: v || null } })} rows={3} />
          </div>
        )}
      </Modal>
      {dialog}
    </Section>
  );
}

const SOURCE_LABELS: Record<string, string> = {
  'calcul-cash-flow': 'Simulateur de cash-flow', 'calcul-plafond': 'Plafond de loyer Paris', 'calcul-irl': 'Révision IRL', 'calcul-economies': 'Calculateur d’économies',
  guide: 'Guide avant achat', checklist: 'Checklist mise en location', lettre: 'Lettre mensuelle', essai: 'Création de compte',
};
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** État d'un inscrit : seules les adresses « Confirmé » peuvent recevoir conseils et offres. */
export function subscriberState(s: SiteSubscriber): 'Désinscrit' | 'Confirmé' | 'À confirmer' {
  return s.unsubscribed_at ? 'Désinscrit' : s.confirmed_at ? 'Confirmé' : 'À confirmer';
}

const SUBSCRIBER_EXPORT: ExportColumn<SiteSubscriber>[] = [
  { label: 'E-mail', value: (s) => s.email },
  { label: 'État', value: (s) => subscriberState(s) },
  { label: 'Accord conseils et offres', value: (s) => (s.marketing_consent && !s.unsubscribed_at ? 'oui' : 'non') },
  { label: 'Alerte révision IRL (mois)', value: (s) => (s.irl_alert_month ? MONTHS[s.irl_alert_month - 1] : '') },
  { label: 'Alerte plafonds Paris', value: (s) => (s.paris_alert ? 'oui' : '') },
  { label: 'Origine', value: (s) => s.sources.map((x) => SOURCE_LABELS[x] ?? x).join(', ') },
  { label: 'Séquence de bienvenue', value: (s) => `${s.welcome_step}/3` },
  { label: 'Inscrit le', value: (s) => s.created_at.slice(0, 10) },
  { label: 'Accord donné le', value: (s) => s.consent_at?.slice(0, 10) ?? '' },
  { label: 'Confirmé le', value: (s) => s.confirmed_at?.slice(0, 10) ?? '' },
  { label: 'Page', value: (s) => s.consent_page ?? '' },
  { label: 'Texte de l’accord', value: (s) => s.consent_text ?? '' },
];

function Subscribers({ run, api }: { run: Run; api: Api }) {
  const [list, reload] = useLoad(useCallback(() => api.subscribers(), [api]), run);
  const { ask, dialog } = useConfirm();
  const sendable = list?.filter((s) => s.marketing_consent && s.confirmed_at && !s.unsubscribed_at) ?? [];
  const exportCsv = (rows: SiteSubscriber[], name: string) => downloadBlob(new Blob([toCsv(SUBSCRIBER_EXPORT, rows)], { type: 'text/csv;charset=utf-8' }), name);
  return (
    <Section title={`Inscrits du site (${list?.length ?? '…'})`} actions={list && list.length > 0 ? <>
      <Button size="sm" onClick={() => exportCsv(sendable, `inscrits-a-contacter-${todayParis()}.csv`)} disabled={!sendable.length}>Exporter les adresses à contacter ({sendable.length})</Button>
      <Button size="sm" variant="ghost" onClick={() => exportCsv(list, `inscrits-tous-${todayParis()}.csv`)}>Tout exporter</Button>
    </> : undefined}>
      <Help>Adresses laissées sur le site (calculs, guide, checklist, lettre, alertes) ou à la création d’un compte, avec la case d’accord. N’envoyez conseils et offres qu’aux adresses « Confirmé » ayant donné leur accord : c’est l’export « à contacter ». Une adresse qui n’a demandé qu’un calcul ou un document n’est pas conservée ici. Après confirmation, la séquence de bienvenue part toute seule : un e-mail à la confirmation, un à J+4 (coût d’une agence), un à J+10 (offre gratuite, sauf si l’adresse a déjà un compte). Supprimez une fiche sur simple demande de la personne.</Help>
      {!list ? <p className="muted">Chargement…</p> : list.length === 0 ? <EmptyState title="Aucun inscrit pour l’instant" /> : (
        <div className="dt-scroll"><table className="dt-table compact">
          <thead><tr><th>E-mail</th><th>État</th><th>Accord</th><th>Bienvenue</th><th>Alertes</th><th>Origine</th><th>Inscrit le</th><th /></tr></thead>
          <tbody>{list.map((s) => {
            const state = subscriberState(s);
            return (
              <tr key={s.id}>
                <td>{s.email}</td>
                <td><Pill tone={state === 'Confirmé' ? 'ok' : state === 'Désinscrit' ? 'bad' : 'warn'}>{state}</Pill></td>
                <td>{s.marketing_consent && !s.unsubscribed_at ? 'Oui' : 'Non'}</td>
                <td>{s.welcome_step ? `${s.welcome_step}/3` : '—'}</td>
                <td>{[s.irl_alert_month ? `IRL en ${MONTHS[s.irl_alert_month - 1]}` : null, s.paris_alert ? 'Plafonds Paris' : null].filter(Boolean).join(', ') || '—'}</td>
                <td>{s.sources.map((x) => SOURCE_LABELS[x] ?? x).join(', ')}</td>
                <td>{date(s.created_at.slice(0, 10))}</td>
                <td><Button size="sm" variant="ghost" onClick={async () => { if (await ask('Supprimer l’inscrit', `L’adresse ${s.email} et la preuve de son accord seront supprimées.`, 'Supprimer') && (await run(() => api.deleteSubscriber(s.id), 'Inscrit supprimé.')) !== null) reload(); }}>Supprimer</Button></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {dialog}
    </Section>
  );
}
