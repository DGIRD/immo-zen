/**
 * Éléments de navigation de l'application : menu du compte (thème, installation, déconnexion), notifications
 * et barre d'onglets en bas de l'écran sur téléphone. La barre unique (chercher, ajouter, demander) est dans CommandBar.tsx.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../data/store.tsx';
import { dateTime } from '../domain/format.ts';
import { href, navigate } from './router.ts';
import { sectionOf } from './nav.ts';
import { personName } from '../domain/personalInfo.ts';

/* ---------- thème ---------- */
export type ThemeChoice = 'auto' | 'clair' | 'sombre';
const THEME_KEY = 'immozen:theme';
export function readTheme(): ThemeChoice {
  try { const v = localStorage.getItem(THEME_KEY); return v === 'clair' || v === 'sombre' ? v : 'auto'; } catch { return 'auto'; }
}
/** Applique le thème choisi (attribut data-theme sur <html>) ; « auto » suit le réglage de l'appareil. */
export function applyTheme(t: ThemeChoice) {
  const root = document.documentElement;
  if (t === 'auto') delete root.dataset.theme; else root.dataset.theme = t === 'sombre' ? 'dark' : 'light';
  const dark = t === 'sombre' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#121a19' : '#1f4a45');
}
function useTheme(): [ThemeChoice, (t: ThemeChoice) => void] {
  const [t, setT] = useState<ThemeChoice>(readTheme);
  return [t, (v) => { setT(v); try { localStorage.setItem(THEME_KEY, v); } catch { /* facultatif */ } applyTheme(v); }];
}

/* ---------- installation (application sur l'écran d'accueil) ---------- */
interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferredInstall: InstallEvent | null = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e as InstallEvent; });
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

/* ---------- menus déroulants ---------- */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    addEventListener('mousedown', click); addEventListener('keydown', key);
    return () => { removeEventListener('mousedown', click); removeEventListener('keydown', key); };
  }, [open, close]);
  return ref;
}

export function AccountMenu() {
  const { session, signOut, sync, refresh, repo, platform, data } = useStore();
  const isAdmin = !!platform?.access.is_admin;
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const [theme, setTheme] = useTheme();
  const [canInstall, setCanInstall] = useState(() => !!deferredInstall);
  useEffect(() => {
    const on = () => setCanInstall(true);
    addEventListener('beforeinstallprompt', on);
    return () => removeEventListener('beforeinstallprompt', on);
  }, []);
  const [iosHelp, setIosHelp] = useState(false);
  const email = session?.email ?? '';
  // nom du compte (Mon compte › Informations personnelles), à défaut l'adresse e-mail
  const name = personName(data.settings?.personal_info?.borrower);
  const label = name || email;
  const initial = ((name || email).trim()[0] ?? '?').toUpperCase();
  const syncLabel = { loading: 'Synchronisation…', saving: 'Enregistrement…', synced: repo.mode === 'demo' ? 'Enregistré dans ce navigateur' : 'Synchronisé', offline: 'Hors connexion', error: 'Erreur de synchronisation' }[sync.state];
  const go = (to: string) => { setOpen(false); navigate(to); };
  return (
    <div className="menu account-menu" ref={ref}>
      <button type="button" className="account-toggle" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={`Mon compte, contacts, paramètres (${email})`}>
        <span className={`avatar sync-${sync.state}`} aria-hidden="true">{initial}</span>
        <span className="account-email">{label}</span><span className="account-caret" aria-hidden="true">▾</span>
        <span className="sr-only">Mon compte</span>
      </button>
      {open && (
        <div className="menu-list account-list" role="menu">
          <div className="account-head"><strong>{label}</strong>{name && <span className="muted small">{email}</span>}
            <button type="button" className={`sync sync-${sync.state}`} onClick={() => void refresh()} title={sync.lastSync ? `Dernière synchronisation ${dateTime(sync.lastSync)}. Cliquer pour resynchroniser.` : 'Cliquer pour resynchroniser.'}>
              <span className="sync-dot" aria-hidden="true" /><span>{syncLabel}</span>
            </button>
          </div>
          <button type="button" role="menuitem" onClick={() => go('/compte')}>Mon compte</button>
          <button type="button" role="menuitem" onClick={() => go('/abonnement')}>Abonnement</button>
          <button type="button" role="menuitem" onClick={() => go('/contacts')}>Contacts</button>
          <button type="button" role="menuitem" onClick={() => go('/parametres')}>Paramètres</button>
          {isAdmin && <button type="button" role="menuitem" onClick={() => go('/admin')}>Administration</button>}
          <div className="account-theme" role="group" aria-label="Thème">
            <span className="muted small">Thème</span>
            <span className="period-toggle">
              {([['auto', 'Auto'], ['clair', 'Clair'], ['sombre', 'Sombre']] as [ThemeChoice, string][]).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={theme === k} className={theme === k ? 'on' : ''} onClick={() => setTheme(k)}>{l}</button>
              ))}
            </span>
          </div>
          {!standalone() && (canInstall || isIos()) && (
            <button type="button" role="menuitem" onClick={async () => {
              if (deferredInstall) { await deferredInstall.prompt(); deferredInstall = null; setCanInstall(false); setOpen(false); } else setIosHelp((x) => !x);
            }}>Installer l’application</button>
          )}
          {iosHelp && <p className="muted small account-ios">Sur iPhone : touchez le bouton Partager de Safari, puis « Sur l’écran d’accueil ».</p>}
          <button type="button" role="menuitem" className="account-signout" onClick={() => { setOpen(false); void signOut(); }}>Déconnexion</button>
        </div>
      )}
    </div>
  );
}

/* ---------- historique des notifications ---------- */
/** Cloche : les notifications récentes restent consultables après leur disparition (conservées sur cet appareil, effacées à la déconnexion). */
export function HistoryMenu() {
  const { history, historyUnread, markHistorySeen, clearHistory } = useStore();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div className="menu history-menu" ref={ref}>
      <button type="button" className="icon-btn history-toggle" aria-haspopup="true" aria-expanded={open}
        aria-label={`Historique des notifications${historyUnread ? ` (${historyUnread} nouvelle${historyUnread > 1 ? 's' : ''})` : ''}`}
        onClick={() => { setOpen(!open); if (!open) markHistorySeen(); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" /></svg>
        {historyUnread > 0 && <span className="history-badge" aria-hidden="true">{historyUnread > 9 ? '9+' : historyUnread}</span>}
      </button>
      {open && (
        <div className="menu-list history-list" role="dialog" aria-label="Historique des notifications">
          <div className="history-head"><strong>Notifications</strong>{history.length > 0 && <button type="button" className="link small" onClick={clearHistory}>Effacer</button>}</div>
          {history.length === 0 ? <p className="muted small">Aucune notification récente.</p> : (
            <ul>{history.map((h) => (
              <li key={h.id} className={`history-item history-${h.tone}`}><span className="muted small">{dateTime(h.at)}</span><span>{h.message}</span></li>
            ))}</ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- barre d'onglets (téléphone) ---------- */
/** Barre du bas (téléphone) : les menus, rubrique active d'après la page. */
const TABS: [string, string, string, ReactNode][] = [
  ['accueil', 'Accueil', '/', <path key="h" d="M4 11 12 4l8 7M6 9.5V20h12V9.5" />],
  ['biens', 'Mes biens', '/biens', <path key="b" d="M4 20V9l8-5 8 5v11M9 20v-6h6v6" />],
  ['locataires', 'Locataires', '/locataires', <path key="l" d="M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.3 3.3 0 0 1 0 6.3M18 14.2a6 6 0 0 1 3.5 5.8" />],
  ['loyers', 'Loyers', '/loyers', <path key="c" d="M4 7h16v10H4zM4 10h16M8 14h3" />],
  ['impots', 'Impôts', '/declaration', <path key="d" d="M7 4h10v16l-2.5-1.5L12 20l-2.5-1.5L7 20zM9.5 9h5M9.5 12.5h5" />],
];
/** Icône de chaque menu, partagée par le menu latéral et la barre du bas. */
export const SECTION_ICONS: Record<string, ReactNode> = {
  ...Object.fromEntries(TABS.map(([key, , , icon]) => [key, icon])),
  gestion: <path key="g" d="M14.5 4a5.5 5.5 0 1 1-4.9 8L4 17.6V20h3v-2h2v-2h2l1.1-1.1A5.5 5.5 0 0 1 14.5 4zM16 8.5h.01" />,
};
export function SectionIcon({ section }: { section: string }) {
  const icon = SECTION_ICONS[section];
  return icon ? <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true">{icon}</svg> : null;
}
export function BottomTabs({ active, onAdd }: { active: string; onAdd: () => void }) {
  const section = sectionOf(active);
  const tab = ([key, label, to, icon]: (typeof TABS)[number]) => (
    <a key={key} href={href(to)} className={section === key ? 'on' : ''} aria-current={section === key ? 'page' : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{icon}</svg><span>{label}</span>
    </a>
  );
  return (
    <nav className="bottom-tabs" aria-label="Navigation rapide">
      {TABS.slice(0, 3).map(tab)}
      <div className="bottom-add">
        <button type="button" aria-haspopup="dialog" onClick={onAdd} aria-label="Nouveau"><span aria-hidden="true">+</span></button>
      </div>
      {TABS.slice(3).map(tab)}
    </nav>
  );
}
