/**
 * Outils Stripe sans dépendance (Deno, navigateur, Node 20) : signature des webhooks,
 * appels REST, traduction d'un abonnement Stripe en ligne `subscriptions`.
 */

export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  canceled_at: number | null;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items?: { data: { id?: string; price: { id: string }; quantity?: number; current_period_end?: number }[] };
}

export interface StripeEvent {
  id: string;
  type: string;
  created: number;
  data: { object: Record<string, unknown> };
}

const enc = new TextEncoder();

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** En-tête « Stripe-Signature » : t=horodatage,v1=signature[,v1=…]. Tolérance de 5 minutes contre le rejeu. */
export async function verifyStripeSignature(payload: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000), tolerance = 300): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v ?? '');
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowSec - t) > tolerance) return false;
  const expected = await hmacHex(secret, `${t}.${payload}`);
  return sigs.some((s) => safeEqual(s, expected));
}

/** Signature de test (outil des tests unitaires). */
export async function signStripePayload(payload: string, secret: string, t: number): Promise<string> {
  return `t=${t},v1=${await hmacHex(secret, `${t}.${payload}`)}`;
}

const KNOWN = ['trialing', 'active', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused'];

/** Champs de la table `subscriptions` pour un abonnement Stripe. */
/**
 * Ligne Stripe → `subscriptions`. `societePriceId` : prix de l'option société ; sa quantité donne le nombre
 * de sociétés suivies en plus de celle incluse dans Pro (0 sans la ligne, ou si le prix n'est pas encore déclaré).
 */
export function subscriptionFields(sub: StripeSubscription, planByPrice: Record<string, string>, eventCreated: number, societePriceId?: string | null) {
  // ligne de la formule (une option éventuelle ne détermine pas l'offre)
  const item = sub.items?.data?.find((i) => planByPrice[i.price.id]) ?? sub.items?.data?.[0];
  const end = sub.current_period_end ?? item?.current_period_end ?? null;
  return {
    source: 'stripe' as const,
    status: KNOWN.includes(sub.status) ? sub.status : 'incomplete',
    plan_code: item ? planByPrice[item.price.id] ?? null : null,
    stripe_customer_id: sub.customer,
    stripe_subscription_id: sub.id,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
    cancel_at_period_end: !!sub.cancel_at_period_end,
    canceled_at: sub.canceled_at ? new Date(sub.canceled_at * 1000).toISOString() : null,
    stripe_updated_at: eventCreated,
    updated_at: new Date().toISOString(),
    ...(societePriceId ? { societe_slots: societeSlots(sub, societePriceId) } : {}),
  };
}

/** Quantité de l'option société sur un abonnement (0 si absente). */
export function societeSlots(sub: StripeSubscription, societePriceId: string): number {
  const q = sub.items?.data?.filter((i) => i.price.id === societePriceId).reduce((n, i) => n + Math.max(0, Math.round(i.quantity ?? 1)), 0) ?? 0;
  return Math.min(100, q);
}

/** Achats ponctuels de l'offre société (création de SCI, bilan de structuration). */
export const PURCHASE_ADDONS = ['creation_sci', 'bilan_structuration'] as const;
export type PurchaseAddon = (typeof PURCHASE_ADDONS)[number];

/** Achat ponctuel à enregistrer, uniquement une fois le paiement encaissé (SEPA : plus tard). */
export function purchaseFromSession(ev: StripeEvent): { userId: string; kind: PurchaseAddon; sessionId: string; amount: number } | null {
  if (ev.type !== 'checkout.session.completed' && ev.type !== 'checkout.session.async_payment_succeeded') return null;
  const o = ev.data.object as { id?: string; mode?: string; payment_status?: string; client_reference_id?: string | null; metadata?: Record<string, string>; amount_total?: number | null };
  const kind = o.metadata?.addon as PurchaseAddon | undefined;
  if (o.mode !== 'payment' || !kind || !PURCHASE_ADDONS.includes(kind) || o.payment_status !== 'paid' || !o.id) return null;
  const userId = o.client_reference_id ?? o.metadata?.user_id ?? null;
  return userId ? { userId, kind, sessionId: o.id, amount: Math.max(0, Math.round(o.amount_total ?? 0)) } : null;
}

/** Dossier de création de SCI clé en main payé (frais légaux, et création si elle n'était pas déjà payée). */
/** Dossier SCI payé ; submit = false pour un paiement d'avance à l'étape des statuts (metadata etape « avance »). */
export function sciDossierFromSession(ev: StripeEvent): { userId: string; dossierId: string; withCreation: boolean; sessionId: string; amount: number; submit: boolean } | null {
  if (ev.type !== 'checkout.session.completed' && ev.type !== 'checkout.session.async_payment_succeeded') return null;
  const o = ev.data.object as { id?: string; mode?: string; payment_status?: string; client_reference_id?: string | null; metadata?: Record<string, string>; amount_total?: number | null };
  if (o.mode !== 'payment' || o.metadata?.addon !== 'dossier_sci' || o.payment_status !== 'paid' || !o.id || !o.metadata?.dossier_id) return null;
  const userId = o.client_reference_id ?? o.metadata?.user_id ?? null;
  return userId ? { userId, dossierId: o.metadata.dossier_id, withCreation: o.metadata.with_creation === '1', sessionId: o.id, amount: Math.max(0, Math.round(o.amount_total ?? 0)), submit: o.metadata.etape !== 'avance' } : null;
}

/** Identifiant d'abonnement concerné par un événement (ou null si l'événement est sans effet sur l'accès). */
export function subscriptionIdOf(ev: StripeEvent): string | null {
  const o = ev.data.object as Record<string, unknown>;
  if (ev.type.startsWith('customer.subscription.')) return String(o.id);
  if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') return (o.subscription as string) ?? null;
  if (ev.type.startsWith('invoice.')) {
    const parent = (o.parent as { subscription_details?: { subscription?: string } } | undefined)?.subscription_details?.subscription;
    return (o.subscription as string) ?? parent ?? null;
  }
  return null;
}

/**
 * Pack fiscal (paiement ponctuel) : compte à créditer, uniquement une fois le paiement encaissé.
 * Un prélèvement SEPA est confirmé plus tard (« checkout.session.async_payment_succeeded »).
 */
export function fiscalPackFromSession(ev: StripeEvent): { userId: string } | null {
  if (ev.type !== 'checkout.session.completed' && ev.type !== 'checkout.session.async_payment_succeeded') return null;
  const o = ev.data.object as { mode?: string; payment_status?: string; client_reference_id?: string | null; metadata?: Record<string, string> };
  if (o.mode !== 'payment' || o.metadata?.addon !== 'pack_fiscal' || o.payment_status !== 'paid') return null;
  const userId = o.client_reference_id ?? o.metadata?.user_id ?? null;
  return userId ? { userId } : null;
}

export const HANDLED_EVENTS = [
  'checkout.session.completed', 'checkout.session.async_payment_succeeded',
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed',
  'invoice.paid', 'invoice.payment_failed', 'invoice.payment_succeeded',
  'charge.refunded',
];

/** Appel REST Stripe (paramètres encodés en formulaire, notation a[b][c]). */
export async function stripeRequest<T>(secret: string, method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, string | number | boolean> = {}): Promise<T> {
  const body = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const url = `https://api.stripe.com/v1/${path}${method === 'GET' && body.size ? `?${body}` : ''}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Stripe-Version': '2024-06-20' },
    body: method === 'POST' ? body : undefined,
  });
  const json = await res.json() as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Stripe ${res.status} : ${json.error?.message ?? 'erreur'}`);
  return json;
}

// ---------------------------------------------------------------------------
// Factures : lecture d'une facture Stripe (formes d'API anciennes et récentes) et e-mail de confirmation
// ---------------------------------------------------------------------------

export interface InvoiceInfo {
  id: string;
  number: string | null;
  customer: string | null;
  subscriptionId: string | null;
  /** Compte Immo-Zen indiqué dans les métadonnées (abonnement ou facture), s'il y en a. */
  userIdHint: string | null;
  amountPaid: number;
  /** Montant dû (échec de paiement). */
  amountDue?: number;
  currency: string;
  created: number;
  periodStart: number | null;
  periodEnd: number | null;
  billingReason: string | null;
  hostedUrl: string | null;
  priceIds: string[];
  description: string | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? v as Obj : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function invoiceInfo(o: Obj): InvoiceInfo {
  const parent = obj(obj(o.parent).subscription_details);
  const legacy = obj(o.subscription_details);
  // lignes triées par montant décroissant : sur une facture de changement de formule, la nouvelle offre
  // (ligne positive) passe avant le crédit de l'ancienne (ligne négative)
  const lines = [...((obj(o.lines).data as Obj[] | undefined) ?? [])].sort((a, b) => Number(b.amount ?? 0) - Number(a.amount ?? 0));
  const priceIds = lines.map((l) => str(obj(l.price).id) ?? str(obj(obj(l.pricing).price_details).price)).filter((x): x is string => !!x);
  const first = lines[0] ? obj(lines[0].period) : {};
  const proration = lines.some((l) => l.proration === true || obj(obj(l.parent).subscription_item_details).proration === true || obj(obj(l.parent).invoice_item_details).proration === true);
  return {
    id: String(o.id),
    number: str(o.number),
    customer: str(o.customer) ?? str(obj(o.customer).id),
    subscriptionId: str(o.subscription) ?? str(parent.subscription),
    userIdHint: str(obj(parent.metadata).user_id) ?? str(obj(legacy.metadata).user_id) ?? str(obj(o.metadata).user_id),
    amountPaid: Number(o.amount_paid ?? 0),
    amountDue: Number(o.amount_due ?? 0),
    currency: str(o.currency) ?? 'eur',
    created: Number(o.created ?? 0),
    periodStart: typeof first.start === 'number' ? first.start : null,
    periodEnd: typeof first.end === 'number' ? first.end : null,
    // reliquat de changement de formule facturé à part : traité comme un changement de formule
    billingReason: str(o.billing_reason) === 'manual' && proration ? 'subscription_update' : str(o.billing_reason),
    hostedUrl: str(o.hosted_invoice_url),
    priceIds,
    description: lines[0] ? str(lines[0].description) : null,
  };
}

const euros = (cents: number) => {
  const [i, d] = (Math.abs(cents) / 100).toFixed(2).split('.');
  return `${cents < 0 ? '-' : ''}${i!.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${d} €`;
};
const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' });

/** Objet et texte de l'e-mail de confirmation joint à une facture payée (« {{APP_URL}} » remplacé à l'envoi). */
export function invoiceEmail(inv: InvoiceInfo, offer: { label: string; kind: 'formule' | 'option' } | null): { subject: string; body: string } {
  const label = offer?.label ?? 'Immo-Zen';
  const pack = offer?.kind === 'option';
  const subject = pack ? 'Votre pack fiscal Immo-Zen est activé'
    : inv.billingReason === 'subscription_create' ? `Bienvenue : votre abonnement Immo-Zen ${label} est actif`
    : inv.billingReason === 'subscription_cycle' ? `Renouvellement de votre abonnement Immo-Zen ${label}`
    : inv.billingReason === 'subscription_update' ? `Votre nouvelle formule Immo-Zen ${label}`
    : 'Votre paiement Immo-Zen';
  const intro = pack ? 'Merci pour votre achat : la déclaration fiscale est ouverte dans votre espace pour 12 mois.'
    : inv.billingReason === 'subscription_create' ? `Merci pour votre confiance : votre abonnement ${label} est actif et toutes les fonctions de votre formule sont ouvertes.`
    : inv.billingReason === 'subscription_cycle' ? `Votre abonnement ${label} a été renouvelé.`
    : inv.billingReason === 'subscription_update' ? `Votre changement de formule est pris en compte : vous êtes désormais en ${label}.`
    : 'Nous avons bien reçu votre paiement.';
  const rows = [
    `Offre : ${pack ? label : `Immo-Zen ${label}`}`,
    `Montant réglé : ${euros(inv.amountPaid)} TTC`,
    `Date : ${day(inv.created)}`,
    ...(inv.periodStart && inv.periodEnd && !pack ? [`Période : du ${day(inv.periodStart)} au ${day(inv.periodEnd)}`] : []),
    ...(inv.number ? [`Facture n° ${inv.number}`] : []),
  ];
  const body = [
    'Bonjour,', '',
    intro, '',
    ...rows, '',
    'Votre facture est jointe à ce message au format PDF.' + (inv.hostedUrl ? ` Vous pouvez aussi la consulter en ligne : ${inv.hostedUrl}` : ''),
    'Toutes vos factures restent disponibles dans Immo-Zen, rubrique « Mon compte › Abonnement » : {{APP_URL}}#/abonnement',
    ...(pack ? [] : ['', 'Changement de formule, moyen de paiement ou résiliation : depuis « Mon compte › Abonnement », à tout moment. La résiliation prend effet à la fin de la période payée.']),
    '', 'Bonne gestion,', 'L’équipe Immo-Zen',
  ];
  return { subject, body: body.join('\n') };
}

/** E-mail d'échec de paiement (renouvellement ou changement de formule) : l'abonné met à jour son moyen de paiement. */
export function paymentFailedEmail(inv: InvoiceInfo, label: string | null, nextAttempt: number | null): { subject: string; body: string } {
  const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' });
  return {
    subject: 'Immo-Zen : votre paiement n’a pas abouti',
    body: [
      'Bonjour,', '',
      `Le paiement de ${euros(inv.amountDue ?? inv.amountPaid)} TTC pour votre abonnement${label ? ` Immo-Zen ${label}` : ' Immo-Zen'} n’a pas abouti (carte expirée, plafond atteint ou prélèvement refusé).`,
      nextAttempt ? `Une nouvelle tentative aura lieu automatiquement le ${day(nextAttempt)}.` : 'Sans régularisation, l’abonnement sera suspendu à la fin des nouvelles tentatives.',
      '', 'Pour éviter toute interruption, mettez à jour votre moyen de paiement depuis « Mon compte › Abonnement » → « Ouvrir l’espace client » : {{APP_URL}}#/abonnement',
      '', 'Vos données restent conservées et consultables quoi qu’il arrive.',
      '', 'L’équipe Immo-Zen',
    ].join('\n'),
  };
}

// ---------------------------------------------------------------------------
// Offre fondateurs : code promotionnel appliqué d'office aux formules annuelles
// ---------------------------------------------------------------------------

/** Code promotionnel Stripe de l'offre fondateurs (−30 % à vie, 300 utilisations). */
export const FOUNDER_CODE = 'FONDATEUR';

export interface StripePromotionCode {
  id: string;
  code: string;
  active: boolean;
  max_redemptions?: number | null;
  times_redeemed?: number;
  expires_at?: number | null;
  coupon?: { valid?: boolean; max_redemptions?: number | null; times_redeemed?: number; redeem_by?: number | null; duration?: string } | null;
  promotion?: { coupon?: StripePromotionCode['coupon'] | string | null } | null;
}

/**
 * Code fondateurs encore utilisable (actif, non expiré, places restantes sur le code et sur le coupon),
 * ou null : la page de paiement propose alors la saisie libre d'un code.
 */
export function usableFounderPromotion(list: StripePromotionCode[], nowSec = Math.floor(Date.now() / 1000)): StripePromotionCode | null {
  for (const p of list) {
    if (!p.active || p.code.toUpperCase() !== FOUNDER_CODE) continue;
    if (p.expires_at && p.expires_at <= nowSec) continue;
    if (p.max_redemptions != null && (p.times_redeemed ?? 0) >= p.max_redemptions) continue;
    const c = p.coupon ?? (typeof p.promotion?.coupon === 'object' ? p.promotion?.coupon : null);
    if (c) {
      if (c.valid === false) continue;
      if (c.redeem_by && c.redeem_by <= nowSec) continue;
      if (c.max_redemptions != null && (c.times_redeemed ?? 0) >= c.max_redemptions) continue;
    }
    return p;
  }
  return null;
}

/**
 * TVA appliquée aux paiements : taux fixe Stripe (txr_…, 20 % inclus dans le prix TTC) transmis par la variable
 * STRIPE_TAX_RATE_ID. Il figure sur chaque facture (abonnements et pack fiscal) sans changer le prix payé.
 * Sans identifiant valide, aucun paramètre n'est ajouté (comportement antérieur).
 */
export function taxRateParams(taxRateId: string | undefined | null): Record<string, string> {
  const id = (taxRateId ?? '').trim();
  return /^txr_[A-Za-z0-9]+$/.test(id) ? { 'line_items[0][tax_rates][0]': id } : {};
}
