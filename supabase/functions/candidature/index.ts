// Immo-Zen – candidatures des locataires par lien public (Supabase Edge Function, Deno).
//
// Appelée par le candidat, sans compte, avec le jeton du lien diffusé par le bailleur :
//   { action: 'link', token }                              présentation du logement
//   { action: 'submit', token, application }               dossier créé, liens d'envoi signés des justificatifs
//   { action: 'complete', application_id, upload_token }   fichiers vérifiés, dossier transmis au bailleur
// Le bailleur, lui, lit ses liens et dossiers directement (RLS) : il ne passe pas par cette fonction.
//
// Toutes les écritures passent par le rôle service ; les justificatifs vont dans le stockage privé « documents »,
// dossier <bailleur>/candidatures/<dossier>/, lisible par le seul bailleur.
// Secrets : APP_URL, EMAIL_ENABLED, RESEND_API_KEY, EMAIL_FROM, EMAIL_REPLY_TO
//   (+ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY fournis par Supabase).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createCandidature, CandidatureError, type ApplicationInput, type CandidatureStore, type ApplicationRow, type FileRow, type LinkRow, type PersonRow, type PropertyInfo } from '../_shared/candidature.ts';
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

const store: CandidatureStore = {
  async linkByToken(token) { return must(await admin.from('application_links').select('*').eq('token', token).maybeSingle(), 'lien') as LinkRow | null; },
  async property(userId, propertyId) {
    return must(await admin.from('properties').select('title, address, zip, city, property_type, surface, rooms').eq('id', propertyId).eq('user_id', userId).maybeSingle(), 'bien') as PropertyInfo | null;
  },
  async recentFromIp(ip, since) {
    const { count, error } = await admin.from('rental_applications').select('id', { count: 'exact', head: true }).eq('ip', ip).gte('created_at', since);
    if (error) throw new Error(`dossiers : ${error.message}`);
    return count ?? 0;
  },
  async countForLink(linkId) {
    const { count, error } = await admin.from('rental_applications').select('id', { count: 'exact', head: true }).eq('link_id', linkId);
    if (error) throw new Error(`dossiers : ${error.message}`);
    return count ?? 0;
  },
  async insertApplication(r) {
    const { purge_after: _p, submitted_at: _s, decided_at: _d, ...row } = r; // calculés par la base
    must(await admin.from('rental_applications').insert(row), 'dossier');
  },
  async updateApplication(id, patch) { must(await admin.from('rental_applications').update(patch).eq('id', id), 'dossier'); },
  async application(id) { return must(await admin.from('rental_applications').select('*').eq('id', id).maybeSingle(), 'dossier') as ApplicationRow | null; },
  async insertPeople(rows) {
    // garants après leur candidat (clé étrangère candidate_id)
    must(await admin.from('application_people').insert(rows.filter((r) => r.role === 'candidat')), 'candidats');
    const g = rows.filter((r) => r.role === 'garant');
    if (g.length) must(await admin.from('application_people').insert(g), 'garants');
  },
  async people(applicationId) { return must(await admin.from('application_people').select('*').eq('application_id', applicationId), 'personnes') as PersonRow[]; },
  async insertFiles(rows) { if (rows.length) must(await admin.from('application_files').insert(rows), 'justificatifs'); },
  async files(applicationId) { return must(await admin.from('application_files').select('*').eq('application_id', applicationId), 'justificatifs') as FileRow[]; },
  async updateFile(id, patch) { must(await admin.from('application_files').update(patch).eq('id', id), 'justificatif'); },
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
  async landlordEmail(userId) {
    const { data } = await admin.auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  },
};

const emailOn = env('EMAIL_ENABLED').trim().toLowerCase() === 'true' && !!env('RESEND_API_KEY').trim() && !!env('EMAIL_FROM').trim();
const appUrl = (env('APP_URL') || 'https://immo-zen.fr/app/').replace(/\/?$/, '/');
const engine = createCandidature({
  store, appUrl,
  ...(emailOn ? { mail: resendSender(env('RESEND_API_KEY').trim(), env('EMAIL_FROM').trim(), env('EMAIL_REPLY_TO').trim() || undefined) } : {}),
  html: (subject, text) => renderEmailHtml(subject, text, logoUrl(appUrl)),
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const meta = {
    ip: (req.headers.get('x-forwarded-for') ?? req.headers.get('cf-connecting-ip') ?? '').split(',')[0]!.trim().slice(0, 100) || null,
    userAgent: req.headers.get('user-agent')?.slice(0, 400) ?? null,
  };
  const action = String(body.action ?? '');
  try {
    if (action === 'link') return reply(200, await engine.link(String(body.token ?? '')));
    if (action === 'submit') {
      const a = body.application as ApplicationInput | undefined;
      if (!a || !Array.isArray(a.candidates) || !Array.isArray(a.files)) return reply(400, { error: 'Formulaire incomplet.' });
      return reply(200, await engine.submit(String(body.token ?? ''), meta, a));
    }
    if (action === 'complete') return reply(200, await engine.complete(String(body.application_id ?? ''), String(body.upload_token ?? ''), meta));
    return reply(400, { error: 'Action inconnue.' });
  } catch (e) {
    if (e instanceof CandidatureError) return reply(e.status, { error: e.message, fields: e.fields });
    console.error('candidature', action, e instanceof Error ? e.message : e);
    return reply(500, { error: 'Votre candidature n’a pas pu être enregistrée : réessayez dans quelques minutes.' });
  }
});
