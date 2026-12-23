import { NewsletterPrompt } from './NewsletterPrompt.tsx';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../data/store.tsx';
import { Button, Help, Modal, SectionTabsSlot } from './components.tsx';
import { href, useRoute } from './router.ts';
import { AssistantPanel, suggestions, type Asked } from './Assistant.tsx';
import { CommandBar, CommandDialog } from './CommandBar.tsx';
import { demoReply } from '../data/platform.ts';
import { AccountMenu, BottomTabs, HistoryMenu, SectionIcon } from './Shell.tsx';
import { NAV, SECTIONS, sectionOf } from './nav.ts';
export { NAV, type NavItem } from './nav.ts';

/** Onglets du menu courant et, sous l'onglet actif, les pages qui lui sont rattachées (Sociétés, Documents). */
function SectionTabs({ active }: { active: string }) {
  // téléphone : l'onglet actif est amené à l'écran quand la barre défile
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = bar.current?.querySelector<HTMLElement>('a.active');
    if (!bar.current || !on) return;
    const box = bar.current.getBoundingClientRect(), tab = on.getBoundingClientRect();
    bar.current.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2;
  }, [active]);
  const current = NAV.find((n) => n.key === active);
  if (!current?.section) return null;
  const pages = NAV.filter((n) => n.section === current.section && !n.parent);
  const tab = current.parent ?? current.key;
  const attached = NAV.filter((n) => n.parent === tab);
  if (pages.length < 2) return null;
  return (
    <>
      <nav ref={bar} className="section-tabs tabs" aria-label="Rubriques">
        {pages.map((n) => (
          <a key={n.key} href={href(n.path)} className={tab === n.key ? 'active' : ''} aria-current={active === n.key ? 'page' : undefined}>{n.label}</a>
        ))}
      </nav>
      {attached.length > 0 && (
        <nav className="sub-tabs" aria-label="Dans cette rubrique">
          {[NAV.find((n) => n.key === tab)!, ...attached].map((n) => (
            <a key={n.key} href={href(n.path)} className={active === n.key ? 'active' : ''} aria-current={active === n.key ? 'page' : undefined}>{n.parent ? n.label : `Mes ${n.label.toLowerCase()}`}</a>
          ))}
        </nav>
      )}
    </>
  );
}

export function Layout({ active, children }: { active: string; children: ReactNode }) {
  const { repo, toasts, dismissToast, conflict, sync, data, platform, portal } = useStore();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [active]);
  // tiroir du menu (téléphone) : il commence sous l'en-tête, bandeaux compris
  const [navTop, setNavTop] = useState<number | null>(null);
  useEffect(() => { if (open) setNavTop(Math.max(0, document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0)); }, [open]);
  // sous-onglets sur les pages de premier niveau seulement (pas sur la fiche d'un bien ni sur un formulaire)
  const route = useRoute();
  const topLevel = NAV.some((n) => n.path === `/${route.path.join('/')}`);

  // barre unique : ouverte avec le curseur dans le champ, ou sur la liste (bouton « + » du téléphone) ; elle passe les demandes à l'assistant
  const [bar, setBar] = useState<'saisie' | 'liste' | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const openBar = useCallback(() => setBar('saisie'), []);
  const closeBar = useCallback(() => setBar(null), []);
  const closeAssistant = useCallback(() => setAsked(null), []);
  const requests = useMemo(() => suggestions(active, repo.mode !== 'demo' || !!demoReply()).slice(0, 3), [active, repo.mode, bar]);

  return (
    <div className="shell">
      {repo.mode === 'demo' && (
        <div className="demo-banner" role="status" title="Les données restent dans ce navigateur, sans sauvegarde en ligne. Aucun e-mail ni paiement n’est envoyé.">
          <strong>Mode démonstration</strong><span className="demo-detail"> : données gardées dans ce navigateur, aucun e-mail ni paiement envoyé.</span>
        </div>
      )}
      {sync.state === 'offline' && <div className="offline-banner" role="status">{sync.message ?? 'Hors connexion.'}</div>}
      {data.missingTables.length > 0 && (
        <div className="offline-banner" role="alert">
          Mise à jour de la base requise : la gestion locative n’est pas encore installée dans Supabase. Exécutez la migration SQL du lot 2 (voir la documentation).
        </div>
      )}

      {platform && !platform.access.has_access && (
        <div className="offline-banner" role="alert">
          Votre accès est en consultation seule (abonnement terminé ou absent) : vos données restent consultables et exportables.{' '}
          <a href={href('/abonnement')}>Voir mon abonnement</a>
        </div>
      )}

      {/* clavier : aller directement au contenu (bouton, car le lien « #contenu » changerait de page avec le routage par ancre) */}
      <button type="button" className="skip-link" onClick={() => document.getElementById('contenu')?.focus()}>Aller au contenu</button>
      <header className="topbar">
        <button type="button" className="icon-btn nav-toggle" aria-expanded={open} aria-controls="main-nav" onClick={() => setOpen(!open)}>
          <span aria-hidden="true">☰</span><span className="sr-only">Menu</span>
        </button>
        <a href={href('/')} className="brand" title="Accueil">
          <svg viewBox="0 0 32 32" aria-hidden="true" className="brand-mark"><path d="M4 17 16 6l12 11" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/><path d="M9 26h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"/><circle cx="16" cy="19" r="2.4" fill="currentColor"/></svg>
          <span>Immo-Zen</span>
        </a>
        <CommandBar onOpen={openBar} />
        <div className="topbar-right">
          <HistoryMenu />
          <AccountMenu />
        </div>
      </header>

      <div className="body">
        <nav id="main-nav" className={`sidenav${open ? ' open' : ''}`} aria-label="Navigation principale" style={open && navTop !== null ? { top: navTop, height: `calc(100dvh - ${navTop}px)` } : undefined}>
          <div className="nav-group">
            <ul>
              {SECTIONS
                .filter((x) => !x.adminOnly || platform?.access.is_admin).map((x) => {
                const on = sectionOf(active) === x.key;
                return (
                  <li key={x.key}>
                    <a href={href(x.path)} className={on ? 'active' : ''} aria-current={on ? 'page' : undefined}><SectionIcon section={x.key} /><span>{x.label}</span></a>
                  </li>
                );
              })}
              {!!portal?.accounts.length && <li><a href={href('/espace-locataire')}><span>Mon espace locataire</span></a></li>}
            </ul>
          </div>
          {/* téléphone : la barre du bas porte déjà les menus ; le tiroir donne accès aux autres pages */}
          <div className="nav-group nav-mobile-only">
            <ul>
              {NAV.filter((n) => n.section && (n.section === 'gestion' || !SECTIONS.some((x) => x.path === n.path)) && (!n.adminOnly || platform?.access.is_admin)).map((n) => (
                <li key={n.key}><a href={href(n.path)} className={active === n.key ? 'active' : ''}><span>{n.label}</span></a></li>
              ))}
            </ul>
          </div>
          <p className="tagline">Prospectez, investissez et gérez vos locations sereinement.</p>
        </nav>
        <main className="content" id="contenu" tabIndex={-1}><NewsletterPrompt /><SectionTabsSlot.Provider value={topLevel ? <SectionTabs active={active} /> : null}>{children}</SectionTabsSlot.Provider></main>
      </div>
      <BottomTabs active={active} onAdd={() => setBar('liste')} />
      {bar && <CommandDialog focus={bar === 'saisie'} requests={requests} onClose={closeBar} onAsk={(text) => setAsked((a) => ({ n: (a?.n ?? 0) + 1, text }))} />}
      {asked && <AssistantPanel page={active} asked={asked} onClose={closeAssistant} />}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`} role={t.tone === 'error' ? 'alert' : 'status'}>
            <span>{t.message}</span>
            {t.action && <button type="button" className="toast-action" onClick={() => { dismissToast(t.id); t.action!.run(); }}>{t.action.label}</button>}
            <button type="button" className="icon-btn" aria-label="Fermer" onClick={() => dismissToast(t.id)}>×</button>
          </div>
        ))}
      </div>

      <Modal open={!!conflict} title="Modification concurrente" onClose={() => conflict?.resolve('reload')}
        footer={<>
          <Button onClick={() => conflict?.resolve('reload')}>Recharger la version enregistrée</Button>
          <Button variant="danger" onClick={() => conflict?.resolve('overwrite')}>Remplacer par mes modifications</Button>
        </>}>
        <p>{conflict?.label} a été modifié depuis un autre appareil ou un autre onglet après son ouverture ici.</p>
        <p className="muted small">Rien n’a été écrasé. Choisissez de recharger la version enregistrée (vos modifications sont abandonnées) ou de la remplacer par la vôtre.</p>
      </Modal>
    </div>
  );
}
