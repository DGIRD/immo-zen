// Immo-Zen – signature électronique des baux et des documents de création de SCI (Supabase Edge Function, Deno).
//
// Actions du bailleur (session de l'utilisateur dans l'en-tête Authorization) :
//   { action: 'create', lease_id, title, file_name, landlord_name, pdf_b64, boxes, landlord, tenants }
//   { action: 'create_doc', dossier_id, doc_key, kind, title, file_name, owner_name, pdf_b64, boxes, self, signers }
//                                        statuts, pouvoir ou déclaration d'un dossier de création de SCI
//   { action: 'remind', signer_id }      nouveau lien (et e-mail) pour un locataire qui n'a pas signé
//   { action: 'cancel', request_id }
//   { action: 'finalize', request_id }   scellement relancé si toutes les signatures sont recueillies
// Actions du locataire (sans compte, avec le jeton de son lien) :
//   { action: 'view', token }  { action: 'code', token }  { action: 'sign', token, code, image, consent }
//
// Toutes les écritures passent par le rôle service : l'heure de chaque signature est celle du serveur.
// Secrets : APP_URL, EMAIL_ENABLED, RESEND_API_KEY, EMAIL_FROM, EMAIL_REPLY_TO
//   (+ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY fournis par Supabase).
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as pdfLib from 'npm:pdf-lib@1.17.1';
import { createEsign, EsignError, type EsignStore, type SignerRow, type SignRequestRow, type SignEventRow } from '../_shared/esign.ts';
import { logoUrl, renderEmailHtml, resendSender } from '../_shared/outbox.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: cors });

const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const BUCKET = 'documents';

function must<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what} : ${r.error.message}`);
  return r.data;
}

const store: EsignStore = {
  async insertRequest(r) { must(await admin.from('sign_requests').insert(r), 'procédure'); },
  async updateRequest(id, patch) { must(await admin.from('sign_requests').update(patch).eq('id', id), 'procédure'); },
  async request(id) { return must(await admin.from('sign_requests').select('*').eq('id', id).maybeSingle(), 'procédure') as SignRequestRow | null; },
  async insertSigners(rows) { must(await admin.from('sign_signers').insert(rows), 'signataires'); },
  async updateSigner(id, patch) { must(await admin.from('sign_signers').update(patch).eq('id', id), 'signataire'); },
  async takeAttempt(id, seen) {
    const rows = must(await admin.from('sign_signers').update({ otp_attempts: seen + 1 }).eq('id', id).eq('otp_attempts', seen).is('signed_at', null).select('id'), 'signataire');
    return rows.length === 1;
  },
  async reserveMails(userId, count, max) {
    return must(await admin.rpc('iz_take_mail_quota', { p_user: userId, p_kind: 'signature', p_count: count, p_max: max }), 'plafond d’envoi') === true;
  },
  async signers(requestId) { return must(await admin.from('sign_signers').select('*').eq('request_id', requestId), 'signataires') as SignerRow[]; },
  async signerByToken(hash) { return must(await admin.from('sign_signers').select('*').eq('token_hash', hash).maybeSingle(), 'signataire') as SignerRow | null; },
  async signer(id) { return must(await admin.from('sign_signers').select('*').eq('id', id).maybeSingle(), 'signataire') as SignerRow | null; },
  async addEvent(e) { must(await admin.from('sign_events').insert(e), 'journal'); },
  async events(requestId) {
    return must(await admin.from('sign_events').select('request_id, signer_id, user_id, at, event, ip, user_agent, details').eq('request_id', requestId).order('at'), 'journal') as SignEventRow[];
  },
  async openRequestForLease(userId, leaseId) {
    return must(await admin.from('sign_requests').select('*').eq('user_id', userId).eq('lease_id', leaseId).eq('status', 'en_cours').maybeSingle(), 'procédure') as SignRequestRow | null;
  },
  async openRequestForDoc(userId, dossierId, docKey) {
    return must(await admin.from('sign_requests').select('*').eq('user_id', userId).eq('sci_dossier_id', dossierId).eq('doc_key', docKey).eq('status', 'en_cours').maybeSingle(), 'procédure') as SignRequestRow | null;
  },
  async sciDossier(userId, dossierId) {
    return must(await admin.from('sci_dossiers').select('id, name').eq('id', dossierId).eq('user_id', userId).maybeSingle(), 'dossier SCI') as { id: string; name: string } | null;
  },
  async putFile(path, bytes, contentType) {
    const { error } = await admin.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: false });
    if (error) throw new Error(`stockage : ${error.message}`);
  },
  async getFile(path) {
    const { data, error } = await admin.storage.from(BUCKET).download(path);
    if (error || !data) throw new Error(`stockage : ${error?.message ?? 'fichier introuvable'}`);
    return new Uint8Array(await data.arrayBuffer());
  },
  async fileUrl(path, seconds) {
    const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(path, seconds);
    if (error || !data) throw new Error(`stockage : ${error?.message ?? 'lien indisponible'}`);
    return data.signedUrl;
  },
  async landlordSignature(userId) {
    return must(await admin.from('landlord_signatures').select('image, signer_name').eq('user_id', userId).maybeSingle(), 'signature du bailleur') as { image: string; signer_name: string | null } | null;
  },
  async landlordEmail(userId) {
    const { data } = await admin.auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  },
  async lease(userId, leaseId) {
    return must(await admin.from('leases').select('id, property_id').eq('id', leaseId).eq('user_id', userId).maybeSingle(), 'bail') as { id: string; property_id: string } | null;
  },
  async addDocument({ kind, ...d }) {
    // espace de documents plein (formule) : le document signé reste archivé et téléchargeable depuis le suivi des signatures
    const lease = kind === 'bail';
    const { error } = await admin.from('documents').insert({ ...d, category: lease ? 'bail' : 'autre', mime_type: 'application/pdf', shared_with_tenant: lease,
      ...(lease ? {} : { notes: 'Document du dossier de création de SCI, signé électroniquement (dossier de preuve en fin de document).' }) });
    if (error) { console.error('signature : document', error.message); return null; }
    return d.id;
  },
};

const emailOn = env('EMAIL_ENABLED').trim().toLowerCase() === 'true' && !!env('RESEND_API_KEY').trim() && !!env('EMAIL_FROM').trim();
const appUrl = (env('APP_URL') || 'https://immo-zen.fr/app/').replace(/\/?$/, '/');
const esign = createEsign({
  store, pdfLib, appUrl,
  ...(emailOn ? { mail: resendSender(env('RESEND_API_KEY').trim(), env('EMAIL_FROM').trim(), env('EMAIL_REPLY_TO').trim() || undefined) } : {}),
  html: (subject, text) => renderEmailHtml(subject, text, logoUrl(appUrl)),
});

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const meta = {
    ip: (req.headers.get('x-forwarded-for') ?? req.headers.get('cf-connecting-ip') ?? '').split(',')[0]!.trim().slice(0, 100) || null,
    userAgent: req.headers.get('user-agent')?.slice(0, 400) ?? null,
  };
  const action = String(body.action ?? '');
  const token = String(body.token ?? '');
  try {
    // ---------- locataire (lien personnel)
    if (action === 'view') return reply(200, await esign.view(token, meta));
    if (action === 'code') return reply(200, await esign.sendCode(token, meta));
    if (action === 'sign') return reply(200, await esign.sign(token, meta, { code: String(body.code ?? ''), image: String(body.image ?? ''), consent: body.consent === true }));

    // ---------- bailleur (compte connecté)
    const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    const { data: auth } = await admin.auth.getUser(jwt);
    const user = auth.user;
    if (!user) return reply(401, { error: 'Session expirée : reconnectez-vous.' });
    if (action === 'create') {
      const b = body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      if (typeof b.pdf_b64 !== 'string' || b.pdf_b64.length > 7_500_000) return reply(400, { error: 'Document PDF invalide ou trop volumineux (5 Mo au plus).' });
      return reply(200, await esign.create(user.id, meta, {
        lease_id: String(b.lease_id ?? ''), title: String(b.title ?? ''), file_name: String(b.file_name ?? 'bail.pdf'), landlord_name: String(b.landlord_name ?? ''),
        pdf: b64ToBytes(b.pdf_b64), boxes: Array.isArray(b.boxes) ? b.boxes : [],
        landlord: { email: String(b.landlord?.email || user.email || ''), box: Number(b.landlord?.box ?? 0) },
        tenants: Array.isArray(b.tenants) ? b.tenants.map((t: Record<string, unknown>) => ({ tenant_id: t.tenant_id ? String(t.tenant_id) : null, name: String(t.name ?? ''), email: String(t.email ?? ''), box: Number(t.box) })) : [],
      }));
    }
    if (action === 'create_doc') {
      const b = body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      if (typeof b.pdf_b64 !== 'string' || b.pdf_b64.length > 7_500_000) return reply(400, { error: 'Document PDF invalide ou trop volumineux (5 Mo au plus).' });
      return reply(200, await esign.createDoc(user.id, meta, {
        dossier_id: String(b.dossier_id ?? ''), doc_key: String(b.doc_key ?? ''), kind: String(b.kind ?? '') as 'statuts',
        title: String(b.title ?? ''), file_name: String(b.file_name ?? 'document.pdf'), owner_name: String(b.owner_name ?? ''),
        pdf: b64ToBytes(b.pdf_b64), boxes: Array.isArray(b.boxes) ? b.boxes : [],
        self: b.self ? { email: String(b.self.email || user.email || ''), box: Number(b.self.box) } : null,
        signers: Array.isArray(b.signers) ? b.signers.map((t: Record<string, unknown>) => ({ name: String(t.name ?? ''), email: String(t.email ?? ''), box: Number(t.box) })) : [],
      }));
    }
    if (action === 'remind') return reply(200, await esign.remind(user.id, meta, String(body.signer_id ?? '')));
    if (action === 'cancel') { await esign.cancel(user.id, meta, String(body.request_id ?? '')); return reply(200, { ok: true }); }
    if (action === 'finalize') return reply(200, await esign.retryFinalize(user.id, String(body.request_id ?? '')));
    return reply(400, { error: 'Action inconnue.' });
  } catch (e) {
    if (e instanceof EsignError) return reply(e.status, { error: e.message });
    console.error('signature', action, e instanceof Error ? e.message : e);
    return reply(500, { error: 'La signature n’a pas pu être enregistrée : réessayez dans quelques minutes.' });
  }
});
