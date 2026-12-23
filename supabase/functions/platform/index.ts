// Immo-Zen – fonctions de la plateforme appelées par l'application (utilisateur connecté).
//  * checkout : page de paiement Stripe pour la formule choisie (l'abonnement n'est activé que par le webhook) ;
//  * pack     : paiement ponctuel du pack fiscal (12 mois), pour un abonné Essentiel ou Patrimoine ;
//  * achat    : paiement unique de la création de SCI (99 € HT, 79 € HT avec Pro) ou du bilan de structuration ;
//  * societes : nombre de sociétés suivies en option (4,90 €/mois chacune), ligne ajoutée à l'abonnement en cours ;
//  * portal   : espace client Stripe (factures, moyen de paiement, résiliation) ; avec « plan » : confirmation directe d'un changement de formule ;
//  * invoice  : lien de téléchargement d'une facture du compte (rubrique « Mes factures ») ;
//  * invite   : invitation d'un utilisateur par e-mail (administrateurs) — l'invité choisit lui-même son mot de passe.
// Secrets : STRIPE_SECRET_KEY, APP_URL (+ SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY fournis par Supabase).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { FOUNDER_CODE, stripeRequest, taxRateParams, usableFounderPromotion, type StripePromotionCode } from '../_shared/stripe.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: cors });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });
  const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const { data: auth } = await admin.auth.getUser(jwt);
  const user = auth.user;
  if (!user) return reply(401, { error: 'Session expirée : reconnectez-vous.' });

  const body = await req.json().catch(() => ({})) as { action?: string; plan?: string; email?: string; id?: string; item?: string; quantity?: number };
  const appUrl = env('APP_URL').replace(/\/?$/, '/');

  try {
    if (body.action === 'invite') {
      // avec la session de l'appelant : la base vérifie le rôle et la double authentification
      const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });
      const { data: isAdmin } = await asUser.rpc('iz_is_admin');
      if (isAdmin !== true) return reply(403, { error: 'Réservé aux administrateurs (code de double authentification compris).' });
      const email = String(body.email ?? '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply(400, { error: 'Adresse e-mail invalide.' });
      const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${appUrl}#/nouveau-mot-de-passe` });
      if (error) return reply(400, { error: error.message });
      await admin.from('admin_audit').insert({ admin_id: user.id, action: 'invitation', details: { email } });
      return reply(200, { ok: true });
    }

    const secret = env('STRIPE_SECRET_KEY');
    if (!secret || !env('APP_URL')) return reply(503, { error: 'Le paiement en ligne n’est pas encore configuré.' });
    const { data: sub } = await admin.from('subscriptions').select('*').eq('user_id', user.id).maybeSingle();

    if (body.action === 'portal') {
      if (!sub?.stripe_customer_id) return reply(400, { error: 'Aucun abonnement Stripe pour ce compte.' });
      const params: Record<string, string | number> = { customer: sub.stripe_customer_id, return_url: `${appUrl}#/abonnement` };
      // changement de formule : l'espace client s'ouvre directement sur la confirmation de la nouvelle offre
      if (body.plan) {
        const { data: target } = await admin.from('plans').select('*').eq('code', body.plan).eq('active', true).eq('kind', 'formule').maybeSingle();
        if (!target?.stripe_price_id) return reply(400, { error: 'Offre indisponible.' });
        if (!sub.stripe_subscription_id || !['active', 'trialing', 'past_due'].includes(sub.status)) return reply(409, { error: 'Aucun abonnement en cours à modifier.' });
        if (sub.plan_code === target.code) return reply(409, { error: 'C’est déjà votre offre actuelle.' });
        const current = await stripeRequest<{ items: { data: { id: string }[] } }>(secret, 'GET', `subscriptions/${sub.stripe_subscription_id}`);
        const item = current.items?.data?.[0]?.id;
        if (!item) return reply(409, { error: 'Abonnement Stripe introuvable : ouvrez l’espace client.' });
        Object.assign(params, {
          'flow_data[type]': 'subscription_update_confirm',
          'flow_data[subscription_update_confirm][subscription]': sub.stripe_subscription_id,
          'flow_data[subscription_update_confirm][items][0][id]': item,
          'flow_data[subscription_update_confirm][items][0][price]': target.stripe_price_id,
          'flow_data[subscription_update_confirm][items][0][quantity]': 1,
          'flow_data[after_completion][type]': 'redirect',
          'flow_data[after_completion][redirect][return_url]': `${appUrl}#/abonnement?retour=formule`,
        });
      }
      const s = await stripeRequest<{ url: string }>(secret, 'POST', 'billing_portal/sessions', params);
      return reply(200, { url: s.url });
    }

    if (body.action === 'invoice') {
      // téléchargement d'une facture : lien PDF frais demandé à Stripe, pour une facture du compte uniquement
      const { data: inv } = await admin.from('billing_invoices').select('id').eq('id', String(body.id ?? '')).eq('user_id', user.id).maybeSingle();
      if (!inv) return reply(404, { error: 'Facture introuvable.' });
      const f = await stripeRequest<{ invoice_pdf?: string | null; hosted_invoice_url?: string | null }>(secret, 'GET', `invoices/${inv.id}`);
      const url = f.invoice_pdf ?? f.hosted_invoice_url;
      if (!url) return reply(409, { error: 'Facture pas encore disponible : réessayez dans quelques instants.' });
      return reply(200, { url });
    }

    if (body.action === 'checkout') {
      const { data: plan } = await admin.from('plans').select('*').eq('code', body.plan ?? '').eq('active', true).eq('kind', 'formule').maybeSingle();
      if (!plan?.stripe_price_id) return reply(400, { error: 'Offre indisponible.' });
      if (sub?.source === 'stripe' && ['active', 'trialing', 'past_due'].includes(sub.status)) return reply(409, { error: 'Un abonnement est déjà en cours : gérez-le depuis l’espace client.' });
      let customer = sub?.stripe_customer_id as string | undefined;
      if (!customer) {
        // factures, reçus et espace client Stripe en français
        const c = await stripeRequest<{ id: string }>(secret, 'POST', 'customers', { email: user.email ?? '', 'metadata[user_id]': user.id, 'preferred_locales[0]': 'fr-FR' });
        customer = c.id;
        await admin.from('subscriptions').upsert({ user_id: user.id, stripe_customer_id: customer, source: 'stripe' }, { onConflict: 'user_id' });
      }
      // offre fondateurs : appliquée d'office aux formules annuelles tant qu'il reste des places ;
      // sinon (mensuel, places épuisées, code absent ou Stripe indisponible), saisie libre d'un code
      let discount: Record<string, string | boolean> = { allow_promotion_codes: true };
      if (plan.billing_interval === 'year') {
        try {
          const promos = await stripeRequest<{ data: StripePromotionCode[] }>(secret, 'GET', 'promotion_codes', { code: FOUNDER_CODE, active: true, limit: 10 });
          const founder = usableFounderPromotion(promos.data ?? []);
          if (founder) discount = { 'discounts[0][promotion_code]': founder.id };
        } catch (e) {
          console.error('offre fondateurs', e instanceof Error ? e.message : e);
        }
      }
      const s = await stripeRequest<{ url: string }>(secret, 'POST', 'checkout/sessions', {
        mode: 'subscription', customer, client_reference_id: user.id,
        'line_items[0][price]': plan.stripe_price_id, 'line_items[0][quantity]': 1, ...taxRateParams(env('STRIPE_TAX_RATE_ID')),
        'subscription_data[metadata][user_id]': user.id, ...discount, locale: 'fr',
        success_url: `${appUrl}#/abonnement?retour=ok`, cancel_url: `${appUrl}#/abonnement?retour=annule`,
      });
      return reply(200, { url: s.url });
    }
    if (body.action === 'pack') {
      const { data: pack } = await admin.from('plans').select('*').eq('code', 'pack_fiscal').eq('active', true).maybeSingle();
      if (!pack?.stripe_price_id) return reply(400, { error: 'Le pack fiscal n’est pas encore proposé.' });
      // éligibilité selon la formule payée (et non l'accès effectif, ouvert à tous pendant la phase de lancement)
      const paying = sub?.source === 'stripe' && ['active', 'trialing', 'past_due'].includes(sub.status);
      const { data: subPlan } = sub?.plan_code ? await admin.from('plans').select('tier').eq('code', sub.plan_code).maybeSingle() : { data: null };
      const tier = subPlan?.tier ?? null;
      if (paying && tier === 'pro') return reply(409, { error: 'La déclaration fiscale est déjà incluse dans la formule Pro.' });
      if (!paying || !['essentiel', 'patrimoine'].includes(String(tier))) return reply(409, { error: 'Le pack fiscal complète une formule Essentiel ou Patrimoine : abonnez-vous d’abord.' });
      const s = await stripeRequest<{ url: string }>(secret, 'POST', 'checkout/sessions', {
        mode: 'payment', customer: sub.stripe_customer_id, client_reference_id: user.id,
        'line_items[0][price]': pack.stripe_price_id, 'line_items[0][quantity]': 1, ...taxRateParams(env('STRIPE_TAX_RATE_ID')),
        'metadata[addon]': 'pack_fiscal', 'metadata[user_id]': user.id, 'payment_intent_data[metadata][addon]': 'pack_fiscal',
        // facture émise pour le pack (envoyée par e-mail et listée dans « Mes factures »)
        'invoice_creation[enabled]': true, 'invoice_creation[invoice_data][metadata][user_id]': user.id,
        'invoice_creation[invoice_data][description]': 'Pack fiscal Immo-Zen : déclaration fiscale pendant 12 mois',
        allow_promotion_codes: true, locale: 'fr',
        success_url: `${appUrl}#/abonnement?retour=pack`, cancel_url: `${appUrl}#/abonnement?retour=annule`,
      });
      return reply(200, { url: s.url });
    }
    const paying = sub?.source === 'stripe' && ['active', 'trialing', 'past_due'].includes(sub.status);
    const tierOf = async () => {
      if (sub?.source === 'manuel' && sub.status === 'active') return sub.manual_tier ?? 'pro';
      if (!paying || !sub?.plan_code) return null;
      const { data } = await admin.from('plans').select('tier').eq('code', sub.plan_code).maybeSingle();
      return data?.tier ?? null;
    };

    if (body.action === 'achat') {
      const item = body.item === 'bilan_structuration' ? 'bilan_structuration' : body.item === 'creation_sci' ? 'creation_sci' : null;
      if (!item) return reply(400, { error: 'Achat inconnu.' });
      const code = item === 'creation_sci' && (await tierOf()) === 'pro' ? 'creation_sci_pro' : item;
      const { data: offer } = await admin.from('plans').select('*').eq('code', code).eq('active', true).maybeSingle();
      if (!offer?.stripe_price_id) return reply(400, { error: 'Cette offre n’est pas encore proposée en ligne.' });
      let customer = sub?.stripe_customer_id as string | undefined;
      if (!customer) {
        const c = await stripeRequest<{ id: string }>(secret, 'POST', 'customers', { email: user.email ?? '', 'metadata[user_id]': user.id, 'preferred_locales[0]': 'fr-FR' });
        customer = c.id;
        await admin.from('subscriptions').upsert({ user_id: user.id, stripe_customer_id: customer, source: sub?.source ?? 'stripe' }, { onConflict: 'user_id' });
      }
      const label = item === 'creation_sci' ? 'Création de SCI Immo-Zen : statuts types et liste des formalités' : 'Bilan de structuration Immo-Zen';
      const back = item === 'creation_sci' ? '#/creer-sci?retour=paye' : '#/abonnement?retour=bilan';
      const s = await stripeRequest<{ url: string }>(secret, 'POST', 'checkout/sessions', {
        mode: 'payment', customer, client_reference_id: user.id,
        'line_items[0][price]': offer.stripe_price_id, 'line_items[0][quantity]': 1, ...taxRateParams(env('STRIPE_TAX_RATE_ID')),
        'metadata[addon]': item, 'metadata[user_id]': user.id, 'payment_intent_data[metadata][addon]': item,
        'invoice_creation[enabled]': true, 'invoice_creation[invoice_data][metadata][user_id]': user.id,
        'invoice_creation[invoice_data][description]': label,
        allow_promotion_codes: true, locale: 'fr',
        success_url: `${appUrl}${back}`, cancel_url: `${appUrl}${item === 'creation_sci' ? '#/creer-sci' : '#/abonnement?retour=annule'}`,
      });
      return reply(200, { url: s.url });
    }

    if (body.action === 'envoi_sci') {
      // création de SCI clé en main : forfait de frais légaux, plus la création si elle n'est pas déjà payée.
      // etape « avance » : tout payé à l'étape des statuts, le dossier part plus tard sans nouveau paiement.
      const id = String(body.dossier ?? '');
      const early = body.etape === 'avance';
      const { data: dossier } = await admin.from('sci_dossiers').select('id, user_id, name, status, fees_paid_at').eq('id', id).maybeSingle();
      if (!dossier || dossier.user_id !== user.id) return reply(404, { error: 'Dossier introuvable.' });
      if (dossier.status !== 'brouillon') return reply(409, { error: 'Ce dossier est déjà envoyé.' });
      if (dossier.fees_paid_at) return reply(409, { error: 'Les frais légaux de ce dossier sont déjà payés : envoyez-le directement.' });
      const { data: fees } = await admin.from('plans').select('*').eq('code', 'frais_legaux_sci').eq('active', true).maybeSingle();
      if (!fees?.stripe_price_id) return reply(400, { error: 'La création clé en main n’est pas encore proposée en ligne.' });
      const name = String(dossier.name).trim();
      // la création de SCI se paie même pendant la phase de lancement (22/12/2026)
      const { data: isAdmin } = await admin.from('admins').select('user_id').eq('user_id', user.id).maybeSingle();
      const { data: owned } = await admin.from('purchases').select('id, used_for, used_at').eq('user_id', user.id).eq('kind', 'creation_sci');
      const paidFor = (owned ?? []).some((p) => String(p.used_for ?? '').trim().toLowerCase() === name.toLowerCase());
      let withCreation = false;
      if (!isAdmin && !paidFor) {
        const credit = (owned ?? []).find((p) => !p.used_at);
        if (credit) await admin.from('purchases').update({ used_at: new Date().toISOString(), used_for: name }).eq('id', credit.id).is('used_at', null);
        else withCreation = true;
      }
      const lines: Record<string, string | number> = { 'line_items[0][price]': fees.stripe_price_id, 'line_items[0][quantity]': 1 };
      if (withCreation) {
        const code = (await tierOf()) === 'pro' ? 'creation_sci_pro' : 'creation_sci';
        const { data: offer } = await admin.from('plans').select('stripe_price_id').eq('code', code).eq('active', true).maybeSingle();
        if (!offer?.stripe_price_id) return reply(400, { error: 'La création de SCI n’est pas encore proposée en ligne.' });
        Object.assign(lines, { 'line_items[1][price]': offer.stripe_price_id, 'line_items[1][quantity]': 1 });
      }
      let customer = sub?.stripe_customer_id as string | undefined;
      if (!customer) {
        const c = await stripeRequest<{ id: string }>(secret, 'POST', 'customers', { email: user.email ?? '', 'metadata[user_id]': user.id, 'preferred_locales[0]': 'fr-FR' });
        customer = c.id;
        await admin.from('subscriptions').upsert({ user_id: user.id, stripe_customer_id: customer, source: sub?.source ?? 'stripe' }, { onConflict: 'user_id' });
      }
      const s = await stripeRequest<{ url: string }>(secret, 'POST', 'checkout/sessions', {
        mode: 'payment', customer, client_reference_id: user.id, ...lines, ...taxRateParams(env('STRIPE_TAX_RATE_ID')),
        ...(withCreation ? Object.fromEntries(Object.entries(taxRateParams(env('STRIPE_TAX_RATE_ID'))).map(([k, v]) => [k.replace('[0]', '[1]'), v])) : {}),
        'metadata[addon]': 'dossier_sci', 'metadata[dossier_id]': dossier.id, 'metadata[with_creation]': withCreation ? '1' : '0', 'metadata[user_id]': user.id,
        'metadata[etape]': early ? 'avance' : 'envoi',
        'payment_intent_data[metadata][addon]': 'dossier_sci',
        'invoice_creation[enabled]': true, 'invoice_creation[invoice_data][metadata][user_id]': user.id,
        'invoice_creation[invoice_data][description]': `Création de ${name} clé en main : annonce légale, dépôt au guichet unique et suivi jusqu’au Kbis`,
        allow_promotion_codes: true, locale: 'fr',
        success_url: `${appUrl}#/creer-sci?retour=${early ? 'paye' : 'envoye'}`, cancel_url: `${appUrl}#/creer-sci`,
      });
      return reply(200, { url: s.url });
    }

    if (body.action === 'societes') {
      const quantity = Math.round(Number(body.quantity));
      if (!Number.isFinite(quantity) || quantity < 0 || quantity > 100) return reply(400, { error: 'Nombre de sociétés invalide (0 à 100).' });
      const { data: option } = await admin.from('plans').select('*').eq('code', 'option_societe').eq('active', true).maybeSingle();
      if (!option?.stripe_price_id) return reply(400, { error: 'L’option société n’est pas encore proposée en ligne.' });
      if (!paying || !sub?.stripe_subscription_id) return reply(409, { error: 'L’option société complète une formule : abonnez-vous d’abord (une société est incluse dans Pro).' });
      const current = await stripeRequest<{ items: { data: { id: string; price: { id: string }; quantity?: number }[] } }>(secret, 'GET', `subscriptions/${sub.stripe_subscription_id}`);
      const line = current.items?.data?.find((i) => i.price.id === option.stripe_price_id);
      if ((line?.quantity ?? 0) === quantity) return reply(200, { ok: true, quantity });
      // facturation au prorata dès maintenant ; le webhook recopie la quantité dans subscriptions.societe_slots
      if (line && quantity === 0) await stripeRequest(secret, 'DELETE', `subscription_items/${line.id}`, {});
      else if (line) await stripeRequest(secret, 'POST', `subscription_items/${line.id}`, { quantity, proration_behavior: 'create_prorations' });
      else await stripeRequest(secret, 'POST', 'subscription_items', { subscription: sub.stripe_subscription_id, price: option.stripe_price_id, quantity, proration_behavior: 'create_prorations' });
      return reply(200, { ok: true, quantity });
    }
    return reply(400, { error: 'Action inconnue.' });
  } catch (e) {
    console.error('platform', body.action, e instanceof Error ? e.message : e);
    return reply(502, { error: 'Le service de paiement n’a pas répondu. Réessayez dans quelques minutes.' });
  }
});
