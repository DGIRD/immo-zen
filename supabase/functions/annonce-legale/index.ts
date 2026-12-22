// Immo-Zen – annonce légale de constitution des SCI clé en main, commandée chez Pappers Services (Supabase Edge Function, Deno).
//
// Réservée à l'administrateur (session vérifiée, iz_is_admin). Actions (POST) :
//   { action: 'preparer', dossier }                                         → département, journaux, types, commandes passées
//   { action: 'devis', dossier, id_journal, id_annonce, contenu }           → prix HT, dates de parution et de bouclage
//   { action: 'commander', dossier, id_journal, journal, id_annonce, type_label, contenu, date_publication? }
//   { action: 'suivre', dossier }                                           → statut relu, attestation et justificatif rangés
//   { action: 'kbis', dossier, pdf_b64 }                                    → Kbis rangé chez le client et dans le dossier
//
// Secrets : PAPPERS_SERVICES_MODE (« test » par défaut, « production » pour publier réellement),
//   PAPPERS_SERVICES_API_KEY_TEST (clé de préproduction), PAPPERS_SERVICES_API_KEY (clé de production).
// En production, chaque commande débite le solde prépayé du compte Pappers Services.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { pappersClient, pappersConfig, PappersError } from '../_shared/pappers.ts';
import { annonceEngine, AnnonceError, type OrderRow, type Store } from '../_shared/annonceLegale.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: cors });
const BUCKET = 'documents';
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });

  const authHeader = req.headers.get('authorization') ?? '';
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const { data: auth } = await admin.auth.getUser(authHeader.replace(/^Bearer\s+/i, ''));
  if (!auth.user) return reply(401, { error: 'Session expirée : reconnectez-vous.' });
  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false }, global: { headers: { Authorization: authHeader } } });
  const { data: isAdmin } = await asUser.rpc('iz_is_admin');
  if (isAdmin !== true) return reply(403, { error: 'Réservé à l’administrateur.' });

  const store: Store = {
    async dossier(id) {
      const { data, error } = await admin.from('sci_dossiers').select('id, user_id, name, status, data').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
    async orders(dossierId) {
      const { data, error } = await admin.from('legal_notice_orders').select('*').eq('dossier_id', dossierId).order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as OrderRow[];
    },
    async lock(row) {
      const { data, error } = await admin.from('legal_notice_orders').insert(row).select('*').single();
      if (error?.code === '23505') return null;
      if (error) throw new Error(error.message);
      return data as OrderRow;
    },
    async update(id, patch) {
      const { data, error } = await admin.from('legal_notice_orders').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('*').single();
      if (error) throw new Error(error.message);
      return data as OrderRow;
    },
    async saveDocument(userId, path, bytes, title, notes) {
      const up = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: true });
      if (up.error) throw new Error(`Stockage : ${up.error.message}`);
      const { data: existing } = await admin.from('documents').select('id').eq('storage_path', path).maybeSingle();
      if (existing) return { doc: existing.id as string, path, title };
      const { data, error } = await admin.from('documents')
        .insert({ user_id: userId, category: 'autre', title, storage_path: path, mime_type: 'application/pdf', size_bytes: bytes.length, notes })
        .select('id').single();
      if (error) throw new Error(`Documents : ${error.message}`);
      return { doc: data.id as string, path, title };
    },
    async setPiece(dossierId, key, piece) {
      const { data, error } = await admin.from('sci_dossiers').select('pieces').eq('id', dossierId).single();
      if (error) throw new Error(error.message);
      const pieces = { ...(data.pieces as Record<string, unknown>), [key]: piece };
      const res = await admin.from('sci_dossiers').update({ pieces }).eq('id', dossierId);
      if (res.error) throw new Error(res.error.message);
    },
    async markAnnonce(dossierId, note) {
      // avec la session de l'administrateur : la RPC vérifie le rôle, ajoute l'étape et prévient le client
      const { error } = await asUser.rpc('iz_admin_sci_dossier', { p_dossier: dossierId, p_status: 'annonce', p_note: note });
      if (error) throw new Error(`Étape du dossier : ${error.message}`);
    },
  };
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const dossier = str(body.dossier);
  if (!/^[0-9a-f-]{36}$/i.test(dossier)) return reply(400, { error: 'Dossier manquant.' });

  // Kbis reçu du greffe : rangé dans les documents du client et dans le dossier (sans Pappers)
  if (body.action === 'kbis') {
    try {
      const d = await store.dossier(dossier);
      if (!d) return reply(404, { error: 'Dossier introuvable.' });
      const b64 = str(body.pdf_b64);
      if (!b64 || b64.length > 14_000_000) return reply(400, { error: 'Kbis PDF manquant ou trop lourd (10 Mo au plus).' });
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') return reply(400, { error: 'Le Kbis doit être un PDF.' });
      const piece = await store.saveDocument(d.user_id, `${d.user_id}/sci/${d.id}/kbis.pdf`, bytes, `Kbis de ${d.name}`, 'Extrait Kbis de la SCI, transmis par Immo-Zen après l’immatriculation.');
      await store.setPiece(d.id, 'kbis', piece);
      return reply(200, { piece });
    } catch (e) {
      console.error('annonce-legale kbis', e);
      return reply(500, { error: `Erreur interne : ${(e as Error).message}` });
    }
  }

  const cfg = pappersConfig((k) => Deno.env.get(k));
  if ('error' in cfg) return reply(503, { error: cfg.error });
  const engine = annonceEngine({ client: pappersClient({ ...cfg, fetch: (u, i) => fetch(u, i) }), store, adminId: auth.user.id });
  try {
    switch (body.action) {
      case 'preparer': return reply(200, await engine.prepare(dossier));
      case 'devis': return reply(200, { mode: engine.mode, devis: await engine.quote({ dossier, id_journal: str(body.id_journal), id_annonce: str(body.id_annonce), contenu: str(body.contenu) }) });
      case 'commander': return reply(200, {
        mode: engine.mode,
        order: await engine.order({
          dossier, id_journal: str(body.id_journal), journal: str(body.journal) || null, id_annonce: str(body.id_annonce),
          type_label: str(body.type_label) || null, contenu: str(body.contenu), date_publication: str(body.date_publication) || null,
        }),
      });
      case 'suivre': return reply(200, { mode: engine.mode, order: await engine.refresh(dossier) });
      default: return reply(400, { error: 'Action inconnue.' });
    }
  } catch (e) {
    if (e instanceof AnnonceError || e instanceof PappersError) return reply(e.status, { error: e.message });
    console.error('annonce-legale', e);
    return reply(500, { error: `Erreur interne : ${(e as Error).message}` });
  }
});
