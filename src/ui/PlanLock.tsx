import type { ReactNode } from 'react';
import { href } from './router.ts';
import { isAndroidApp } from '../domain/androidApp.ts';

/** Fonction non incluse dans la formule du compte : explication et lien vers « Mon compte › Abonnement ». */
export function PlanLock({ title, children, compact = false }: { title: string; children: ReactNode; compact?: boolean }) {
  return (
    <div className="locked" role="note">
      <h3>{title}</h3>
      <p className={compact ? 'small' : undefined}>{children}</p>
      {isAndroidApp()
        ? <p className="muted small">L’abonnement ne se gère pas dans l’application Android.</p>
        : <a className="btn btn-primary btn-sm" href={href('/abonnement')}>Voir les formules</a>}
    </div>
  );
}
