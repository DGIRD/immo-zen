/**
 * Plateforme (lot 3) : accès, abonnement, offres, administration, accès support, prospects commerciaux.
 * Les droits sont vérifiés par la base (RLS et fonctions « security definer ») ; l'interface ne fait qu'afficher.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from './repo.ts';
import type { DvfEstimate, DvfType } from '../../supabase/functions/_shared/dvf.ts';
import type { ListingData, ListingImage } from '../../supabase/functions/_shared/listing.ts';
import type { ReceiptData, ReceiptMedia } from '../../supabase/functions/_shared/receipt.ts';
import type { PieceData } from '../../supabase/functions/_shared/identityDoc.ts';
import type { Proposal } from '../../supabase/functions/_shared/assistantAgent.ts';
import type { ScreenLink } from '../../supabase/functions/_shared/assistantScreens.ts';
import { demoPlan, type PlanInfo, type TierCode } from '../domain/plans.ts';
import { createDemoMarket, createSupabaseMarket, type MarketApi } from './market.ts';
import { todayParis } from '../domain/format.ts';
import { createDemoTdfc, createSupabaseTdfc, type TdfcApi } from './tdfc.ts';
import { createDemoEsign, createSupabaseEsign, type EsignApi } from './esign.ts';
import { createDemoCandidatures, createSupabaseCandidatures, type CandidaturesApi } from './candidatures.ts';
import { createDemoAssurance, createSupabaseAssurance, type AssuranceApi } from './assurance.ts';
import { createDemoSciDossiers, createSupabaseSciDossiers, type SciDossiersApi } from './sciDossiers.ts';
import { createDemoLegalNotices, createSupabaseLegalNotices, type LegalNoticesApi } from './legalNotices.ts';
import { createDemoMfa, createSupabaseMfa, type MfaApi } from './mfa.ts';
import { createDemoManagement, createSupabaseManagement, type ManagementApi } from './management.ts';

export type SubscriptionStatus = 'none' | 'trialing' | 'active' | 'past_due' | 'unpaid' | 'canceled' | 'incomplete' | 'incomplete_expired' | 'paused';

/** Offre société du compte (fonction iz_my_societe_offer). */
export interface SocieteOffer {
  /** Sociétés suivies autorisées (null : sans limite, phase de lancement ou administrateur). */
  allowance: number | null;
  /** Options société payées en plus de la formule. */
  slots: number;
  /** Sociétés suivies (hors foyer, non archivées). */
  used: number;
  /** Créations de SCI payées et pas encore utilisées. */
  sci_credits: number;
  sci_paid_for: string[];
  bilans: number;
}

export interface AccessState { has_access: boolean; reason: string; until: string | null; is_admin: boolean; enforce: boolean }
export interface AppConfig { enforce_subscription: boolean; trial_days: number; support_email: string | null; updated_at: string; trial_tier?: TierCode; /** mode démonstration */ demo_tier?: TierCode }
export interface Plan {
  code: string; label: string; amount_cents: number; currency: string; billing_interval: 'month' | 'year'; stripe_price_id: string | null; active: boolean;
  /** formule de l'offre (null : option, ex. pack fiscal) ; absent avant la migration des formules */
  tier?: TierCode | null; kind?: 'formule' | 'option'; sort?: number;
}
export interface Subscription {
  user_id: string; source: 'stripe' | 'manuel'; status: SubscriptionStatus; plan_code: string | null; stripe_customer_id: string | null;
  current_period_end: string | null; cancel_at_period_end: boolean; canceled_at: string | null; note: string | null; updated_at: string;
  manual_tier?: TierCode | null; fiscal_pack_until?: string | null;
  /** Options société payées (sociétés suivies en plus de celle incluse dans Pro). */
  societe_slots?: number;
}
export interface PlatformState {
  access: AccessState; config: AppConfig | null; plans: Plan[]; subscription: Subscription | null; supportUntil: string | null;
  /** Factures payées (abonnement, renouvellements, pack fiscal), les plus récentes d'abord. */
  invoices?: BillingInvoice[];
  /** null : migration des formules absente (aucune limite) */
  plan: PlanInfo | null;
}

export interface AdminUser {
  user_id: string; email: string; created_at: string; last_sign_in_at: string | null; is_admin: boolean; status: SubscriptionStatus; source: string | null;
  plan_code: string | null; current_period_end: string | null; cancel_at_period_end: boolean; has_access: boolean; access_reason: string; support_until: string | null;
  tier?: TierCode; fiscal_pack_until?: string | null;
}
export interface Incident { kind: 'email' | 'tache' | 'stripe'; at: string; status: string; detail: string; user_id: string | null;
  /** Référence et date de traitement (absentes avant la migration « À traiter »). */
  ref?: string; handled_at?: string | null }
/** Achat ponctuel de l'offre société (table purchases). */
export interface Purchase { id: string; user_id: string; kind: 'creation_sci' | 'bilan_structuration'; amount_cents: number; note: string | null; used_at: string | null; used_for: string | null; created_at: string }
export interface AuditEntry { id: number; admin_id: string | null; action: string; target_user: string | null; details: Record<string, unknown>; at: string }
export interface StripeEventRow { id: string; type: string; received_at: string; status: string; user_id: string | null; error: string | null }
export interface Lead {
  id: string; name: string; email: string | null; phone: string | null; source: string | null; status: 'nouveau' | 'contacte' | 'demo' | 'converti' | 'perdu' | 'spam';
  notes: string | null; next_follow_up: string | null; version: number; created_at: string; updated_at: string;
}
/** Inscrit du site (table site_subscribers) : accord confirmé par e-mail avant tout envoi de conseils ou d'offres. */
export interface SiteSubscriber {
  id: string; email: string; first_source: string; sources: string[]; marketing_consent: boolean; consent_text: string | null; consent_page: string | null;
  consent_at: string | null; confirmed_at: string | null; unsubscribed_at: string | null; irl_alert_month: number | null; paris_alert: boolean; created_at: string;
  /** Séquence de bienvenue : 0 = pas commencée, 1 à 3 = dernier e-mail envoyé. */
  welcome_step: number;
}
export const SUBSCRIBER_COLUMNS = 'id,email,first_source,sources,marketing_consent,consent_text,consent_page,consent_at,confirmed_at,unsubscribed_at,irl_alert_month,paris_alert,created_at,welcome_step';
export type LeadInput = Pick<Lead, 'name' | 'email' | 'phone' | 'source' | 'status' | 'notes' | 'next_follow_up'>;

/** Assistant conversationnel non configuré (pas de clé d'API) ou indisponible en mode démonstration. */
export class AssistantUnavailable extends Error {}
/** Fonction serveur non déployée ou indisponible (mode démonstration). */
export class FunctionUnavailable extends Error {}
export interface ChatMessage { role: 'user' | 'assistant'; content: string }
/** Réponse de l'assistant IA : texte, boutons vers les écrans, et propositions (bien, dépense, paiement, démarche) à valider par l'utilisateur. */
export interface AssistantReply { answer: string; proposals: Proposal[]; links: ScreenLink[] }

/** Mode démonstration : réponse écrite à l'avance (tests et captures d'écran), à la place de l'assistant IA. */
export function demoReply(): AssistantReply | null {
  try {
    const r = JSON.parse(localStorage.getItem('immozen:demo:assistant') ?? 'null') as Partial<AssistantReply> | null;
    return r ? { answer: r.answer ?? '', proposals: r.proposals ?? [], links: r.links ?? [] } : null;
  } catch { return null; }
}

/** Facture Stripe enregistrée par le webhook (table billing_invoices). */
export interface BillingInvoice {
  id: string; number: string | null; invoice_date: string; amount_paid_cents: number; currency: string; status: string;
  billing_reason: string | null; description: string | null; plan_code: string | null; period_start: string | null; period_end: string | null;
}

export interface PlatformApi {
  /** Réponse de l'assistant conversationnel (fonction « assistant »). */
  ask(messages: ChatMessage[], page: string): Promise<AssistantReply>;
  /** Estimation DVF calculée par la fonction serveur « dvf » (repli). */
  dvf(payload: { citycode: string; type: DvfType; surface: number; rooms: number | null; lat: number | null; lon: number | null }): Promise<DvfEstimate | null>;
  /** Lecture d'une annonce par la fonction serveur « annonce » : lien de la page, texte collé ou captures d'écran (lecture assistée). */
  readListing(payload: { url: string } | { text: string } | { images: ListingImage[]; text?: string }): Promise<{ listing: ListingData; url: string | null; assisted: boolean }>;
  /** Lecture assistée d'un justificatif (photo de ticket, facture PDF) par la fonction serveur « justificatif ». */
  readReceipt(payload: { data: string; media_type: ReceiptMedia }): Promise<ReceiptData>;
  /** Lecture assistée d'une pièce du dossier SCI (pièce d'identité, justificatif de domicile, Kbis), même fonction serveur. */
  readPiece(payload: { data: string; media_type: ReceiptMedia }): Promise<PieceData>;
  /** null : tables du lot 3 absentes (migration non exécutée). */
  state(): Promise<PlatformState | null>;
  checkout(plan: Plan['code']): Promise<string>;
  /** Paiement ponctuel du pack fiscal (12 mois). */
  buyFiscalPack(): Promise<string>;
  /** Paiement unique de l'offre société : création de SCI ou bilan de structuration (URL de paiement Stripe). */
  buyAddon(item: 'creation_sci' | 'bilan_structuration'): Promise<string>;
  /** Sociétés suivies en option (4,90 €/mois chacune), ajoutées à l'abonnement en cours. */
  setSocieteSlots(quantity: number): Promise<void>;
  /** Sociétés autorisées et achats de l'offre société (null : migration absente). */
  societeOffer(): Promise<SocieteOffer | null>;
  /** Génération des statuts d'une SCI : autorisée (lancement, déjà payée, crédit disponible) ou à payer. */
  useSciCredit(name: string): Promise<{ ok: boolean; reason: string }>;
  /** Espace client Stripe ; avec un code d'offre, ouvre directement la confirmation du changement de formule. */
  portal(plan?: string): Promise<string>;
  /** Lien de téléchargement (PDF) d'une facture du compte. */
  invoiceUrl(id: string): Promise<string>;
  setSupportAccess(until: string | null): Promise<void>;
  /** Données de marché : loyers (Carte des loyers, encadrement) et taux de crédit. */
  market: MarketApi;
  /** Télétransmission EDI-TDFC de la liasse LMNP. */
  tdfc: TdfcApi;
  /** Signature électronique des baux. */
  esign: EsignApi;
  /** Candidatures des locataires par lien public. */
  candidatures: CandidaturesApi;
  /** Attestations d'assurance des locataires (demande par e-mail, dépôt par lien sans compte). */
  assurance: AssuranceApi;
  /** Création de SCI clé en main : dossier envoyé à Immo-Zen et suivi jusqu'au Kbis. */
  sciDossiers: SciDossiersApi;
  /** Annonce légale de constitution commandée chez Pappers Services (administrateur). */
  legalNotices: LegalNoticesApi;
  /** Double authentification du compte administrateur. */
  mfa: MfaApi;
  /** Gestion déléguée (administrateur seul, en attendant la carte professionnelle). */
  management: ManagementApi;
  admin: {
    users(): Promise<AdminUser[]>;
    setManualAccess(userId: string, until: string | null, note: string, tier?: TierCode): Promise<void>;
    setConfig(enforce: boolean, trialDays: number, supportEmail: string, trialTier?: TierCode, demoTier?: TierCode): Promise<void>;
    updatePlan(code: Plan['code'], patch: Partial<Pick<Plan, 'label' | 'amount_cents' | 'stripe_price_id' | 'active'>>): Promise<void>;
    incidents(): Promise<Incident[]>;
    /** Marque un incident traité (ou le rouvre). */
    incidentDone(i: Incident, done: boolean): Promise<void>;
    /** Remet en file un e-mail abandonné : il repart dans les 5 minutes. */
    retryEmail(id: string): Promise<void>;
    purchases(): Promise<Purchase[]>;
    /** Bilan de structuration envoyé au client. */
    purchaseDone(id: string): Promise<void>;
    audit(): Promise<AuditEntry[]>;
    stripeEvents(): Promise<StripeEventRow[]>;
    supportSummary(userId: string): Promise<Record<string, number>>;
    invite(email: string): Promise<void>;
    leads(): Promise<Lead[]>;
    saveLead(id: string | null, input: LeadInput): Promise<void>;
    deleteLead(id: string): Promise<void>;
    subscribers(): Promise<SiteSubscriber[]>;
    /** Effacement à la demande de la personne (droit à l'effacement). */
    deleteSubscriber(id: string): Promise<void>;
  };
}

export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  none: 'Aucun abonnement', trialing: 'Période d’essai', active: 'Actif', past_due: 'Paiement en retard', unpaid: 'Impayé',
  canceled: 'Résilié', incomplete: 'Paiement à finaliser', incomplete_expired: 'Paiement abandonné', paused: 'Suspendu',
};
export const ACCESS_REASONS: Record<string, string> = {
  administrateur: 'Administrateur', essai: 'Période d’essai', acces_libre: 'Accès libre (contrôle désactivé)',
  resilie_fin_de_periode: 'Résilié, accès jusqu’à la fin de la période payée', sans_abonnement: 'Sans abonnement',
  abonnement_active: 'Abonnement actif', abonnement_trialing: 'Essai Stripe', abonnement_past_due: 'Paiement en retard (accès maintenu pendant les relances)',
  abonnement_canceled: 'Abonnement terminé', abonnement_unpaid: 'Impayé', abonnement_incomplete: 'Paiement à finaliser', abonnement_paused: 'Suspendu',
  abonnement_incomplete_expired: 'Paiement abandonné', decouverte: 'Formule Découverte (gratuite)', gratuit: 'Formule Découverte (gratuite, sans limite de durée)',
  decouverte_terminee: 'Offre Découverte terminée : consultation seule',
};

const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /schema cache|does not exist/i.test(e.message ?? ''));
function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw r.error;
  return r.data;
}

export function createSupabasePlatform(sb: SupabaseClient): PlatformApi {
  async function invoke(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data, error } = await sb.functions.invoke('platform', { body });
    if (error) {
      // message renvoyé par la fonction (ex. paiement non configuré)
      const ctx = (error as { context?: Response }).context;
      let msg = 'Service indisponible : la fonction « platform » n’est peut-être pas encore déployée.';
      try { const j = await ctx?.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
      throw new RepoError(msg);
    }
    return data as Record<string, unknown>;
  }
  return {
    async ask(messages, page) {
      const { data, error } = await sb.functions.invoke('assistant', { body: { messages, page } });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        if (!ctx || ctx.status === 503 || ctx.status === 404) throw new AssistantUnavailable('Assistant non configuré.');
        let msg = 'L’assistant n’a pas répondu.';
        try { const j = await ctx.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
        throw new RepoError(msg);
      }
      const d = (data ?? {}) as { answer?: unknown; proposals?: unknown; links?: unknown };
      return { answer: String(d.answer ?? ''), proposals: Array.isArray(d.proposals) ? d.proposals as Proposal[] : [], links: Array.isArray(d.links) ? d.links as ScreenLink[] : [] };
    },
    async dvf(payload) {
      const { data, error } = await sb.functions.invoke('dvf', { body: payload });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        if (!ctx || ctx.status === 404 || ctx.status === 503) throw new FunctionUnavailable('Fonction d’estimation non déployée.');
        let msg = 'Données DVF momentanément indisponibles.';
        try { const j = await ctx.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
        throw new RepoError(msg);
      }
      return (data as { estimate: DvfEstimate | null }).estimate;
    },
    async readListing(payload) {
      const { data, error } = await sb.functions.invoke('annonce', { body: payload });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        if (!ctx || ctx.status === 404 || ctx.status === 503) throw new FunctionUnavailable('La lecture des annonces n’est pas encore activée : collez le texte de l’annonce.');
        let msg = 'Lecture de l’annonce impossible pour le moment : collez le texte de l’annonce.';
        try { const j = await ctx.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
        throw new RepoError(msg);
      }
      return data as { listing: ListingData; url: string | null; assisted: boolean };
    },
    async readReceipt(payload) {
      const { data, error } = await sb.functions.invoke('justificatif', { body: payload });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        if (!ctx || ctx.status === 404 || ctx.status === 503) throw new FunctionUnavailable('Lecture automatique des justificatifs pas encore activée : complétez les lignes à la main.');
        let msg = 'Lecture automatique impossible pour ce fichier : complétez la ligne à la main.';
        try { const j = await ctx.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
        throw new RepoError(msg);
      }
      return (data as { receipt: ReceiptData }).receipt;
    },
    async readPiece(payload) {
      const { data, error } = await sb.functions.invoke('justificatif', { body: { ...payload, kind: 'piece' } });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        if (!ctx || ctx.status === 404 || ctx.status === 503) throw new FunctionUnavailable('Lecture automatique des documents pas encore activée : remplissez les champs à la main.');
        let msg = 'Lecture automatique impossible pour ce document : remplissez les champs à la main.';
        try { const j = await ctx.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
        throw new RepoError(msg);
      }
      const piece = (data as { piece?: PieceData }).piece;
      // ancienne version de la fonction (sans le type « piece ») : elle a lu un justificatif de dépense
      if (!piece) throw new FunctionUnavailable('Lecture automatique des documents pas encore activée : remplissez les champs à la main.');
      return piece;
    },
    async state() {
      const acc = await sb.rpc('iz_my_access').maybeSingle();
      if (missing(acc.error)) return null;
      const access = check(acc) as AccessState;
      // filtre sur l'utilisateur : un administrateur lit tous les abonnements (RLS), et maybeSingle() échouait
      // dès qu'un autre compte en avait un (menu Administration disparu le 15/11)
      const { data: s } = await sb.auth.getSession();
      const uid = s.session?.user.id ?? '';
      const [config, plans, sub, support, plan, invoices] = await Promise.all([
        sb.from('app_config').select('*').maybeSingle(),
        sb.from('plans').select('*').order('billing_interval'),
        sb.from('subscriptions').select('*').eq('user_id', uid).maybeSingle(),
        sb.from('support_access').select('granted_until').eq('user_id', uid).maybeSingle(),
        sb.rpc('iz_my_plan'),
        sb.from('billing_invoices').select('id, number, invoice_date, amount_paid_cents, currency, status, billing_reason, description, plan_code, period_start, period_end').eq('user_id', uid).order('invoice_date', { ascending: false }).limit(100),
      ]);
      const list = (check(plans) as Plan[]).sort((a, b) => (a.sort ?? 100) - (b.sort ?? 100));
      return {
        access, config: check(config) as AppConfig | null, plans: list, subscription: check(sub) as Subscription | null,
        supportUntil: (check(support) as { granted_until: string } | null)?.granted_until ?? null,
        plan: missing(plan.error) ? null : (check(plan) as PlanInfo),
        // table absente (migration du 21/10 non exécutée) : liste vide, sans erreur
        invoices: invoices.error ? [] : (invoices.data ?? []) as BillingInvoice[],
      };
    },
    async checkout(plan) { return String((await invoke({ action: 'checkout', plan })).url); },
    async buyFiscalPack() { return String((await invoke({ action: 'pack' })).url); },
    async buyAddon(item) { return String((await invoke({ action: 'achat', item })).url); },
    async setSocieteSlots(quantity) { await invoke({ action: 'societes', quantity }); },
    async societeOffer() {
      const r = await sb.rpc('iz_my_societe_offer');
      if (missing(r.error)) return null;
      return check(r) as SocieteOffer;
    },
    async useSciCredit(name) {
      const r = await sb.rpc('iz_use_sci_credit', { p_name: name });
      if (missing(r.error)) return { ok: true, reason: 'lancement' };
      return check(r) as { ok: boolean; reason: string };
    },
    async portal(plan?: string) { return String((await invoke({ action: 'portal', ...(plan ? { plan } : {}) })).url); },
    async invoiceUrl(id: string) { return String((await invoke({ action: 'invoice', id })).url); },
    async setSupportAccess(until) {
      const { data: s } = await sb.auth.getSession();
      const uid = s.session?.user.id;
      if (!uid) throw new RepoError('Session expirée.');
      if (until) check(await sb.from('support_access').upsert({ user_id: uid, granted_until: until }));
      else check(await sb.from('support_access').delete().eq('user_id', uid));
    },
    market: createSupabaseMarket(sb),
    tdfc: createSupabaseTdfc(sb),
    esign: createSupabaseEsign(sb),
    candidatures: createSupabaseCandidatures(sb),
    assurance: createSupabaseAssurance(sb),
    sciDossiers: createSupabaseSciDossiers(sb, invoke),
    legalNotices: createSupabaseLegalNotices(sb),
    management: createSupabaseManagement(sb),
    mfa: createSupabaseMfa(sb),
    admin: {
      async users() { return check(await sb.rpc('iz_admin_users')) as AdminUser[]; },
      async setManualAccess(userId, until, note, tier = 'pro') { check(await sb.rpc('iz_admin_set_manual_access', { p_user: userId, p_until: until, p_note: note, p_tier: tier })); },
      async setConfig(enforce, trialDays, email, trialTier = 'patrimoine') { check(await sb.rpc('iz_admin_set_config', { p_enforce: enforce, p_trial_days: trialDays, p_support_email: email, p_trial_tier: trialTier })); },
      async updatePlan(code, patch) { check(await sb.from('plans').update({ ...patch, updated_at: new Date().toISOString() }).eq('code', code)); },
      async incidents() { return check(await sb.rpc('iz_admin_incidents')) as Incident[]; },
      async incidentDone(i, done) { check(await sb.rpc('iz_admin_incident_done', { p_kind: i.kind, p_ref: i.ref, p_done: done })); },
      async retryEmail(id) { check(await sb.rpc('iz_admin_email_retry', { p_id: id })); },
      async purchases() {
        const r = await sb.from('purchases').select('id, user_id, kind, amount_cents, note, used_at, used_for, created_at').order('created_at', { ascending: false }).limit(300);
        return missing(r.error) ? [] : check(r) as Purchase[];
      },
      async purchaseDone(id) { check(await sb.rpc('iz_admin_purchase_done', { p_id: id })); },
      async audit() { return check(await sb.from('admin_audit').select('*').order('at', { ascending: false }).limit(300)) as AuditEntry[]; },
      async stripeEvents() { return check(await sb.from('stripe_events').select('*').order('received_at', { ascending: false }).limit(300)) as StripeEventRow[]; },
      async supportSummary(userId) { return check(await sb.rpc('iz_admin_support_summary', { p_user: userId })) as Record<string, number>; },
      async invite(email) { await invoke({ action: 'invite', email }); },
      async leads() { return check(await sb.from('platform_leads').select('*').order('created_at', { ascending: false })) as Lead[]; },
      async saveLead(id, input) {
        if (id) check(await sb.from('platform_leads').update(input).eq('id', id));
        else check(await sb.from('platform_leads').insert(input));
      },
      async deleteLead(id) { check(await sb.from('platform_leads').delete().eq('id', id)); },
      async subscribers() { return check(await sb.from('site_subscribers').select(SUBSCRIBER_COLUMNS).order('created_at', { ascending: false })) as SiteSubscriber[]; },
      async deleteSubscriber(id) { check(await sb.from('site_subscribers').delete().eq('id', id)); },
    },
  };
}

// ---------------------------------------------------------------- mode démonstration

const DEMO_KEY = 'immozen:demo:platform';
const demoOffer = (code: string, label: string, euros: number, interval: Plan['billing_interval'], tier: TierCode | null, sort: number): Plan =>
  ({ code, label, amount_cents: Math.round(euros * 100), currency: 'eur', billing_interval: interval, stripe_price_id: null, active: false, tier, kind: tier ? 'formule' : 'option', sort });
const DEMO_PLANS: Plan[] = [
  demoOffer('essentiel_mensuel', 'Essentiel, mensuel', 6.9, 'month', 'essentiel', 10), demoOffer('essentiel_annuel', 'Essentiel, annuel', 69, 'year', 'essentiel', 11),
  demoOffer('patrimoine_mensuel', 'Patrimoine, mensuel', 12.9, 'month', 'patrimoine', 20), demoOffer('patrimoine_annuel', 'Patrimoine, annuel', 129, 'year', 'patrimoine', 21),
  demoOffer('pro_mensuel', 'Pro, mensuel', 24.9, 'month', 'pro', 30), demoOffer('pro_annuel', 'Pro, annuel', 249, 'year', 'pro', 31),
  demoOffer('pack_fiscal', 'Pack fiscal (12 mois)', 49, 'year', null, 90),
  demoOffer('option_societe', 'Option société (par structure, mensuel)', 4.9, 'month', null, 91),
  demoOffer('creation_sci', 'Création de SCI', 118.8, 'year', null, 92), demoOffer('creation_sci_pro', 'Création de SCI (formule Pro)', 94.8, 'year', null, 93),
  demoOffer('bilan_structuration', 'Bilan de structuration', 290, 'year', null, 94),
];
interface DemoPlatform { config: AppConfig; plans: Plan[]; leads: Lead[]; audit: AuditEntry[]; supportUntil: string | null }

/** Mode démonstration : l'utilisateur local est administrateur ; aucun paiement possible. */
export function createDemoPlatform(storage: Storage, userId: () => string | null, email: () => string): PlatformApi {
  const read = (): DemoPlatform => {
    try {
      const v = storage.getItem(DEMO_KEY);
      if (v) {
        const d = JSON.parse(v) as DemoPlatform;
        // données enregistrées avant les formules : offres remplacées par la nouvelle grille
        if (!d.plans.some((p) => p.tier)) d.plans = DEMO_PLANS.map((p) => ({ ...p }));
        return d;
      }
    } catch { /* stockage indisponible */ }
    return {
      config: { enforce_subscription: false, trial_days: 30, support_email: null, updated_at: new Date().toISOString(), trial_tier: 'decouverte', demo_tier: 'pro' },
      plans: DEMO_PLANS.map((p) => ({ ...p })),
      leads: [], audit: [], supportUntil: null,
    };
  };
  const write = (d: DemoPlatform) => { try { storage.setItem(DEMO_KEY, JSON.stringify(d)); } catch { /* stockage indisponible */ } };
  const log = (d: DemoPlatform, action: string, details: Record<string, unknown> = {}) =>
    d.audit.unshift({ id: d.audit.length + 1, admin_id: userId(), action, target_user: null, details, at: new Date().toISOString() });
  const noPay = () => { throw new RepoError('Mode démonstration : aucun paiement n’est possible.'); };
  return {
    async ask() {
      const r = demoReply();
      if (!r) throw new AssistantUnavailable('Mode démonstration : aide intégrée seulement.');
      return r;
    },
    async dvf() { throw new FunctionUnavailable('Mode démonstration.'); },
    async readListing() { throw new FunctionUnavailable('Mode démonstration : la page de l’annonce n’est pas téléchargée. Collez le texte de l’annonce.'); },
    async readReceipt() { throw new FunctionUnavailable('Mode démonstration : pas de lecture automatique des photos. Les PDF contenant du texte sont lus ; complétez les autres lignes à la main.'); },
    async readPiece() { throw new FunctionUnavailable('Mode démonstration : pas de lecture automatique des documents. Remplissez les champs à la main.'); },
    async state() {
      const d = read();
      return { access: { has_access: true, reason: 'administrateur', until: null, is_admin: true, enforce: d.config.enforce_subscription }, config: d.config, plans: d.plans, subscription: null, supportUntil: d.supportUntil,
        plan: demoPlan(d.config.demo_tier ?? 'pro', d.config.enforce_subscription) };
    },
    checkout: async () => noPay(),
    buyFiscalPack: async () => noPay(),
    buyAddon: async () => noPay(),
    setSocieteSlots: async () => noPay(),
    societeOffer: async () => ({ allowance: null, slots: 0, used: 0, sci_credits: 0, sci_paid_for: [], bilans: 0 }),
    useSciCredit: async () => ({ ok: true, reason: 'administrateur' }),
    portal: async () => noPay(),
    invoiceUrl: async () => noPay(),
    async setSupportAccess(until) { const d = read(); d.supportUntil = until; write(d); },
    market: createDemoMarket(storage, () => todayParis()),
    tdfc: createDemoTdfc(storage),
    esign: createDemoEsign(storage, userId, email),
    candidatures: createDemoCandidatures(storage, userId, email),
    assurance: createDemoAssurance(storage, userId),
    sciDossiers: createDemoSciDossiers(storage, userId),
    legalNotices: createDemoLegalNotices(storage),
    management: createDemoManagement(storage, userId),
    mfa: createDemoMfa(storage, typeof sessionStorage === 'undefined' ? storage : sessionStorage),
    admin: {
      async users() {
        const id = userId() ?? 'demo';
        return [{ user_id: id, email: email(), created_at: new Date().toISOString(), last_sign_in_at: new Date().toISOString(), is_admin: true, status: 'none', source: null,
          plan_code: null, current_period_end: null, cancel_at_period_end: false, has_access: true, access_reason: 'administrateur', support_until: read().supportUntil }];
      },
      async setManualAccess() { throw new RepoError('Mode démonstration : un seul compte local.'); },
      async setConfig(enforce, trialDays, supportEmail, trialTier = 'decouverte', demoTier) {
        const d = read();
        d.config = { enforce_subscription: enforce, trial_days: trialDays, support_email: supportEmail.trim() || null, updated_at: new Date().toISOString(),
          trial_tier: trialTier, demo_tier: demoTier ?? d.config.demo_tier ?? 'pro' };
        log(d, 'configuration', { ...d.config });
        write(d);
      },
      async updatePlan(code, patch) {
        const d = read();
        if (patch.stripe_price_id && !/^price_[A-Za-z0-9]+$/.test(patch.stripe_price_id)) throw new RepoError('Identifiant de prix Stripe invalide (price_…).');
        d.plans = d.plans.map((p) => (p.code === code ? { ...p, ...patch } : p));
        write(d);
      },
      async incidents() { return []; },
      async incidentDone() { throw new RepoError('Mode démonstration : aucun incident.'); },
      async retryEmail() { throw new RepoError('Mode démonstration : aucun e-mail n’est envoyé.'); },
      async purchases() { return []; },
      async purchaseDone() { throw new RepoError('Mode démonstration : aucun achat.'); },
      async audit() { return read().audit; },
      async stripeEvents() { return []; },
      async supportSummary() { throw new RepoError('Mode démonstration : pas d’autre compte.'); },
      async invite() { throw new RepoError('Mode démonstration : aucune invitation n’est envoyée.'); },
      async leads() { return read().leads; },
      async saveLead(id, input) {
        const d = read();
        if (!input.name.trim()) throw new RepoError('Le nom est obligatoire.');
        const now = new Date().toISOString();
        if (id) d.leads = d.leads.map((l) => (l.id === id ? { ...l, ...input, version: l.version + 1, updated_at: now } : l));
        else d.leads.unshift({ id: crypto.randomUUID(), ...input, version: 1, created_at: now, updated_at: now });
        write(d);
      },
      async deleteLead(id) { const d = read(); d.leads = d.leads.filter((l) => l.id !== id); write(d); },
      async subscribers() { return []; },
      async deleteSubscriber() { throw new RepoError('Mode démonstration : aucun inscrit.'); },
    },
  };
}
