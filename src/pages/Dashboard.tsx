import { useMemo, useState, type ReactNode } from 'react';
import { usePlan, useStore } from '../data/store.tsx';
import type { PropertyStatus } from '../data/types.ts';
import { money, todayParis } from '../domain/format.ts';
import { STATUS_LABELS, statusTone } from '../domain/labels.ts';
import { isOwned, isRental, metrics, ownedCashflow } from '../domain/property.ts';
import { monthLabel, propertyRentalSummary } from '../domain/rental.ts';
import { homeActions, homeTitle } from '../domain/home.ts';
import { ledgerRows, ledgerSettings, ledgerTodo } from '../domain/ledger.ts';
import { Button, PageHeader, Section } from '../ui/components.tsx';
import { PaymentDialog } from './rental/common.tsx';
import { patrimonyLines, patrimonyTotals } from '../domain/patrimony.ts';
import { missingFields } from '../domain/personalInfo.ts';
import { href, navigate } from '../ui/router.ts';
import { CashChart, cashByMonth } from '../ui/CashChart.tsx';
import { ReviewPrompt } from '../ui/ReviewPrompt.tsx';
import { householdLmnp } from '../domain/entities.ts';

const PIPELINE: PropertyStatus[] = ['repere', 'a_contacter', 'informations_demandees', 'visite_a_programmer', 'visite_programmee', 'visite', 'offre_envisagee', 'offre_transmise', 'negociation', 'offre_acceptee', 'sous_compromis'];

type Profile = 'prospection' | 'proprietaire' | 'declaration' | 'societe';
/** Profils proposés à l'arrivée : premières étapes et premier écran adaptés. */
const PROFILES: [Profile, string, string, string, string][] = [
  ['prospection', 'Je cherche mon premier investissement', 'Repérer des annonces, estimer le prix, simuler la rentabilité, préparer le dossier banque.', '/bien/nouveau', 'Ajouter une annonce'],
  ['proprietaire', 'J’ai déjà des biens en location', 'Baux, loyers et quittances, dépenses, cash-flow réel de chaque bien.', '/bien/nouveau?mode=owned', 'Ajouter un bien détenu'],
  ['societe', 'J’investis en société ou j’ai plusieurs biens', 'LMNP, SCI à l’IS ou holding : comparer avant d’acheter, suivre vos sociétés, associés et déclarations.', '/structures', 'Comparer les structures'],
  ['declaration', 'Je viens surtout pour ma déclaration', 'Revenus fonciers ou LMNP : les cases à remplir, calculées depuis vos loyers et dépenses.', '/bien/nouveau?mode=owned', 'Ajouter mes biens'],
];

export function DashboardPage() {
  const { data, simulatorDefaults, saveSettings } = useStore();
  const consolidated = usePlan().features.consolidated;
  const today = todayParis();

  const v = useMemo(() => {
    const prospects = data.properties.filter((p) => !isOwned(p) && PIPELINE.includes(p.status));
    const owned = data.properties.filter(isRental); // résidences hors tableau de bord locatif
    const counts = PIPELINE.map((s) => [s, prospects.filter((p) => p.status === s).length] as const).filter(([, n]) => n > 0);
    const followUps = data.properties.filter((p) => p.follow_up_date && p.follow_up_date <= today && p.status !== 'archive' && !isOwned(p))
      .sort((a, b) => a.follow_up_date!.localeCompare(b.follow_up_date!));
    const contactFollow = data.contacts.filter((c) => !c.archived_at && c.next_follow_up && c.next_follow_up <= today);
    // Cash-flow prévisionnel : loyer charges comprises − charges annuelles / 12 − crédit, par bien détenu
    const rental = { leases: data.leases, leaseTenants: data.leaseTenants, tenants: data.tenants, charges: data.charges, payments: data.payments, allocations: data.allocations, expenses: data.expenses };
    const flows = owned.map((p) => {
      const rs = propertyRentalSummary(p.id, Number(today.slice(0, 4)), today, rental);
      return { p, rs, cf: ownedCashflow(p, rs.activeLeases, metrics(p, data.scenarios, simulatorDefaults).result, today) };
    });
    const known = flows.filter((f) => f.cf);
    const ownedCash = Math.round(known.reduce((a, f) => a + f.cf!.monthly, 0) * 100) / 100;
    const ownedRent = flows.reduce((a, f) => a + (f.rs.activeLeases.length ? f.rs.activeLeases.reduce((x, l) => x + l.rent_hc, 0) : f.p.estimated_rent ?? 0), 0);
    const cashUnknown = owned.length - known.length;
    const offers = prospects.filter((p) => ['offre_transmise', 'negociation', 'offre_acceptee', 'sous_compromis'].includes(p.status)).length;
    // mêmes chiffres que Loyers et paiements
    const settings = ledgerSettings(data.settings?.rental_settings);
    const rows = ledgerRows(data, settings, today);
    const todo = ledgerTodo(rows, data.allocations, data.receipts, settings);
    const month = rows.filter((r) => r.month === today.slice(0, 7));
    const monthDue = Math.round(month.reduce((a, r) => a + r.due, 0) * 100) / 100;
    const monthPaid = Math.round(month.reduce((a, r) => a + r.allocated, 0) * 100) / 100;
    const actions = homeActions(data, today, settings);
    const drafts = data.reminders.filter((r) => r.status === 'brouillon');
    const y = today.slice(0, 4);
    const received = data.payments.filter((p) => p.paid_on.startsWith(y)).reduce((a, p) => a + p.amount, 0);
    const expensesToPay = data.expenses.filter((e) => e.payment_status === 'a_payer');
    return { actions, monthDue, monthPaid, cashUnknown, prospects, owned, counts, followUps, contactFollow, ownedCash, ownedRent, offers, unpaidMonths: todo.unpaid.length, unpaidSum: todo.unpaidSum, toReceipt: todo.toReceipt.length, drafts, received, expensesToPay };
  }, [data, today, simulatorDefaults]);

  const max = Math.max(1, ...v.counts.map(([, n]) => n));
  const [allTodo, setAllTodo] = useState(false);
  const [showFigures, setShowFigures] = useState(() => { try { return localStorage.getItem('immozen:accueil-chiffres') === '1'; } catch { return false; } });
  const toggleFigures = () => {
    const open = !showFigures;
    setShowFigures(open);
    try { localStorage.setItem('immozen:accueil-chiffres', open ? '1' : '0'); } catch { /* facultatif */ }
  };
  const [pay, setPay] = useState<{ leaseId: string; month: string } | null>(null);
  const patrimony = useMemo(() => { const lines = patrimonyLines(data.properties, today); return lines.length ? patrimonyTotals(lines) : null; }, [data.properties, today]);
  const savings = data.settings?.personal_info?.savings ?? null;
  const cash = useMemo(() => cashByMonth(data.payments, data.expenses, today), [data.payments, data.expenses, today]);
  const hasCash = cash.some((m) => m.received || m.spent);
  const [hideStart, setHideStart] = useState(() => { try { return localStorage.getItem('immozen:demarrage-masque') === '1'; } catch { return false; } });
  const prefs = (data.settings?.ui_prefs ?? {}) as Record<string, unknown>;
  const profile = (['prospection', 'proprietaire', 'declaration', 'societe'] as const).find((x) => x === prefs.profil) ?? null;
  const chooseProfile = async (p: Profile, to: string) => { await saveSettings({ ui_prefs: { ...prefs, profil: p } }); navigate(to); };
  const prospectSteps: [boolean, string, string][] = [
    [v.prospects.length > 0, 'Ajouter un projet d’achat (annonce, prix, loyer)', '/bien/nouveau'],
    [data.scenarios.some((sc) => v.prospects.some((p) => p.id === sc.property_id)), 'Lancer la simulation de rentabilité', v.prospects[0] ? `/bien/${v.prospects[0].id}/modifier` : '/bien/nouveau'],
    [v.prospects.some((p) => p.estimate_low != null), 'Estimer le prix avec les ventes DVF', v.prospects[0] ? `/bien/${v.prospects[0].id}/modifier` : '/bien/nouveau'],
    [v.prospects.some((p) => p.follow_up_date || p.visit_at), 'Programmer une relance ou une visite', '/prospection'],
    [missingFields(data.settings?.personal_info ?? {}).length === 0, 'Compléter Mon compte (dossier banque et offre d’achat pré-remplis)', '/compte'],
  ];
  const declarationSteps: [boolean, string, string][] = [
    [v.owned.length > 0, 'Ajouter vos biens détenus', '/bien/nouveau?mode=owned'],
    [v.owned.length > 0 && v.owned.every((p) => p.tax_regime), 'Choisir le régime fiscal de chaque bien', '/declaration'],
    [data.payments.length > 0 || data.leases.length > 0, 'Saisir ou importer les loyers encaissés', '/loyers'],
    [data.expenses.length > 0, 'Importer le relevé bancaire (dépenses et loyers)', '/depenses?ajout=releve'],
    [false, 'Ouvrir la déclaration et suivre les cases à remplir', '/declaration'],
  ];
  const ownerSteps: [boolean, string, string][] = [
    [v.owned.length > 0, 'Ajouter un bien détenu', '/bien/nouveau?mode=owned'],
    [data.leases.length > 0, 'Créer le bail de votre locataire', '/baux/nouveau'],
    [data.payments.length > 0 || data.expenses.length > 0, 'Importer un relevé bancaire (loyers et dépenses)', '/depenses?ajout=releve'],
    [v.owned.length > 0 && v.owned.every((p) => p.tax_regime), 'Choisir le régime fiscal de chaque bien', '/declaration'],
    [missingFields(data.settings?.personal_info ?? {}).length === 0, 'Compléter Mon compte (dossier banque et offre d’achat pré-remplis)', '/compte'],
  ];
  const societySteps: [boolean, string, string][] = [
    [data.properties.length > 0, 'Ajouter vos biens (détenus ou en projet d’achat)', '/bien/nouveau?mode=owned'],
    [data.entities.length > 0, 'Déclarer vos sociétés et indivisions, avec leurs associés', '/societes'],
    [data.properties.some((p) => p.entity_id), 'Rattacher chaque bien à sa structure', '/societes'],
    [v.prospects.length > 0, 'Comparer LMNP, SCI à l’IS et holding pour le prochain achat', '/structures'],
    [v.owned.length > 0 && v.owned.every((p) => p.tax_regime || (p.usage ?? 'locatif') !== 'locatif'), 'Vérifier le régime fiscal de chaque bien', '/declaration'],
  ];
  // étapes de démarrage selon le profil choisi à l'arrivée (sans profil : propriétaire, comme avant)
  const start = profile === 'prospection' ? prospectSteps : profile === 'declaration' ? declarationSteps : profile === 'societe' ? societySteps : ownerSteps;
  // prochaine étape : plafond LMNP du foyer atteint ou partagé entre plusieurs meublés
  const lmnp = householdLmnp(data.properties, data.entities);
  const startLeft = start.filter(([done]) => !done).length;
  const empty = data.properties.length === 0;
  // une seule chose mise en avant : la plus urgente, sinon la première étape de démarrage qui reste
  const firstStep = start.find(([done]) => !done);
  const main = v.actions[0] ?? null;
  const rest = v.actions.slice(1);
  const main3 = mainFigures();

  /** Trois chiffres au plus sur l'accueil, choisis selon ce que contient le compte ; les autres sont repliés dessous. */
  function mainFigures(): ReactNode[] {
    const out: ReactNode[] = [];
    if (data.leases.length > 0) {
      out.push(<a key="loyers" className="figure link-figure" href={href(`/loyers?mois=${today.slice(0, 7)}`)}><span className="figure-label">Loyers encaissés en {monthLabel(today).split(' ')[0]}</span><span className="figure-value">{money(v.monthPaid)}</span><span className="figure-hint">sur {money(v.monthDue)} attendus</span></a>);
    }
    if (v.owned.length > 0) {
      out.push(consolidated ? (
        <a key="cash" className="figure link-figure" href={href('/biens')}><span className="figure-label">Reste chaque mois</span>
          <span className={`figure-value ${v.owned.length === v.cashUnknown ? '' : v.ownedCash >= 0 ? 'pos' : 'neg'}`}>{v.owned.length === v.cashUnknown ? '—' : money(v.ownedCash)}</span>
          <span className="figure-hint">{v.cashUnknown ? `cash-flow ; ${v.cashUnknown} bien(s) sans loyer, charges ni crédit` : 'après charges et crédits, avant impôts'}</span></a>
      ) : (
        <a key="cash" className="figure link-figure" href={href('/abonnement')}><span className="figure-label">Cash-flow consolidé</span><span className="figure-value">—</span>
          <span className="figure-hint">à partir de la formule Patrimoine ; le cash-flow de chaque bien reste visible dans Mes biens</span></a>
      ));
    }
    if (patrimony && patrimony.value > 0) {
      out.push(<a key="net" className="figure link-figure" href={href('/biens')}><span className="figure-label">Patrimoine net</span><span className="figure-value">{money(patrimony.net)}</span><span className="figure-hint">valeur estimée moins crédits</span></a>);
    }
    if (out.length < 3 && v.prospects.length > 0) out.push(<a key="projets" className="figure link-figure" href={href('/prospection')}><span className="figure-label">Projets d’achat</span><span className="figure-value">{v.prospects.length}</span><span className="figure-hint">dont {v.offers} offre{v.offers > 1 ? 's' : ''} en cours</span></a>);
    if (out.length < 3 && v.owned.length > 0) out.push(<a key="biens" className="figure link-figure" href={href('/biens')}><span className="figure-label">Biens détenus</span><span className="figure-value">{v.owned.length}</span><span className="figure-hint">loyers estimés {money(v.ownedRent)} / mois</span></a>);
    return out;
  }

  return (
    <>
      <PageHeader title={empty ? 'Bonjour' : homeTitle(v.actions.length)} subtitle={new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' })} />
      {empty ? (
        <section className="profile-pick" aria-labelledby="profile-title">
          <h2 id="profile-title">Commencez par un premier bien</h2>
          <p className="muted">Qu’est-ce qui vous amène ? Immo-Zen adapte vos premières étapes. Vous pourrez tout utiliser ensuite.</p>
          <div className="profile-choices">
            {PROFILES.map(([p, title, text, to, cta]) => (
              <button key={p} type="button" className={`profile-choice${profile === p ? ' on' : ''}`} onClick={() => void chooseProfile(p, to)}>
                <strong>{title}</strong><span className="muted small">{text}</span><span className="profile-cta">{cta} →</span>
              </button>
            ))}
          </div>
          <p className="muted small">Vous aviez des simulations dans l’ancienne version ? Voir <a href={href('/parametres')}>Paramètres</a>.</p>
        </section>
      ) : (
        <div className="dashboard">
          <section className={`next-action${main ? '' : ' next-action-calm'}`} aria-labelledby="next-title">
            <div className="next-action-text">
              <p className="next-action-kicker">{main ? 'Prochaine action conseillée' : firstStep ? 'Pour avancer' : 'Tout est à jour'}</p>
              <h2 id="next-title">{main ? main.title : firstStep ? firstStep[1] : 'Aucun loyer en retard, aucune relance ni visite cette semaine'}</h2>
              {main && <p>{main.detail}</p>}
            </div>
            <div className="next-action-btns">
              {main ? (main.pay ? <>
                <Button className="btn-inverse" onClick={() => setPay(main.pay!)}>{main.cta}</Button>
                <Button className="btn-outline-inverse" onClick={() => navigate(main.to)}>Préparer une relance</Button>
              </> : <Button className="btn-inverse" onClick={() => navigate(main.to)}>{main.cta}</Button>)
                : firstStep && <Button className="btn-inverse" onClick={() => navigate(firstStep[2])}>Commencer</Button>}
            </div>
          </section>

          {rest.length > 0 && (
            <Section title="Ensuite" className="home-next">
              <ul className="home-list">
                {(allTodo ? rest : rest.slice(0, 3)).map((a) => (
                  <li key={a.key}>
                    <div><strong>{a.title}</strong><span className={a.late ? 'neg' : 'muted'}>{a.detail}</span></div>
                    <div className="row">
                      {a.pay && <Button size="sm" variant="ghost" onClick={() => navigate(a.to)}>Relancer</Button>}
                      <Button onClick={() => (a.pay ? setPay(a.pay) : navigate(a.to))}>{a.cta}</Button>
                    </div>
                  </li>
                ))}
              </ul>
              {rest.length > 3 && <button type="button" className="link small" aria-expanded={allTodo} onClick={() => setAllTodo((x) => !x)}>{allTodo ? 'Réduire' : `Tout voir (${v.actions.length})`}</button>}
            </Section>
          )}

          <div className="figures figures-main">{main3}</div>

          {startLeft > 0 && !hideStart && (
            <section className="start-list" aria-labelledby="start-title">
              <div className="section-head"><h2 id="start-title">Bien démarrer <span className="muted small">({start.length - startLeft}/{start.length})</span></h2>
                {profile && <button type="button" className="link small start-profile" onClick={() => void saveSettings({ ui_prefs: { ...prefs, profil: null } })} title="Revenir aux étapes générales">Profil : {PROFILES.find(([p]) => p === profile)![1]} · changer</button>}
                <button type="button" className="link small" onClick={() => { setHideStart(true); try { localStorage.setItem('immozen:demarrage-masque', '1'); } catch { /* facultatif */ } }}>Masquer</button></div>
              <div className="start-progress" role="progressbar" aria-label="Étapes faites" aria-valuemin={0} aria-valuemax={start.length} aria-valuenow={start.length - startLeft}><span style={{ width: `${((start.length - startLeft) / start.length) * 100}%` }} /></div>
              <ol>{start.map(([done, label, to]) => <li key={label} className={done ? 'done' : ''}>{done ? <span aria-label="fait">✓ {label}</span> : <a href={href(to)}>{label}</a>}</li>)}</ol>
            </section>
          )}
          {lmnp.capBinding && !data.entities.length && (
            <section className="note note-info next-step" aria-label="Prochaine étape">
              <p><strong>Prochaine étape :</strong> {lmnp.message}</p>
              <p className="small"><a href={href('/societes')}>Voir qui détient vos biens</a> · <a href={href('/structures')}>Comparer pour le prochain achat</a></p>
            </section>
          )}
          <details className="section section-collapsible home-figures" open={showFigures}>
            <summary className="section-head" onClick={(e) => { e.preventDefault(); toggleFigures(); }}><h2>Tous les chiffres et le graphique</h2></summary>
          <div className="figures">
            <a className="figure link-figure" href={href('/prospection')}><span className="figure-label">Projets d’achat</span><span className="figure-value">{v.prospects.length}</span><span className="figure-hint">dont {v.offers} offre{v.offers > 1 ? 's' : ''} en cours</span></a>
            <a className={`figure link-figure${v.followUps.length + v.contactFollow.length ? '' : ' figure-zero'}`} href={href('/prospection')}><span className="figure-label">Relances à faire</span><span className={`figure-value ${v.followUps.length ? 'neg' : ''}`}>{v.followUps.length + v.contactFollow.length}</span><span className="figure-hint">biens et contacts</span></a>
            <a className="figure link-figure" href={href('/biens')}><span className="figure-label">Biens détenus</span><span className="figure-value">{v.owned.length}</span><span className="figure-hint">loyers estimés {money(v.ownedRent)} / mois</span></a>
            {consolidated ? (
            <a className="figure link-figure" href={href('/biens')}><span className="figure-label">Cash-flow prévisionnel</span>
              <span className={`figure-value ${v.owned.length === v.cashUnknown ? '' : v.ownedCash >= 0 ? 'pos' : 'neg'}`}>{v.owned.length === v.cashUnknown ? '—' : money(v.ownedCash)}</span>
              <span className="figure-hint">{v.owned.length === 0 ? 'aucun bien détenu' : v.cashUnknown ? `par mois ; ${v.cashUnknown} bien(s) sans loyer, charges ni crédit renseignés` : 'par mois : loyers − charges − crédits, avant impôts'}</span></a>
            ) : (
            <a className="figure link-figure" href={href('/abonnement')}><span className="figure-label">Cash-flow consolidé</span>
              <span className="figure-value">—</span>
              <span className="figure-hint">à partir de la formule Patrimoine ; le cash-flow de chaque bien reste visible dans Mes biens</span></a>
            )}
          </div>

          {data.leases.length > 0 && (
            <div className="figures">
              <a className={`figure link-figure${v.unpaidMonths ? '' : ' figure-zero'}`} href={href('/loyers?afficher=a_traiter')}><span className="figure-label">Loyers impayés échus</span><span className={`figure-value ${v.unpaidMonths ? 'neg' : ''}`}>{money(v.unpaidSum)}</span><span className="figure-hint">{v.unpaidMonths} mois échu{v.unpaidMonths > 1 ? 's' : ''} à confirmer ou relancer</span></a>
              <a className={`figure link-figure${v.toReceipt ? '' : ' figure-zero'}`} href={href('/loyers?afficher=a_traiter')}><span className="figure-label">Quittances à émettre</span><span className="figure-value">{v.toReceipt}</span><span className="figure-hint">mois intégralement réglés</span></a>
              <a className={`figure link-figure${v.drafts.length ? '' : ' figure-zero'}`} href={href('/locataires')}><span className="figure-label">Relances à valider</span><span className={`figure-value ${v.drafts.length ? 'neg' : ''}`}>{v.drafts.length}</span><span className="figure-hint">rien n’est envoyé sans vous</span></a>
              <a className="figure link-figure" href={href('/loyers')}><span className="figure-label">Loyers encaissés {today.slice(0, 4)}</span><span className="figure-value">{money(v.received)}</span><span className="figure-hint">dépenses à payer : {v.expensesToPay.length}</span></a>
            </div>
          )}

          {patrimony && patrimony.value > 0 && (
            <div className="figures figures-patrimoine" aria-label="Patrimoine immobilier">
              <a className="figure link-figure" href={href('/biens')}><span className="figure-label">Valeur estimée du parc</span><span className="figure-value">{money(patrimony.value)}</span><span className="figure-hint">{patrimony.count} bien{patrimony.count > 1 ? 's' : ''} détenu{patrimony.count > 1 ? 's' : ''}, résidences comprises (prix médian)</span></a>
              <a className="figure link-figure" href={href('/biens')}><span className="figure-label">Capital restant dû</span><span className="figure-value">{money(patrimony.remaining)}</span><span className="figure-hint">{patrimony.ltv != null ? `${String(Math.round(patrimony.ltv)).replace('.', ',')} % de la valeur` : 'crédits des biens'} · {money(patrimony.monthlyLoan)} / mois</span></a>
              <a className="figure link-figure" href={href('/biens')}><span className="figure-label">Patrimoine immobilier net</span><span className={`figure-value ${patrimony.net >= 0 ? 'pos' : 'neg'}`}>{money(patrimony.net)}</span><span className="figure-hint">valeur − capital restant dû</span></a>
              <a className="figure link-figure" href={href('/compte')}><span className="figure-label">Patrimoine total</span><span className="figure-value">{savings ? money(patrimony.net + savings) : '—'}</span><span className="figure-hint">{savings ? `dont épargne ${money(savings)}` : 'ajoutez votre épargne dans Mon compte'}</span></a>
            </div>
          )}

          {hasCash && (
            <Section title="Loyers et dépenses sur 12 mois" className="dash-cash">
              <CashChart data={cash} />
            </Section>
          )}

            <Section title="Où en sont vos projets d’achat">
              {v.counts.length === 0 ? <p className="muted">Aucun bien en cours.</p> : (
                <ul className="pipeline">
                  {v.counts.map(([s, n]) => (
                    <li key={s}>
                      <a href={href(`/prospection?statut=${s}`)} title={`Voir les biens « ${STATUS_LABELS[s]} »`}>
                        <span>{STATUS_LABELS[s]}</span>
                        <span className={`bar tone-${statusTone(s)}`} style={{ width: `${(n / max) * 100}%` }} aria-hidden="true" />
                        <strong>{n}</strong>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </details>
          <ReviewPrompt />
        </div>
      )}
      <PaymentDialog open={!!pay} onClose={() => setPay(null)} leaseId={pay?.leaseId} month={pay?.month} mode="confirmation" />
    </>
  );
}
