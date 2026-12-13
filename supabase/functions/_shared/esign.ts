/**
 * Signature électronique des baux : déroulé de la procédure (module partagé sans dépendance à Deno).
 *
 * Utilisé par la fonction serveur « signature » (base Supabase, rôle service) et par le mode démonstration
 * (stockage local), et testé sous Node avec un stockage en mémoire.
 *
 * Garanties :
 *  - les dates et heures de signature sont celles du serveur (jamais celles de l'appareil du signataire) ;
 *  - le bailleur signe depuis son compte connecté, avec la signature enregistrée dans ses paramètres ;
 *  - chaque locataire reçoit un lien personnel (jeton aléatoire, seule son empreinte est conservée), puis
 *    un code à usage unique envoyé à son adresse e-mail (10 minutes, 5 essais) avant de signer ;
 *  - l'empreinte SHA-256 du PDF soumis est enregistrée à la création et revérifiée avant le scellement ;
 *  - chaque étape est inscrite au journal (date et heure, adresse IP, navigateur).
 */
import { stampSignedPdf, parisDateTime, type SignBox, type ProofSigner } from './esignPdf.ts';
import type { MailMessage } from './outbox.ts';

export type { SignBox };
export type SignRequestStatus = 'en_cours' | 'signe' | 'annule' | 'expire';

export interface SignRequestRow {
  id: string; user_id: string; lease_id: string | null; property_id: string | null;
  title: string; file_name: string; landlord_name: string;
  status: SignRequestStatus;
  original_path: string; original_sha256: string;
  signed_path: string | null; signed_sha256: string | null; document_id: string | null;
  boxes: SignBox[];
  created_at: string; expires_at: string; completed_at: string | null; cancelled_at: string | null;
}
export interface SignerRow {
  id: string; request_id: string; user_id: string;
  role: 'bailleur' | 'locataire'; tenant_id: string | null;
  name: string; email: string; box: number;
  token_hash: string | null;
  otp_hash: string | null; otp_expires_at: string | null; otp_attempts: number; otp_sent_at: string | null;
  invited_at: string | null; viewed_at: string | null; signed_at: string | null;
  signature_image: string | null; ip: string | null; user_agent: string | null; consent_text: string | null;
}
export interface SignEventRow {
  request_id: string; signer_id: string | null; user_id: string; at: string;
  event: string; ip: string | null; user_agent: string | null; details: Record<string, unknown>;
}

/** Accès aux données (base Supabase avec le rôle service, stockage local en démonstration, mémoire en test). */
export interface EsignStore {
  insertRequest(r: SignRequestRow): Promise<void>;
  updateRequest(id: string, patch: Partial<SignRequestRow>): Promise<void>;
  request(id: string): Promise<SignRequestRow | null>;
  insertSigners(rows: SignerRow[]): Promise<void>;
  updateSigner(id: string, patch: Partial<SignerRow>): Promise<void>;
  signers(requestId: string): Promise<SignerRow[]>;
  signerByToken(tokenHash: string): Promise<SignerRow | null>;
  signer(id: string): Promise<SignerRow | null>;
  addEvent(e: SignEventRow): Promise<void>;
  events(requestId: string): Promise<SignEventRow[]>;
  /** Procédure en cours pour un bail (une seule à la fois). */
  openRequestForLease(userId: string, leaseId: string): Promise<SignRequestRow | null>;
  putFile(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getFile(path: string): Promise<Uint8Array>;
  /** Lien temporaire de lecture d'un fichier (pour le signataire, qui n'a pas de compte). */
  fileUrl(path: string, seconds: number): Promise<string>;
  landlordSignature(userId: string): Promise<{ image: string; signer_name: string | null } | null>;
  landlordEmail(userId: string): Promise<string | null>;
  lease(userId: string, leaseId: string): Promise<{ id: string; property_id: string } | null>;
  /** Enregistre le bail signé dans les documents du bailleur (partagé avec le locataire) ; renvoie l'identifiant. */
  addDocument(d: { id: string; user_id: string; property_id: string | null; lease_id: string | null; title: string; storage_path: string; size_bytes: number }): Promise<string | null>;
}

export interface EsignDeps {
  store: EsignStore;
  /** Envoi d'un e-mail ; absent : envoi désactivé. */
  mail?: (m: MailMessage) => Promise<void>;
  /** Mise en forme HTML des e-mails (facultative). */
  html?: (subject: string, text: string) => string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfLib: any;
  /** Adresse publique de l'application, avec la barre finale (ex. https://immo-zen.fr/app/). */
  appUrl: string;
  now?: () => Date;
  /** Mode démonstration : le code est renvoyé à l'écran au lieu d'être envoyé. */
  demo?: boolean;
}

export interface Meta { ip: string | null; userAgent: string | null }

export class EsignError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export const MAX_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_CHARS = 400_000;
export const VALIDITY_DAYS = 30;
export const OTP_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_PER_HOUR = 5;
export const MAX_TENANTS = 6;
export const LANDLORD_CONSENT = 'Le bailleur a relu le bail et le signe électroniquement avec la signature enregistrée dans son compte Immo-Zen.';
export const TENANT_CONSENT = 'J’ai lu l’intégralité du bail et j’accepte de le signer électroniquement. Je reconnais que ma signature électronique a la même valeur que ma signature manuscrite.';
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const FOOTER = '--\nMessage envoyé avec Immo-Zen. L’équipe Immo-Zen se tient à votre disposition pour toute question sur le service : contact@immo-zen.fr';

// ------------------------------------------------------------------ outils

export async function sha256Hex(bytes: Uint8Array | string): Promise<string> {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  const h = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function randomCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000;
  return String(n).padStart(6, '0');
}
const otpHash = (signerId: string, code: string) => sha256Hex(`${signerId}:${code}`);
export function maskEmail(email: string): string {
  const [u = '', d = ''] = email.split('@');
  return `${u.slice(0, 2)}${'•'.repeat(Math.max(1, u.length - 2))}@${d}`;
}
export function signUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/?$/, '/')}#/signer?jeton=${token}`;
}
const safeFile = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(0, 120);

// ------------------------------------------------------------------ vues

export interface PublicView {
  request: { title: string; landlord_name: string; status: SignRequestStatus; created_at: string; expires_at: string; completed_at: string | null };
  signer: { name: string; email: string; signed_at: string | null; role: SignerRow['role'] };
  signers: { name: string; role: SignerRow['role']; signed_at: string | null }[];
  /** Lien temporaire vers le bail à lire (original, ou signé une fois la procédure terminée). */
  pdf_url: string | null;
  signed: boolean;
  consent_text: string;
}

export function createEsign(deps: EsignDeps) {
  const { store } = deps;
  const now = () => (deps.now ? deps.now() : new Date());
  const iso = () => now().toISOString();
  const event = (r: Pick<SignRequestRow, 'id' | 'user_id'>, ev: string, meta: Meta | null, signerId: string | null = null, details: Record<string, unknown> = {}) =>
    store.addEvent({ request_id: r.id, signer_id: signerId, user_id: r.user_id, at: iso(), event: ev, ip: meta?.ip ?? null, user_agent: meta?.userAgent?.slice(0, 400) ?? null, details });
  const mailText = (body: string) => `${body}\n\n${FOOTER}`;
  async function send(to: string, subject: string, body: string, attachments: MailMessage['attachments'] = []) {
    if (!deps.mail) return false;
    const text = mailText(body);
    await deps.mail({ to: [to], subject, text, ...(deps.html ? { html: deps.html(subject, text) } : {}), attachments });
    return true;
  }

  /** Procédure expirée : marquée au passage (lecture par le signataire ou le bailleur). */
  async function refresh(r: SignRequestRow): Promise<SignRequestRow> {
    if (r.status === 'en_cours' && Date.parse(r.expires_at) < now().getTime()) {
      await store.updateRequest(r.id, { status: 'expire' });
      await event(r, 'expiration', null);
      return { ...r, status: 'expire' };
    }
    return r;
  }

  async function bySigner(token: string): Promise<{ s: SignerRow; r: SignRequestRow }> {
    if (!token || token.length < 20 || token.length > 100) throw new EsignError('Lien de signature invalide.', 404);
    const s = await store.signerByToken(await sha256Hex(token));
    if (!s) throw new EsignError('Lien de signature invalide ou remplacé par un lien plus récent : utilisez le dernier e-mail reçu ou demandez un nouveau lien au bailleur.', 404);
    const r0 = await store.request(s.request_id);
    if (!r0) throw new EsignError('Procédure de signature introuvable.', 404);
    return { s, r: await refresh(r0) };
  }

  async function invite(r: SignRequestRow, s: SignerRow, meta: Meta | null, kind: 'envoi' | 'relance'): Promise<{ url: string; emailed: boolean }> {
    const token = randomToken();
    await store.updateSigner(s.id, { token_hash: await sha256Hex(token), invited_at: iso(), otp_hash: null, otp_expires_at: null, otp_attempts: 0 });
    const url = signUrl(deps.appUrl, token);
    const emailed = await send(s.email, `${kind === 'relance' ? 'Rappel : bail' : 'Bail'} à signer : ${r.title}`,
      `Bonjour ${s.name},\n\n${r.landlord_name} vous invite à signer électroniquement le bail « ${r.title} ».\n\n` +
      `Ouvrez ce lien pour lire le bail puis le signer :\n${url}\n\n` +
      `Au moment de signer, un code à usage unique vous sera envoyé à cette adresse e-mail. Ce lien vous est personnel : ne le transférez pas. Il est valable jusqu’au ${parisDateTime(r.expires_at).split(' à ')[0]}.\n\n` +
      'Si vous n’attendiez pas ce message, ignorez-le.');
    await event(r, emailed ? kind : 'lien', meta, s.id, { email: s.email });
    return { url, emailed };
  }

  /** Toutes les signatures recueillies : PDF scellé, dossier de preuve, archivage et envoi à chacun. */
  async function finalize(requestId: string) {
    const r = (await store.request(requestId))!;
    if (r.status !== 'en_cours') return;
    const original = await store.getFile(r.original_path);
    if ((await sha256Hex(original)) !== r.original_sha256) {
      await event(r, 'integrite', null, null, { erreur: 'empreinte du document soumis différente' });
      throw new EsignError('Le document soumis à la signature a été modifié : procédure bloquée. Contactez le support Immo-Zen.', 500);
    }
    const signers = await store.signers(r.id);
    const completed = signers.map((s) => s.signed_at!).sort().at(-1)!;
    const events = await store.events(r.id);
    const names = new Map(signers.map((s) => [s.id, s.name]));
    const bytes = await stampSignedPdf(deps.pdfLib, {
      original, boxes: r.boxes,
      signers: signers.map((s): ProofSigner => ({ role: s.role, name: s.name, email: s.email, box: s.box, signed_at: s.signed_at!, image: s.signature_image!, ip: s.ip, user_agent: s.user_agent,
        method: s.role === 'bailleur' ? 'compte' : 'code_email', consent_text: s.consent_text })),
      request: { id: r.id, title: r.title, original_sha256: r.original_sha256, created_at: r.created_at, completed_at: completed, landlord_name: r.landlord_name },
      events: [...events, { request_id: r.id, signer_id: null, user_id: r.user_id, at: iso(), event: 'finalisation', ip: null, user_agent: null, details: {} }]
        .map((e) => ({ at: e.at, event: e.event, signer: e.signer_id ? names.get(e.signer_id) ?? null : null, ip: e.ip })),
    });
    const docId = crypto.randomUUID();
    const fileName = r.file_name.replace(/\.pdf$/i, '') + '_signe.pdf';
    const path = `${r.user_id}/${docId}/${fileName}`;
    await store.putFile(path, bytes, 'application/pdf');
    const signedSha = await sha256Hex(bytes);
    const documentId = await store.addDocument({ id: docId, user_id: r.user_id, property_id: r.property_id, lease_id: r.lease_id, title: `${r.title} (signé électroniquement)`, storage_path: path, size_bytes: bytes.length });
    await store.updateRequest(r.id, { status: 'signe', completed_at: completed, signed_path: path, signed_sha256: signedSha, document_id: documentId });
    await event(r, 'finalisation', null, null, { signed_sha256: signedSha });
    const lines = signers.map((s) => `- ${s.name} (${s.role === 'bailleur' ? 'bailleur' : 'locataire'}) : le ${parisDateTime(s.signed_at!)}`).join('\n');
    const body = (name: string) => `Bonjour ${name},\n\nLe bail « ${r.title} » est signé par toutes les parties :\n${lines}\n(heure de Paris)\n\n` +
      `Vous trouverez en pièce jointe le bail signé, suivi du dossier de preuve de la signature électronique. Conservez-le.\n\n` +
      `Empreinte SHA-256 du document signé : ${signedSha}`;
    const attach = [{ filename: fileName, content: bytes, contentType: 'application/pdf' }];
    const landlordEmail = (await store.landlordEmail(r.user_id)) ?? signers.find((s) => s.role === 'bailleur')?.email ?? null;
    const recipients = new Map<string, string>();
    for (const s of signers) if (s.role === 'locataire') recipients.set(s.email, s.name);
    if (landlordEmail) recipients.set(landlordEmail.toLowerCase(), r.landlord_name);
    for (const [email, name] of recipients) {
      try { await send(email, `Bail signé : ${r.title}`, body(name), attach); } catch { /* le document reste disponible dans Immo-Zen */ }
    }
    return { signed_sha256: signedSha, document_id: documentId };
  }

  return {
    /** Le bailleur signe et envoie le bail aux locataires. */
    async create(userId: string, meta: Meta, input: {
      lease_id: string; title: string; file_name: string; landlord_name: string; pdf: Uint8Array; boxes: SignBox[];
      landlord: { email: string; box: number };
      tenants: { tenant_id: string | null; name: string; email: string; box: number }[];
    }) {
      const lease = await store.lease(userId, input.lease_id);
      if (!lease) throw new EsignError('Bail introuvable.', 404);
      const open = await store.openRequestForLease(userId, input.lease_id);
      if (open && (await refresh(open)).status === 'en_cours') throw new EsignError('Une signature électronique est déjà en cours pour ce bail : annulez-la avant d’en lancer une nouvelle.', 409);
      const sig = await store.landlordSignature(userId);
      if (!sig) throw new EsignError('Enregistrez d’abord votre signature (Paramètres, « Ma signature »).', 409);
      const pdf = input.pdf;
      if (!pdf.length || pdf.length > MAX_PDF_BYTES || String.fromCharCode(...pdf.subarray(0, 5)) !== '%PDF-') throw new EsignError('Document PDF invalide ou trop volumineux (5 Mo au plus).');
      if (!input.tenants.length) throw new EsignError('Aucun locataire à faire signer.');
      if (input.tenants.length > MAX_TENANTS) throw new EsignError(`${MAX_TENANTS} locataires au plus.`);
      const title = input.title.trim().slice(0, 200), landlordName = input.landlord_name.trim().slice(0, 200);
      if (!title || !landlordName) throw new EsignError('Titre du bail et nom du bailleur requis.');
      const emails = new Set<string>();
      for (const t of input.tenants) {
        const e = t.email.trim().toLowerCase();
        if (!t.name.trim()) throw new EsignError('Nom du locataire requis.');
        if (!EMAIL.test(e)) throw new EsignError(`Adresse e-mail invalide pour ${t.name} : complétez la fiche du locataire.`);
        if (emails.has(e)) throw new EsignError('Deux locataires ont la même adresse e-mail : chaque signataire doit avoir la sienne.');
        emails.add(e);
      }
      const used = [input.landlord.box, ...input.tenants.map((t) => t.box)];
      if (new Set(used).size !== used.length || used.some((b) => !Number.isInteger(b) || !input.boxes[b])) throw new EsignError('Cadres de signature du document incohérents.');
      if (input.boxes.length > 12 || input.boxes.some((b) => ![b.page, b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n)) || b.width < 60 || b.height < 40)) throw new EsignError('Cadres de signature du document invalides.');

      const id = crypto.randomUUID();
      const created = iso();
      const r: SignRequestRow = {
        id, user_id: userId, lease_id: lease.id, property_id: lease.property_id, title, file_name: safeFile(input.file_name.replace(/\.pdf$/i, '')) + '.pdf', landlord_name: landlordName,
        status: 'en_cours', original_path: `${userId}/signatures/${id}/original.pdf`, original_sha256: await sha256Hex(pdf),
        signed_path: null, signed_sha256: null, document_id: null,
        boxes: input.boxes.map((b) => ({ party: b.party, page: b.page, x: b.x, y: b.y, width: b.width, height: b.height, label: String(b.label ?? '').slice(0, 200) })),
        created_at: created, expires_at: new Date(now().getTime() + VALIDITY_DAYS * 86400000).toISOString(), completed_at: null, cancelled_at: null,
      };
      await store.putFile(r.original_path, pdf, 'application/pdf');
      await store.insertRequest(r);
      await event(r, 'creation', meta, null, { original_sha256: r.original_sha256, pages: Math.max(...r.boxes.map((b) => b.page)) + 1 });
      const base = { request_id: id, user_id: userId, token_hash: null, otp_hash: null, otp_expires_at: null, otp_attempts: 0, otp_sent_at: null, invited_at: null, viewed_at: null };
      const landlord: SignerRow = {
        ...base, id: crypto.randomUUID(), role: 'bailleur', tenant_id: null, name: sig.signer_name?.trim() || landlordName, email: input.landlord.email.trim().toLowerCase(), box: input.landlord.box,
        signed_at: created, signature_image: sig.image, ip: meta.ip, user_agent: meta.userAgent?.slice(0, 400) ?? null, consent_text: LANDLORD_CONSENT,
      };
      const tenants: SignerRow[] = input.tenants.map((t) => ({
        ...base, id: crypto.randomUUID(), role: 'locataire', tenant_id: t.tenant_id, name: t.name.trim().slice(0, 200), email: t.email.trim().toLowerCase(), box: t.box,
        signed_at: null, signature_image: null, ip: null, user_agent: null, consent_text: null,
      }));
      await store.insertSigners([landlord, ...tenants]);
      await event(r, 'signature', meta, landlord.id, { role: 'bailleur' });
      const links = [];
      for (const t of tenants) links.push({ signer_id: t.id, name: t.name, email: t.email, ...(await invite(r, t, meta, 'envoi')) });
      return { id, links };
    },

    /** Nouveau lien (et nouvel e-mail si l'envoi est actif) pour un locataire qui n'a pas signé. L'ancien lien ne fonctionne plus. */
    async remind(userId: string, meta: Meta, signerId: string) {
      const s = await store.signer(signerId);
      if (!s || s.user_id !== userId) throw new EsignError('Signataire introuvable.', 404);
      if (s.signed_at) throw new EsignError('Ce signataire a déjà signé.', 409);
      const r = await refresh((await store.request(s.request_id))!);
      if (r.status !== 'en_cours') throw new EsignError('La procédure n’est plus en cours.', 409);
      if (s.invited_at && now().getTime() - Date.parse(s.invited_at) < 60_000) throw new EsignError('Un lien vient d’être envoyé : patientez une minute.', 429);
      return invite(r, s, meta, 'relance');
    },

    /** Scellement relancé par le bailleur (toutes les signatures recueillies, scellement en échec). */
    async retryFinalize(userId: string, requestId: string) {
      const r = await store.request(requestId);
      if (!r || r.user_id !== userId) throw new EsignError('Procédure introuvable.', 404);
      if (r.status !== 'en_cours') throw new EsignError('La procédure n’est plus en cours.', 409);
      if (!(await store.signers(r.id)).every((s) => s.signed_at)) throw new EsignError('Toutes les signatures ne sont pas encore recueillies.', 409);
      return finalize(r.id);
    },

    async cancel(userId: string, meta: Meta, requestId: string) {
      const r = await store.request(requestId);
      if (!r || r.user_id !== userId) throw new EsignError('Procédure introuvable.', 404);
      if (r.status !== 'en_cours') throw new EsignError('La procédure n’est plus en cours.', 409);
      await store.updateRequest(r.id, { status: 'annule', cancelled_at: iso() });
      for (const s of await store.signers(r.id)) if (s.token_hash || s.otp_hash) await store.updateSigner(s.id, { token_hash: null, otp_hash: null });
      await event(r, 'annulation', meta);
    },

    /** Page de signature : ce que voit le locataire. */
    async view(token: string, meta: Meta): Promise<PublicView> {
      const { s, r } = await bySigner(token);
      if (!s.viewed_at && r.status === 'en_cours') {
        await store.updateSigner(s.id, { viewed_at: iso() });
        await event(r, 'ouverture', meta, s.id);
      }
      const all = await store.signers(r.id);
      const path = r.status === 'signe' ? r.signed_path : r.status === 'en_cours' ? r.original_path : null;
      return {
        request: { title: r.title, landlord_name: r.landlord_name, status: r.status, created_at: r.created_at, expires_at: r.expires_at, completed_at: r.completed_at },
        signer: { name: s.name, email: maskEmail(s.email), signed_at: s.signed_at, role: s.role },
        signers: all.map((x) => ({ name: x.name, role: x.role, signed_at: x.signed_at })),
        pdf_url: path ? await store.fileUrl(path, 3600) : null,
        signed: !!s.signed_at,
        consent_text: TENANT_CONSENT,
      };
    },

    /** Code à usage unique envoyé à l'adresse du signataire. */
    async sendCode(token: string, meta: Meta): Promise<{ email: string; demoCode?: string }> {
      const { s, r } = await bySigner(token);
      if (r.status !== 'en_cours') throw new EsignError('La procédure de signature n’est plus en cours.', 409);
      if (s.signed_at) throw new EsignError('Vous avez déjà signé ce bail.', 409);
      if (s.otp_sent_at && now().getTime() - Date.parse(s.otp_sent_at) < 60_000) throw new EsignError('Un code vient de vous être envoyé : patientez une minute avant d’en demander un autre.', 429);
      const recent = (await store.events(r.id)).filter((e) => e.signer_id === s.id && e.event === 'code_envoye' && now().getTime() - Date.parse(e.at) < 3600_000).length;
      if (recent >= OTP_MAX_PER_HOUR) throw new EsignError('Trop de codes demandés : réessayez dans une heure.', 429);
      if (!deps.mail && !deps.demo) throw new EsignError('L’envoi des e-mails n’est pas encore activé : la signature est momentanément indisponible.', 503);
      const code = randomCode();
      await store.updateSigner(s.id, { otp_hash: await otpHash(s.id, code), otp_expires_at: new Date(now().getTime() + OTP_MINUTES * 60_000).toISOString(), otp_attempts: 0, otp_sent_at: iso() });
      if (deps.mail) {
        await send(s.email, `Code de signature : ${code}`,
          `Bonjour ${s.name},\n\nVoici votre code pour signer le bail « ${r.title} » :\n\n${code}\n\nIl est valable ${OTP_MINUTES} minutes. Ne le communiquez à personne : il vaut accord pour signer.`);
      }
      await event(r, 'code_envoye', meta, s.id, { email: s.email });
      return { email: maskEmail(s.email), ...(deps.demo ? { demoCode: code } : {}) };
    },

    /** Signature du locataire : code, consentement, image de la signature. */
    async sign(token: string, meta: Meta, input: { code: string; image: string; consent: boolean }) {
      const { s, r } = await bySigner(token);
      if (r.status !== 'en_cours') throw new EsignError('La procédure de signature n’est plus en cours.', 409);
      if (s.signed_at) throw new EsignError('Vous avez déjà signé ce bail.', 409);
      if (!input.consent) throw new EsignError('Cochez la case d’acceptation pour signer.');
      if (typeof input.image !== 'string' || input.image.length > MAX_IMAGE_CHARS || !PNG.test(input.image)) throw new EsignError('Signature manquante ou image invalide : signez dans le cadre.');
      if (!s.otp_hash || !s.otp_expires_at) throw new EsignError('Demandez d’abord le code de signature.');
      if (Date.parse(s.otp_expires_at) < now().getTime()) throw new EsignError('Code expiré : demandez un nouveau code.');
      if (s.otp_attempts >= OTP_MAX_ATTEMPTS) throw new EsignError('Trop d’essais : demandez un nouveau code.', 429);
      const code = String(input.code ?? '').replace(/\s/g, '');
      if (!/^\d{6}$/.test(code) || (await otpHash(s.id, code)) !== s.otp_hash) {
        await store.updateSigner(s.id, { otp_attempts: s.otp_attempts + 1 });
        await event(r, 'code_errone', meta, s.id);
        throw new EsignError(s.otp_attempts + 1 >= OTP_MAX_ATTEMPTS ? 'Code incorrect. Trop d’essais : demandez un nouveau code.' : 'Code incorrect.');
      }
      const at = iso();
      await store.updateSigner(s.id, { signed_at: at, signature_image: input.image, ip: meta.ip, user_agent: meta.userAgent?.slice(0, 400) ?? null, consent_text: TENANT_CONSENT, otp_hash: null });
      await event(r, 'signature', meta, s.id, { role: 'locataire' });
      const all = await store.signers(r.id);
      let finalized = false;
      if (all.every((x) => x.signed_at)) {
        // la signature est acquise même si le scellement échoue : le bailleur peut le relancer depuis le suivi
        try { await finalize(r.id); finalized = true; } catch (e) { await event(r, 'erreur_finalisation', null, null, { erreur: e instanceof Error ? e.message : String(e) }); }
      }
      return { signed_at: at, finalized };
    },

    finalize,
  };
}
export type Esign = ReturnType<typeof createEsign>;
