/**
 * Attestations d'assurance des locataires par lien (module partagé sans dépendance à Deno).
 *
 * Utilisé par la fonction serveur « assurance » (base Supabase, rôle service), par le mode démonstration
 * (stockage local) et par la page de dépôt, et testé sous Node.
 *
 * Déroulé :
 *  1. le bailleur demande l'attestation à un titulaire du bail (iz_request_insurance) : un e-mail part avec un
 *     lien personnel, rappelé automatiquement à 7 et 14 jours tant que rien n'est déposé ;
 *  2. le locataire ouvre le lien (sans compte) et choisit sa photo ou son PDF, avec la date de fin de validité
 *     s'il la connaît ;
 *  3. le serveur renvoie un lien d'envoi signé (stockage privé, dossier du bailleur), puis, une fois le fichier
 *     envoyé, vérifie sa présence et sa taille, le range dans les documents du bailleur (catégorie « assurance »,
 *     bien, bail et locataire renseignés), clôt la demande et prévient le bailleur.
 */
import type { MailMessage } from './outbox.ts';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const UPLOAD_HOURS = 2;
export const REQUEST_DAYS = 60;
export const AUTO_REMINDERS = 2;
export const REMINDER_DAYS = 7;
export const FILE_TYPES: Record<string, string> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/heic': 'HEIC' };
const EXT_TYPES: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };

export function fileMime(name: string, type: string): string | null {
  if (FILE_TYPES[type]) return type;
  return EXT_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? null;
}
export const safeFileName = (s: string) => (s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-100)) || 'fichier';
const frDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

// ------------------------------------------------------------------ données

export type InsuranceStatus = 'en_attente' | 'recue' | 'annulee';
export interface InsuranceRequestRow {
  id: string; user_id: string; lease_id: string; tenant_id: string; property_id: string; token: string; status: InsuranceStatus;
  auto_reminders: boolean; reminders_sent: number; last_sent_at: string | null; expires_at: string;
  upload_token_hash: string | null; upload_path: string | null; upload_started_at: string | null;
  document_id: string | null; valid_until: string | null; received_at: string | null; created_at: string; updated_at: string;
}
export interface InsuranceDocumentRow {
  id: string; user_id: string; property_id: string; lease_id: string; tenant_id: string; category: 'assurance'; title: string;
  storage_path: string; mime_type: string; size_bytes: number; notes: string | null; shared_with_tenant: boolean;
}
export interface InsuranceContext {
  tenant: { first_name: string | null; last_name: string };
  property: { title: string; address: string | null; zip: string | null; city: string | null };
  lease: { label: string | null; landlord_name: string | null };
}

export interface InsuranceStore {
  requestByToken(token: string): Promise<InsuranceRequestRow | null>;
  updateRequest(id: string, patch: Partial<InsuranceRequestRow>): Promise<void>;
  context(r: InsuranceRequestRow): Promise<InsuranceContext | null>;
  /** Lien d'envoi signé (en ligne) ; null : envoi direct par l'appelant (démonstration). */
  uploadTarget(path: string): Promise<{ url: string; token: string } | null>;
  /** Taille du fichier déposé, null s'il est absent. */
  objectSize(path: string): Promise<number | null>;
  insertDocument(row: InsuranceDocumentRow): Promise<void>;
  landlordEmail(userId: string): Promise<string | null>;
}
export interface InsuranceDeps {
  store: InsuranceStore;
  mail?: (m: MailMessage) => Promise<void>;
  html?: (subject: string, text: string) => string;
  appUrl: string;
  now?: () => Date;
}
export class InsuranceError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** Ce que voit le locataire en ouvrant le lien. */
export interface PublicRequest {
  status: 'en_attente' | 'recue';
  tenant: string;
  place: string;
  landlord: string;
  expires_at: string;
  received_at: string | null;
  valid_until: string | null;
}
export interface UploadStart { upload_token: string; path: string; signed: { url: string; token: string } | null }
export interface FileDecl { name: string; type: string; size: number }

export function insuranceUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/?$/, '/')}#/assurance?jeton=${token}`;
}
export const tenantFullName = (t: { first_name: string | null; last_name: string }) => [t.first_name, t.last_name].filter(Boolean).join(' ').trim();
export function placeLabel(c: Pick<InsuranceContext, 'property' | 'lease'>): string {
  const p = c.property;
  const where = [p.address, [p.zip, p.city].filter(Boolean).join(' ')].filter((x) => x && x.trim()).join(', ') || p.title;
  return c.lease.label?.trim() ? `${where}, ${c.lease.label.trim()}` : where;
}

/** Contrôle du fichier choisi et de la date de fin de validité (page de dépôt et serveur). */
export function validateDeposit(file: FileDecl | null, validUntil: string | null, today: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!file) e.file = 'Choisissez la photo ou le PDF de votre attestation.';
  else if (!fileMime(file.name, file.type)) e.file = 'Format non accepté : PDF, JPEG, PNG, WebP ou HEIC.';
  else if (!(file.size > 0)) e.file = 'Fichier vide.';
  else if (file.size > MAX_FILE_BYTES) e.file = 'Fichier trop volumineux : 20 Mo au plus.';
  if (validUntil) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(validUntil))) e.valid_until = 'Date invalide.';
    else if (validUntil < today) e.valid_until = 'Cette attestation n’est plus valable : envoyez l’attestation en cours.';
    else if (validUntil > `${Number(today.slice(0, 4)) + 3}${today.slice(4)}`) e.valid_until = 'Date trop lointaine : indiquez la date de fin de la période couverte.';
  }
  return e;
}

export async function sha256Hex(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const FOOTER = '--\nMessage envoyé avec Immo-Zen. L’équipe Immo-Zen se tient à votre disposition pour toute question sur le service : contact@immo-zen.fr';
const parisDay = (d: Date) => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

export function createInsurance(deps: InsuranceDeps) {
  const { store } = deps;
  const now = () => (deps.now ? deps.now() : new Date());
  const iso = () => now().toISOString();

  async function open(token: string): Promise<InsuranceRequestRow> {
    if (!/^[0-9a-f]{64}$/.test(token)) throw new InsuranceError('Lien invalide.', 404);
    const r = await store.requestByToken(token);
    if (!r) throw new InsuranceError('Lien invalide.', 404);
    if (r.status === 'annulee') throw new InsuranceError('Cette demande a été annulée par votre bailleur.', 410);
    if (r.status === 'en_attente' && Date.parse(r.expires_at) < now().getTime()) throw new InsuranceError('Ce lien a expiré : demandez-en un nouveau à votre bailleur.', 410);
    return r;
  }
  async function contextOf(r: InsuranceRequestRow): Promise<InsuranceContext> {
    const c = await store.context(r);
    if (!c) throw new InsuranceError('Lien invalide.', 404);
    return c;
  }

  return {
    /** Présentation de la demande au locataire. */
    async info(token: string): Promise<PublicRequest> {
      const r = await open(token);
      const c = await contextOf(r);
      return {
        status: r.status === 'recue' ? 'recue' : 'en_attente', tenant: tenantFullName(c.tenant), place: placeLabel(c),
        landlord: c.lease.landlord_name?.trim() || 'Votre bailleur', expires_at: r.expires_at, received_at: r.received_at, valid_until: r.valid_until,
      };
    },

    /** Début du dépôt : lien d'envoi signé du fichier (dossier du bailleur). Un nouveau dépôt reste possible après réception. */
    async start(token: string, file: FileDecl): Promise<UploadStart> {
      const r = await open(token);
      if (Date.parse(r.expires_at) < now().getTime()) throw new InsuranceError('Ce lien a expiré : demandez-en un nouveau à votre bailleur.', 410);
      const errors = validateDeposit(file, null, parisDay(now()));
      if (errors.file) throw new InsuranceError(errors.file);
      if (r.upload_started_at && now().getTime() - Date.parse(r.upload_started_at) < 5_000) throw new InsuranceError('Envoi déjà en cours : patientez quelques secondes.', 429);
      const uploadToken = randomToken();
      const path = `${r.user_id}/assurance/${r.id}/${crypto.randomUUID()}-${safeFileName(file.name)}`;
      await store.updateRequest(r.id, { upload_token_hash: await sha256Hex(uploadToken), upload_path: path, upload_started_at: iso() });
      return { upload_token: uploadToken, path, signed: await store.uploadTarget(path) };
    },

    /** Fin du dépôt : fichier vérifié, rangé dans les documents du bailleur, demande close, bailleur prévenu. */
    async complete(token: string, uploadToken: string, validUntil: string | null): Promise<{ document_id: string }> {
      const r = await open(token);
      if (!r.upload_token_hash || !r.upload_path || !uploadToken || (await sha256Hex(uploadToken)) !== r.upload_token_hash) throw new InsuranceError('Envoi introuvable ou déjà terminé.', 404);
      if (!r.upload_started_at || now().getTime() - Date.parse(r.upload_started_at) > UPLOAD_HOURS * 3600_000) throw new InsuranceError('Délai d’envoi dépassé : recommencez.', 410);
      const vErr = validateDeposit(null, validUntil, parisDay(now())).valid_until;
      if (vErr) throw new InsuranceError(vErr);
      const size = await store.objectSize(r.upload_path);
      if (size == null) throw new InsuranceError('Fichier non reçu : réessayez.', 409);
      if (size > MAX_FILE_BYTES) throw new InsuranceError('Fichier trop volumineux : 20 Mo au plus.');
      const name = r.upload_path.split('/').pop()!;
      const mime = fileMime(name, '') ?? 'application/pdf';
      const c = await contextOf(r);
      const who = tenantFullName(c.tenant);
      const id = crypto.randomUUID();
      await store.insertDocument({
        id, user_id: r.user_id, property_id: r.property_id, lease_id: r.lease_id, tenant_id: r.tenant_id, category: 'assurance',
        title: `Attestation d’assurance habitation – ${who}${validUntil ? ` (jusqu’au ${frDate(validUntil)})` : ''}`.slice(0, 200),
        storage_path: r.upload_path, mime_type: mime, size_bytes: size, shared_with_tenant: false,
        notes: `Déposée par le locataire avec le lien de demande le ${frDate(parisDay(now()))}.${validUntil ? ` Valable jusqu’au ${frDate(validUntil)}.` : ''}`,
      });
      await store.updateRequest(r.id, {
        status: 'recue', document_id: id, valid_until: validUntil, received_at: iso(), upload_token_hash: null, upload_path: null, upload_started_at: null,
      });

      const landlord = await store.landlordEmail(r.user_id);
      if (landlord && deps.mail) {
        const subject = `Attestation d’assurance reçue : ${who}`;
        const text = `Bonjour,\n\n${who} a déposé son attestation d’assurance habitation pour ${placeLabel(c)}${validUntil ? `, valable jusqu’au ${frDate(validUntil)}` : ''}.\n\n` +
          `Elle est rangée dans vos documents (catégorie Assurance), avec le bien, le bail et le locataire :\n${deps.appUrl.replace(/\/?$/, '/')}#/baux/${r.lease_id}\n\n${FOOTER}`;
        try { await deps.mail({ to: [landlord], subject, text, ...(deps.html ? { html: deps.html(subject, text) } : {}), attachments: [] }); } catch { /* le document est rangé même si l'e-mail échoue */ }
      }
      return { document_id: id };
    },
  };
}
export type Insurance = ReturnType<typeof createInsurance>;
