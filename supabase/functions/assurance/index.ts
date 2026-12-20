// Immo-Zen – attestations d'assurance des locataires par lien (Supabase Edge Function, Deno).
//
// Appelée par le locataire, sans compte, avec le jeton du lien reçu par e-mail :
//   { action: 'info', token }                                  demande (logement, bailleur, état)
//   { action: 'start', token, file: { name, type, size } }     lien d'envoi signé du fichier
//   { action: 'complete', token, upload_token, valid_until }   fichier vérifié, rangé dans les documents du bailleur
// Le bailleur, lui, crée ses demandes par la fonction SQL iz_request_insurance et les lit directement (RLS).
//
// Toutes les écritures passent par le rôle service ; le fichier va dans le stockage privé « documents »,
// dossier <bailleur>/assurance/<demande>/, lisible par le seul bailleur.
// Secrets : APP_URL, EMAIL_ENABLED, RESEND_API_KEY, EMAIL_FROM, EMAIL_REPLY_TO
//   (+ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY fournis par Supabase).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createInsurance, InsuranceError, type FileDecl, type InsuranceContext, type InsuranceRequestRow, type InsuranceStore } from '../_shared/assurance.ts';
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

const store: InsuranceStore = {
  async requestByToken(token) { return must(await admin.from('insurance_requests').select('*').eq('token', token).maybeSingle(), 'demande') as InsuranceRequestRow | null; },
  async updateRequest(id, patch) { must(await admin.from('insurance_requests').update(patch).eq('id', id), 'demande'); },
  async context(r) {
    const t = must(await admin.from('tenants').select('first_name, last_name').eq('id', r.tenant_id).eq('user_id', r.user_id).maybeSingle(), 'locataire');
    const p = must(await admin.from('properties').select('title, address, zip, city').eq('id', r.property_id).eq('user_id', r.user_id).maybeSingle(), 'bien');
    const l = must(await admin.from('leases').select('label, landlord_name').eq('id', r.lease_id).eq('user_id', r.user_id).maybeSingle(), 'bail');
    return t && p && l ? { tenant: t, property: p, lease: l } as InsuranceContext : null;
  },
  async uploadTarget(path) {
    const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new Error(`stockage : ${error?.message ?? 'lien d’envoi indisponible'}`);
    return { url: data.signedUrl, token: data.token };
  },
  async objectSize(path) {
    const i = path.lastIndexOf('/');
    const { data, error } = await admin.storage.from(BUCKET).list(path.slice(0, i), { search: path.slice(i + 1), limit: 5 });
    if (error) throw new Error(`stockage : ${error.message}`);
    const o = (data ?? []).find((x) => x.name === path.slice(i + 1));
    return o ? Number((o.metadata as { size?: number } | null)?.size ?? 0) || null : null;
  },
  async insertDocument(row) {
    const { error } = await admin.from('documents').insert(row);
    if (error) {
      // espace de la formule du bailleur plein : message clair pour le locataire, fichier retiré
      if ((error as { hint?: string }).hint === 'iz_plan_limit') {
        await admin.storage.from(BUCKET).remove([row.storage_path]).catch(() => undefined);
        throw new InsuranceError('L’espace de documents de votre bailleur est plein : envoyez-lui votre attestation directement.', 507);
      }
      throw new Error(`document : ${error.message}`);
    }
  },
  async landlordEmail(userId) {
    const { data } = await admin.auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  },
};

const emailOn = env('EMAIL_ENABLED').trim().toLowerCase() === 'true' && !!env('RESEND_API_KEY').trim() && !!env('EMAIL_FROM').trim();
const appUrl = (env('APP_URL') || 'https://immo-zen.fr/app/').replace(/\/?$/, '/');
const engine = createInsurance({
  store, appUrl,
  ...(emailOn ? { mail: resendSender(env('RESEND_API_KEY').trim(), env('EMAIL_FROM').trim(), env('EMAIL_REPLY_TO').trim() || undefined) } : {}),
  html: (subject, text) => renderEmailHtml(subject, text, logoUrl(appUrl)),
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const token = String(body.token ?? '');
  try {
    if (action === 'info') return reply(200, await engine.info(token));
    if (action === 'start') {
      const f = body.file as FileDecl | undefined;
      if (!f || typeof f.name !== 'string') return reply(400, { error: 'Fichier manquant.' });
      return reply(200, await engine.start(token, { name: String(f.name).slice(0, 200), type: String(f.type ?? ''), size: Number(f.size) }));
    }
    if (action === 'complete') {
      const v = typeof body.valid_until === 'string' && body.valid_until ? body.valid_until : null;
      return reply(200, await engine.complete(token, String(body.upload_token ?? ''), v));
    }
    return reply(400, { error: 'Action inconnue.' });
  } catch (e) {
    if (e instanceof InsuranceError) return reply(e.status, { error: e.message });
    console.error('assurance', action, e instanceof Error ? e.message : e);
    return reply(500, { error: 'Votre attestation n’a pas pu être enregistrée : réessayez dans quelques minutes.' });
  }
});
