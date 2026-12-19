// Immo-Zen – assistant IA (Supabase Edge Function, Deno), basé sur l'API Claude.
// - explique le fonctionnement de l'application (aide intégrée, _shared/help.ts) ;
// - lit, en lecture seule et avec la session de l'utilisateur (règles RLS), ses biens, baux, loyers, dépenses et documents ;
// - prépare l'ajout d'un bien en prospection (lien d'annonce lu par la fonction « annonce », ou description) et d'une dépense :
//   rien n'est écrit par le serveur, l'application affiche la proposition et l'utilisateur la valide.
// Quota quotidien par compte selon la formule (_shared/assistantAgent.ts), partagé avec la lecture d'annonces et de justificatifs.
// Secrets : ANTHROPIC_API_KEY (obligatoire ; sans elle, l'application se rabat sur l'aide intégrée),
// ASSISTANT_MODEL (défaut claude-opus-5-5), ASSISTANT_EFFORT (défaut low), ASSISTANT_DAILY_LIMIT (plafond unique, facultatif).
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import {
  accountView, agentContext, agentSystem, AGENT_TOOLS, assistantDailyLimit, chatToMessages, runAgent, TABLE_COLUMNS, TOPIC_TABLES,
  type AccountRows, type AccountTable, type AgentMessage, type AgentResponse,
} from '../_shared/assistantAgent.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: cors });
const SYSTEM = agentSystem();
/** Modèles qui acceptent le repli automatique côté serveur en cas de refus (paramètre fallbacks). */
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5)/;
const EFFORTS = ['low', 'medium', 'high'] as const;
const todayParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Lecture paresseuse des tables du compte (une fois par question), avec la session de l'utilisateur. */
function accountReader(asUser: SupabaseClient) {
  const cache = new Map<AccountTable, Promise<unknown[]>>();
  const load = (t: AccountTable) => {
    if (!cache.has(t)) {
      const [table, cols] = TABLE_COLUMNS[t];
      cache.set(t, (async () => {
        const { data, error } = await asUser.from(table).select(cols).limit(5000);
        if (error) { console.error('assistant lecture', table, error.message); return []; }
        return data ?? [];
      })());
    }
    return cache.get(t)!;
  };
  return {
    async rows(tables: AccountTable[]): Promise<Partial<AccountRows>> {
      const out: Record<string, unknown[]> = {};
      await Promise.all(tables.map(async (t) => { out[t] = await load(t); }));
      return out as Partial<AccountRows>;
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return reply(503, { error: 'Assistant non configuré.' });

  const authHeader = req.headers.get('authorization') ?? '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '');
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const { data: auth } = await admin.auth.getUser(jwt);
  if (!auth.user) return reply(401, { error: 'Session expirée : reconnectez-vous.' });
  // client « utilisateur » : toutes les lectures passent par les règles RLS du compte
  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });

  const body = await req.json().catch(() => ({})) as { messages?: unknown; page?: unknown };
  const history = chatToMessages(body.messages);
  if (!history.length || history.at(-1)!.role !== 'user') return reply(400, { error: 'Question manquante.' });

  // quota quotidien par compte, selon la formule (fuseau de Paris)
  const { data: plan } = await asUser.rpc('iz_my_plan');
  const limit = assistantDailyLimit(plan as { tier?: string; enforce?: boolean } | null, env('ASSISTANT_DAILY_LIMIT'));
  const { data: allowed, error: qErr } = await admin.rpc('iz_assistant_take', { p_user: auth.user.id, p_limit: limit });
  if (qErr) return reply(500, { error: 'Quota indisponible.' });
  if (allowed === false) return reply(429, { error: `Limite de ${limit} questions par jour atteinte pour votre formule : réessayez demain, ou consultez l’aide intégrée.` });

  const today = todayParis();
  const page = typeof body.page === 'string' ? body.page.slice(0, 40) : '';
  const model = env('ASSISTANT_MODEL') || 'claude-opus-5-5';
  const effort = EFFORTS.find((e) => e === env('ASSISTANT_EFFORT')) ?? 'low';
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 60_000 });
  const reader = accountReader(asUser);

  try {
    const result = await runAgent(history, {
      call: async (messages: AgentMessage[]) => {
        const res = await client.beta.messages.create({
          model,
          max_tokens: 4000,
          output_config: { effort },
          ...(FALLBACK_MODELS.test(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
          tools: AGENT_TOOLS as unknown as Anthropic.Beta.BetaTool[],
          system: [
            { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: agentContext(today, page) },
          ],
          messages: messages as Anthropic.Beta.BetaMessageParam[],
          metadata: { user_id: auth.user!.id },
        });
        return res as unknown as AgentResponse;
      },
      readData: async ({ sujet, periode, bien }) => accountView(await reader.rows(TOPIC_TABLES[sujet]), sujet, { periode, bien, today }),
      readListing: async (url) => {
        // même lecture que l'écran « Ajouter depuis une annonce » (fonction « annonce », session de l'utilisateur)
        const r = await fetch(`${env('SUPABASE_URL')}/functions/v1/annonce`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${jwt}`, apikey: env('SUPABASE_ANON_KEY'), 'content-type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        const json = await r.json().catch(() => ({})) as { listing?: Record<string, unknown>; url?: string; error?: string; blocked?: boolean };
        if (!r.ok || !json.listing) {
          return JSON.stringify({ lu: false, erreur: json.error ?? `Lecture impossible (erreur ${r.status}).`,
            conseil: 'Proposez quand même la fiche avec le lien (le bouton « Lire l’annonce dans la fiche » réessaiera depuis l’application), ou demandez à l’utilisateur de coller le texte de l’annonce.' });
        }
        const { sources: _s, description, ...listing } = json.listing;
        return JSON.stringify({ lu: true, url: json.url ?? url, annonce: { ...listing, description: typeof description === 'string' ? description.slice(0, 1500) : null } });
      },
      ownedProperties: async () => ((await reader.rows(['properties'])).properties ?? [])
        .filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif').map((p) => ({ id: p.id, title: p.title })),
    });
    return reply(200, { answer: result.answer, proposals: result.proposals });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return reply(429, { error: 'L’assistant est très sollicité : réessayez dans une minute.' });
    if (e instanceof Anthropic.AuthenticationError) { console.error('assistant : clé d’API refusée'); return reply(503, { error: 'Assistant non configuré.' }); }
    if (e instanceof Anthropic.APIError) console.error('assistant', e.status, e.message.slice(0, 300));
    else console.error('assistant', e instanceof Error ? e.message : e);
    return reply(502, { error: 'L’assistant n’a pas répondu. Réessayez dans un instant.' });
  }
});
