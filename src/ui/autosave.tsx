/**
 * Enregistrement automatique des formulaires : après une courte pause de saisie (1,2 s), si le formulaire est modifié
 * et valide, il est enregistré sans clic. Les modifications en attente partent aussi quand on quitte l'écran.
 */
import { useEffect, useRef, useState } from 'react';
const timeHM = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

export type AutosaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'invalid' | 'error';

export function useAutosave(o: {
  /** Formulaire modifié par rapport à la version enregistrée. */
  dirty: boolean;
  /** Formulaire complet et valide (sinon : rien n'est enregistré, l'état l'indique). */
  ready: boolean;
  /** Empreinte de la saisie : chaque changement relance le délai. */
  snapshot: unknown;
  /** Enregistrement silencieux ; renvoie false en cas d'échec. */
  save: () => Promise<boolean | void>;
  delay?: number;
  disabled?: boolean;
}): { state: AutosaveState; savedAt: Date | null } {
  const [state, setState] = useState<AutosaveState>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const saveRef = useRef(o.save); saveRef.current = o.save;
  const pending = useRef(false);
  const running = useRef<Promise<unknown> | null>(null);
  const key = JSON.stringify(o.snapshot ?? null);

  const run = async () => {
    if (running.current) { await running.current.catch(() => undefined); }
    pending.current = false;
    setState('saving');
    const p = saveRef.current();
    running.current = p;
    try {
      const ok = await p;
      if (ok === false) setState('error');
      else { setState('saved'); setSavedAt(new Date()); }
    } catch { setState('error'); }
    finally { running.current = null; }
  };

  const wasDirty = useRef(o.dirty);
  useEffect(() => {
    if (o.disabled) return;
    const was = wasDirty.current; wasDirty.current = o.dirty;
    if (!o.dirty) {
      pending.current = false;
      // modifications enregistrées par le bouton (ou annulées) : l'état le dit
      if (was && state !== 'saving') { setState('saved'); setSavedAt(new Date()); }
      else if (state === 'pending' || state === 'invalid') setState(savedAt ? 'saved' : 'idle');
      return;
    }
    if (!o.ready) { pending.current = false; setState('invalid'); return; }
    pending.current = true;
    setState('pending');
    const t = setTimeout(() => { if (pending.current) void run(); }, o.delay ?? 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, o.dirty, o.ready, o.disabled]);

  // en quittant l'écran ou l'onglet : enregistrer ce qui attend encore
  useEffect(() => {
    const flush = () => { if (pending.current) { pending.current = false; void saveRef.current(); } };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => { removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', onHide); flush(); };
  }, []);

  return { state, savedAt };
}

/** Indication discrète de l'enregistrement automatique (à côté du titre ou des actions). */
export function AutosaveStatus({ state, savedAt, invalidText = 'Complétez les champs signalés pour enregistrer' }: { state: AutosaveState; savedAt: Date | null; invalidText?: string }) {
  const text = {
    idle: 'Enregistrement automatique : aucune action nécessaire',
    pending: 'Modifications en cours…',
    saving: 'Enregistrement…',
    saved: savedAt ? `Enregistré à ${timeHM(savedAt)}` : 'Enregistré',
    invalid: invalidText,
    error: 'Échec de l’enregistrement : vérifiez les champs ou la connexion',
  }[state];
  return <span className={`autosave autosave-${state}`} role="status" aria-live="polite"><span className="autosave-dot" aria-hidden="true" />{text}</span>;
}

/**
 * Enchaîne les enregistrements d'un formulaire (automatique puis clic, ou l'inverse) : jamais deux en même temps,
 * pour ne pas créer deux fois le même élément.
 */
export function useSerial() {
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const busy = useRef(false);
  return <T,>(fn: () => Promise<T>): Promise<T> => {
    const wait = busy.current;
    const next = chain.current.catch(() => undefined)
      // après un enregistrement, laisser l'écran se mettre à jour : fn lit alors l'état le plus récent
      .then(() => (wait ? new Promise((r) => setTimeout(r, 30)) : undefined))
      .then(async () => { busy.current = true; try { return await fn(); } finally { busy.current = false; } });
    chain.current = next;
    return next;
  };
}
