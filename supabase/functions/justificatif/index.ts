// Immo-Zen – lecture d'un justificatif de dépense (photo d'un ticket de caisse, facture PDF) pour préremplir une ligne de dépense,
// ou (kind « piece ») d'une pièce du dossier de création de SCI (pièce d'identité, justificatif de domicile, Kbis) pour préremplir
// le questionnaire (Supabase Edge Function, Deno). Le fichier est lu par Claude puis oublié : il n'est ni enregistré ni journalisé ici
// (le justificatif est rangé dans Documents par l'application, une fois la dépense validée).
// Secrets : ANTHROPIC_API_KEY (obligatoire pour cette fonction), RECEIPT_MODEL (défaut claude-haiku-5-5),
// ASSISTANT_DAILY_LIMIT (plafond unique qui remplace le quota par formule, partagé avec l'assistant et la lecture d'annonces).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { assistantDailyLimit } from '../_shared/assistantQuota.ts';
import { PIECE_AI_PROMPT, PIECE_AI_SCHEMA, sanitizePiece } from '../_shared/identityDoc.ts';
import { RECEIPT_AI_PROMPT, RECEIPT_AI_SCHEMA, RECEIPT_MAX_BYTES, RECEIPT_MEDIA, sanitizeReceipt, type ReceiptMedia } from '../_shared/receipt.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: cors });

/** Lecture par Claude : image ou PDF, réponse au format JSON imposé (sorties structurées), vérifiée avant usage. */
async function aiRead(data: string, media: ReceiptMedia, key: string, piece: boolean): Promise<Record<string, unknown> | null> {
  const file = media === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: media, data } }
    : { type: 'image', source: { type: 'base64', media_type: media, data } };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(55_000),
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env('RECEIPT_MODEL') || 'claude-haiku-5-5',
      max_tokens: 4000,
      system: piece ? PIECE_AI_PROMPT : RECEIPT_AI_PROMPT,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: piece ? PIECE_AI_SCHEMA : RECEIPT_AI_SCHEMA } },
      messages: [{ role: 'user', content: [file, { type: 'text', text: piece ? 'Lis cette pièce.' : 'Lis ce justificatif de dépense.' }] }],
    }),
  });
  if (!res.ok) { console.error('justificatif ia', res.status, (await res.text()).slice(0, 200)); return null; }
  const json = await res.json() as { stop_reason?: string; content?: { type: string; text?: string }[] };
  if (json.stop_reason === 'refusal' || json.stop_reason === 'max_tokens') { console.error('justificatif ia', json.stop_reason); return null; }
  const out = (json.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  const m = out.match(/\{[\s\S]*\}/);
  try { return m ? JSON.parse(m[0]) as Record<string, unknown> : null; } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return reply(503, { error: 'Lecture automatique des justificatifs non configurée.' });
  const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const { data: auth } = await sb.auth.getUser(req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '');
  if (!auth.user) return reply(401, { error: 'Session expirée : reconnectez-vous.' });

  const body = await req.json().catch(() => ({})) as { data?: unknown; media_type?: unknown; kind?: unknown };
  const piece = body.kind === 'piece';
  const media = RECEIPT_MEDIA.includes(body.media_type as ReceiptMedia) ? body.media_type as ReceiptMedia : null;
  const data = typeof body.data === 'string' ? body.data.replace(/^data:[^,]*,/, '') : '';
  if (!media || !data || !/^[A-Za-z0-9+/]+=*$/.test(data.slice(0, 200))) return reply(400, { error: 'Fichier illisible : photo (JPEG, PNG, WebP) ou PDF attendu.' });
  if (data.length * 0.75 > RECEIPT_MAX_BYTES) return reply(413, { error: 'Fichier trop lourd pour la lecture automatique (4 Mo au plus) : complétez la ligne à la main.' });

  // quota quotidien partagé avec l'assistant : chaque justificatif lu compte pour une demande
  const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const { data: plan } = await asUser.rpc('iz_my_plan');
  const limit = assistantDailyLimit(plan as { tier?: string; enforce?: boolean } | null, env('ASSISTANT_DAILY_LIMIT'));
  const { data: allowed, error: qErr } = await sb.rpc('iz_assistant_take', { p_user: auth.user.id, p_limit: limit });
  if (!qErr && allowed === false) return reply(429, { error: `Limite de ${limit} lectures automatiques par jour atteinte : complétez les lignes à la main, ou réessayez demain.` });

  const raw = await aiRead(data, media, key, piece).catch((e) => { console.error('justificatif', e instanceof Error ? e.message : e); return null; });
  if (!raw) return reply(502, { error: piece ? 'Lecture automatique impossible pour ce document : remplissez les champs à la main.' : 'Lecture automatique impossible pour ce fichier : complétez la ligne à la main.' });
  return reply(200, piece ? { piece: sanitizePiece(raw) } : { receipt: sanitizeReceipt(raw) });
});
