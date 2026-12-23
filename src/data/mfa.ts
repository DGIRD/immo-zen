/**
 * Double authentification (application de codes à 6 chiffres) : enregistrement d'un appareil, vérification d'un code,
 * suspension. Le blocage est fait par la base (iz_is_admin, iz_require_admin) ; l'interface demande seulement le code.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from './repo.ts';

export interface MfaDevice { id: string; name: string; created_at: string }
export interface MfaStatus {
  /** Un appareil au moins est enregistré. */
  enabled: boolean;
  /** Suspendue par le titulaire du compte : aucun code demandé. */
  suspended_at: string | null;
  /** La session en cours donne accès à l'administration (code vérifié, suspendue ou non activée). */
  ok: boolean;
  devices: MfaDevice[];
}
export interface MfaEnrollment { id: string; /** Image du code QR (adresse data:). */ qr: string; /** Clé à saisir à la main. */ secret: string }

export interface MfaApi {
  /** null : migration absente. */
  status(): Promise<MfaStatus | null>;
  /** Commence l'enregistrement d'un appareil ; il n'est actif qu'après `confirm`. */
  enroll(name: string): Promise<MfaEnrollment>;
  confirm(deviceId: string, code: string): Promise<void>;
  /** Vérifie un code de l'un des appareils enregistrés. */
  verify(code: string): Promise<void>;
  /** Retire un appareil (un code récent d'abord). */
  remove(deviceId: string, code: string): Promise<void>;
  /** Suspend la double authentification : le code est vérifié juste avant. */
  suspend(code: string): Promise<void>;
  resume(): Promise<void>;
}

export const MAX_DEVICES = 3;
/** Code saisi : chiffres seuls (les applications affichent « 123 456 »). */
export const cleanCode = (s: string) => s.replace(/\D/g, '').slice(0, 6);

export function mfaMessage(e: { message: string; code?: string }): string {
  if (e.code === 'mfa_verification_failed' || /invalid totp/i.test(e.message)) return 'Code incorrect ou expiré : saisissez le code affiché en ce moment par votre application.';
  if (e.code === 'mfa_challenge_expired') return 'Délai dépassé : saisissez un nouveau code.';
  if (e.code === 'insufficient_aal') return 'Saisissez d’abord un code d’un appareil déjà enregistré.';
  if (e.code === 'mfa_factor_name_conflict') return 'Un appareil porte déjà ce nom : choisissez-en un autre.';
  if (e.code === 'over_request_rate_limit' || /rate limit/i.test(e.message)) return 'Trop d’essais : patientez quelques minutes.';
  return e.message;
}

export function createSupabaseMfa(sb: SupabaseClient): MfaApi {
  function check<T>(r: { data: T; error: { message: string; code?: string } | null }): NonNullable<T> {
    if (r.error) throw new RepoError(mfaMessage(r.error), r.error, !navigator.onLine);
    return r.data as NonNullable<T>;
  }
  const verified = async () => check(await sb.auth.mfa.listFactors()).totp;
  async function verify(code: string) {
    const devices = await verified();
    if (!devices.length) throw new RepoError('Aucun appareil enregistré.');
    // le code ne dit pas de quel appareil il vient : essayé sur chacun
    let last: { message: string; code?: string } | null = null;
    for (const d of devices) {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: d.id, code });
      if (!error) return;
      last = error;
      if (error.code !== 'mfa_verification_failed') break;
    }
    throw new RepoError(mfaMessage(last!), last);
  }
  return {
    async status() {
      const r = await sb.rpc('iz_mfa_status');
      if (r.error && (r.error.code === 'PGRST202' || /schema cache/i.test(r.error.message))) return null;
      const s = check(r) as Omit<MfaStatus, 'devices'>;
      return { ...s, devices: s.enabled ? (await verified()).map((d) => ({ id: d.id, name: d.friendly_name || 'Application de codes', created_at: d.created_at })) : [] };
    },
    async enroll(name) {
      // enregistrements abandonnés en route : retirés, sinon le même nom serait refusé
      const { all } = check(await sb.auth.mfa.listFactors());
      for (const f of all) if (f.status === 'unverified') await sb.auth.mfa.unenroll({ factorId: f.id });
      const d = check(await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: name, issuer: 'Immo-Zen' }));
      return { id: d.id, qr: d.totp.qr_code, secret: d.totp.secret };
    },
    async confirm(deviceId, code) {
      const first = !(await verified()).length;
      check(await sb.auth.mfa.challengeAndVerify({ factorId: deviceId, code }));
      // premier appareil : une suspension restée d'un ancien enregistrement est levée
      if (first) check({ ...(await sb.rpc('iz_mfa_suspend', { p_suspend: false })), data: true });
    },
    verify,
    async remove(deviceId, code) {
      await verify(code);
      check(await sb.auth.mfa.unenroll({ factorId: deviceId }));
      await sb.auth.refreshSession();
    },
    async suspend(code) {
      await verify(code);
      check({ ...(await sb.rpc('iz_mfa_suspend', { p_suspend: true })), data: true });
    },
    async resume() { check({ ...(await sb.rpc('iz_mfa_suspend', { p_suspend: false })), data: true }); },
  };
}

// ---------------------------------------------------------------- mode démonstration

/** Code accepté en démonstration. */
export const DEMO_CODE = '123456';
const DEMO_KEY = 'immozen:demo:mfa';
const SESSION_KEY = 'immozen:demo:mfa-session';
const DEMO_QR = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#fff"/><g fill="none" stroke="#1d2b26" stroke-width="5"><rect x="10" y="10" width="22" height="22"/><rect x="68" y="10" width="22" height="22"/><rect x="10" y="68" width="22" height="22"/></g><text x="50" y="50" font-family="sans-serif" font-size="9" text-anchor="middle" fill="#1d2b26">Code QR</text><text x="50" y="61" font-family="sans-serif" font-size="9" text-anchor="middle" fill="#1d2b26">d’exemple</text></svg>')}`;

export function createDemoMfa(storage: Storage, session: Storage): MfaApi {
  interface Demo { suspended_at: string | null; devices: MfaDevice[]; pending: MfaDevice | null }
  const read = (): Demo => {
    try { const v = storage.getItem(DEMO_KEY); if (v) return JSON.parse(v) as Demo; } catch { /* stockage indisponible */ }
    return { suspended_at: null, devices: [], pending: null };
  };
  const write = (d: Demo) => { try { storage.setItem(DEMO_KEY, JSON.stringify(d)); } catch { /* stockage indisponible */ } };
  const verify = async (code: string) => {
    if (code !== DEMO_CODE) throw new RepoError(mfaMessage({ message: '', code: 'mfa_verification_failed' }));
    session.setItem(SESSION_KEY, '1');
  };
  return {
    async status() {
      const d = read();
      const enabled = d.devices.length > 0;
      return { enabled, suspended_at: d.suspended_at, devices: d.devices, ok: !enabled || !!d.suspended_at || session.getItem(SESSION_KEY) === '1' };
    },
    async enroll(name) {
      const d = read();
      if (d.devices.some((x) => x.name === name)) throw new RepoError(mfaMessage({ message: '', code: 'mfa_factor_name_conflict' }));
      d.pending = { id: crypto.randomUUID(), name, created_at: new Date().toISOString() };
      write(d);
      return { id: d.pending.id, qr: DEMO_QR, secret: 'EXEMPLEDEMONSTRATION' };
    },
    async confirm(deviceId, code) {
      await verify(code);
      const d = read();
      if (d.pending?.id !== deviceId) throw new RepoError('Enregistrement introuvable : recommencez.');
      d.devices.push(d.pending); d.pending = null;
      write(d);
    },
    verify,
    async remove(deviceId, code) { await verify(code); const d = read(); d.devices = d.devices.filter((x) => x.id !== deviceId); if (!d.devices.length) d.suspended_at = null; write(d); },
    async suspend(code) { await verify(code); const d = read(); d.suspended_at = new Date().toISOString(); write(d); },
    async resume() { const d = read(); d.suspended_at = null; write(d); },
  };
}
