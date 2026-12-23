// Immo-Zen – assistant IA (Supabase Edge Function, Deno), basé sur l'API Claude.
// - explique le fonctionnement de l'application (aide intégrée, _shared/help.ts) ;
// - lit, en lecture seule et avec la session de l'utilisateur (règles RLS), ses biens, baux, loyers, quittances,
//   crédits, cash-flow, révisions, simulations, dépenses et documents ;
// - prépare l'ajout d'un bien en prospection (lien d'annonce lu par la fonction « annonce », ou description) et d'une dépense,
//   l'enregistrement d'un loyer reçu, une quittance, une relance, une révision ou un bail :
//   rien n'est écrit par le serveur, l'application affiche la proposition et l'utilisateur la valide.
// Quota quotidien par compte selon la formule (_shared/assistantAgent.ts), partagé avec la lecture d'annonces et de justificatifs.
// Secrets : ANTHROPIC_API_KEY (obligatoire ; sans elle, l'application se rabat sur l'aide intégrée),
// ASSISTANT_MODEL (défaut claude-opus-5-5), ASSISTANT_EFFORT (défaut low), ASSISTANT_DAILY_LIMIT (plafond unique, facultatif).
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
// Le cœur (core.ts) réutilise src/domain : il est regroupé dans core.bundle.js par scripts/build-functions.mjs
// avant le déploiement (voir .github/workflows/supabase-functions.yml).
import {
  accountLeases, accountView, agentContext, agentSystem, AGENT_TOOLS, assistantDailyLimit, chatToMessages, createSupabaseMarket, LEASE_STATE_TABLES, locate, marketRentView, runAgent,
  TABLE_COLUMNS, TOPIC_TABLES,
} from './core.bundle.js';

// types locaux : importer ceux de core.ts ferait suivre src/domain au déploiement
type AccountTable = keyof typeof TABLE_COLUMNS;
type AccountRows = Record<string, unknown[]>;
type DataInput = { sujet: keyof typeof TOPIC_TABLES; periode: string | null; bien: string | null };

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: cors });
const SYSTEM = agentSystem();
const LOOSE_TOOLS = AGENT_TOOLS.map(({ strict: _s, ...t }) => t);
/** Passe à vrai si l'API refuse les outils en mode strict (jusqu'au redémarrage de la fonction). */
let looseTools = false;
/** Modèles qui acceptent le repli automatique côté serveur en cas de refus (paramètre fallbacks). */
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5)/;
const EFFORTS = ['low', 'medium', 'high'] as const;
const PAGE = 1000;
const todayParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Colonnes de tri des lectures par pages (à défaut : id). */
const ORDER: Record<string, string[]> = { settings: ['user_id'], leaseTenants: ['lease_id', 'tenant_id'] };

/** Lecture paresseuse des tables du compte (une fois par question), avec la session de l'utilisateur. */
function accountReader(asUser: SupabaseClient) {
  const cache = new Map<AccountTable, Promise<unknown[]>>();
  const load = (t: AccountTable) => {
    if (!cache.has(t)) {
      const [table, cols] = TABLE_COLUMNS[t];
      cache.set(t, (async () => {
        // la base renvoie 1 000 lignes au plus par lecture : pages successives, dans un ordre stable
        const out: unknown[] = [];
        const order = ORDER[t] ?? ['id'];
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await order.reduce((q, c) => q.order(c), asUser.from(table).select(cols)).range(from, from + PAGE - 1);
          // une lecture qui échoue ne doit pas passer pour un compte vide
          if (error) { console.error('assistant lecture', table, error.message); throw new Error('Lecture des données impossible pour le moment.'); }
          out.push(...(data ?? []));
          if ((data ?? []).length < PAGE) return out;
        }
      })());
    }
    return cache.get(t)!;
  };
  return {
    async rows(tables: AccountTable[]): Promise<AccountRows> {
      const out: Record<string, unknown[]> = {};
      await Promise.all(tables.map(async (t) => { out[t] = await load(t); }));
      return out;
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
      call: async (messages: unknown[]) => {
        const request = (tools: unknown) => client.beta.messages.create({
          model,
          max_tokens: 4000,
          output_config: { effort },
          ...(FALLBACK_MODELS.test(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
          tools: tools as Anthropic.Beta.BetaTool[],
          system: [
            { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: agentContext(today, page) },
          ],
          messages: messages as Anthropic.Beta.BetaMessageParam[],
          metadata: { user_id: auth.user!.id },
        });
        const res = await request(looseTools ? LOOSE_TOOLS : AGENT_TOOLS).catch((e: unknown) => {
          // schémas stricts refusés par l'API (limites de complexité) : même demande sans le mode strict, les valeurs étant de toute façon contrôlées
          if (looseTools || !(e instanceof Anthropic.BadRequestError) || !/schema|strict|grammar|tools?\b/i.test(e.message)) throw e;
          console.error('assistant : outils stricts refusés', e.message.slice(0, 300));
          looseTools = true;
          return request(LOOSE_TOOLS);
        });
        return res;
      },
      readData: async ({ sujet, periode, bien }: DataInput) => accountView(await reader.rows(TOPIC_TABLES[sujet]), sujet, { periode, bien, today }),
      readListing: async (url: string) => {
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
      ownedProperties: async () => ((await reader.rows(['properties'])).properties as { id: string; title: string; status: string; usage?: string | null }[])
        .filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif').map((p) => ({ id: p.id, title: p.title })),
      leases: async () => accountLeases(await reader.rows(LEASE_STATE_TABLES), today),
      marketRent: (input: unknown) => marketRentView(input, today, { locate, rentData: createSupabaseMarket(asUser as never).rentData }),
      today,
    });
    return reply(200, { answer: result.answer, proposals: result.proposals, links: result.links });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return reply(429, { error: 'L’assistant est très sollicité : réessayez dans une minute.' });
    if (e instanceof Anthropic.AuthenticationError) { console.error('assistant : clé d’API refusée'); return reply(503, { error: 'Assistant non configuré.' }); }
    if (e instanceof Anthropic.APIError) console.error('assistant', e.status, e.message.slice(0, 300));
    else console.error('assistant', e instanceof Error ? e.message : e);
    return reply(502, { error: 'L’assistant n’a pas répondu. Réessayez dans un instant.' });
  }
});
