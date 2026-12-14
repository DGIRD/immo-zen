/**
 * Candidatures des locataires par lien public : règles et déroulé (module partagé sans dépendance à Deno).
 *
 * Utilisé par la fonction serveur « candidature » (base Supabase, rôle service), par le mode démonstration
 * (stockage local) et par le formulaire (contrôles affichés au candidat), et testé sous Node.
 *
 * Déroulé :
 *  1. le bailleur crée un lien pour un bien (loyer, charges, dépôt de garantie, disponibilité) et le diffuse ;
 *  2. le candidat (sans compte) remplit le formulaire : un ou plusieurs colocataires, un garant facultatif
 *     par candidat, la liste des justificatifs qu'il va envoyer ;
 *  3. le serveur contrôle les réponses, crée le dossier (état « dépôt en cours ») et renvoie un lien d'envoi
 *     signé par justificatif (stockage privé, dossier du bailleur) ;
 *  4. une fois les fichiers envoyés, le candidat confirme : le serveur vérifie chaque fichier (présence, taille),
 *     passe le dossier à « reçu » et prévient le bailleur.
 *
 * Conformité :
 *  - seules les pièces du décret n° 2015-1437 du 5 novembre 2015 sont proposées (identité, domicile, activité,
 *    ressources ; Visale pour la garantie) ; les pièces interdites sont rappelées au candidat ;
 *  - un dossier non retenu est supprimé 3 mois après son dépôt (référentiel CNIL de la gestion locative) ;
 *  - un envoi abandonné est supprimé après un jour.
 */
import type { MailMessage } from './outbox.ts';

// ------------------------------------------------------------------ catalogue

export type Situation = 'cdi' | 'cdd' | 'interim' | 'fonctionnaire' | 'independant' | 'etudiant' | 'alternance' | 'retraite' | 'sans_emploi' | 'autre';
export const SITUATION_LABELS: Record<Situation, string> = {
  cdi: 'Salarié en CDI', cdd: 'Salarié en CDD', interim: 'Intérimaire', fonctionnaire: 'Fonctionnaire', independant: 'Indépendant, profession libérale, chef d’entreprise',
  etudiant: 'Étudiant', alternance: 'Apprenti ou alternant', retraite: 'Retraité', sans_emploi: 'Sans emploi', autre: 'Autre situation',
};
export type IncomePeriod = 'mensuel' | 'annuel';
export type FileCategory = 'identite' | 'domicile' | 'activite' | 'avis_imposition' | 'bulletins_salaire' | 'autres_ressources' | 'visale' | 'autre';

/** Justificatifs proposés : liste limitative du décret n° 2015-1437 (candidat et caution personne physique). */
export const FILE_CATEGORIES: Record<FileCategory, { label: string; hint: string }> = {
  identite: { label: 'Pièce d’identité', hint: 'Carte d’identité, passeport ou permis de conduire (français ou étranger) ; titre de séjour pour un candidat étranger.' },
  domicile: { label: 'Justificatif de domicile', hint: 'Trois dernières quittances de loyer, attestation d’hébergement, dernier avis de taxe foncière ou titre de propriété (garant : dernière quittance, facture d’eau, de gaz ou d’électricité ou attestation d’assurance de moins de 3 mois).' },
  activite: { label: 'Justificatif d’activité', hint: 'Contrat de travail ou de stage, attestation de l’employeur, extrait Kbis, carte professionnelle ; carte d’étudiant ou certificat de scolarité.' },
  avis_imposition: { label: 'Avis d’imposition', hint: 'Dernier avis d’imposition ou de non-imposition (le candidat peut ajouter l’avant-dernier).' },
  bulletins_salaire: { label: 'Bulletins de salaire', hint: 'Trois derniers bulletins de salaire.' },
  autres_ressources: { label: 'Autres ressources', hint: 'Bilans ou attestation du comptable, justificatifs de pension, retraite, allocations, bourse, indemnités de stage, simulation d’aide au logement, revenus fonciers.' },
  visale: { label: 'Visa Visale', hint: 'Visa de la garantie Visale (Action Logement).' },
  autre: { label: 'Autre pièce de la liste officielle', hint: 'Uniquement une pièce prévue par le décret n° 2015-1437 (par exemple un titre de séjour ou une traduction).' },
};
/** Pièces qu'un bailleur ne peut pas demander (loi du 6 juillet 1989, art. 22-2) : rappelées au candidat. */
export const FORBIDDEN_DOCUMENTS = [
  'relevés de compte bancaire ou attestation de bonne tenue de compte', 'carte Vitale', 'photo d’identité', 'livret de famille, contrat de mariage, jugement de divorce',
  'extrait de casier judiciaire', 'dossier médical', 'chèque de réservation', 'attestation de l’ancien bailleur autre que celle d’être à jour des loyers',
  'autorisation de prélèvement automatique', 'copie de relevé de compte ou de carte bancaire',
];

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_FILES_PER_PERSON = 15;
export const MAX_FILES = 80;
export const MAX_GUARANTORS = 2;
export const MAX_APPLICATIONS_PER_LINK = 300;
export const MAX_APPLICATIONS_PER_HOUR = 5;
export const RETENTION_MONTHS = 3;
export const UPLOAD_HOURS = 2;
export const FILE_TYPES: Record<string, string> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/heic': 'HEIC' };
const EXT_TYPES: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };
export const CONSENT_TEXT =
  'J’atteste l’exactitude des informations transmises et que chaque garant a accepté que ses informations et justificatifs soient communiqués. ' +
  `J’ai lu l’information sur mes données : elles servent uniquement à l’étude de ce dossier par le bailleur, sont conservées ${RETENTION_MONTHS} mois au plus si la candidature n’est pas retenue, et je peux en demander la suppression au bailleur à tout moment.`;

export function fileMime(name: string, type: string): string | null {
  if (FILE_TYPES[type]) return type;
  return EXT_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? null;
}
export const safeFileName = (s: string) => (s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-100)) || 'fichier';

// ------------------------------------------------------------------ saisie

export interface PersonInput {
  first_name: string; last_name: string; email: string; phone: string; address: string;
  situation: Situation | ''; employer: string;
  income_amount: number | null; income_period: IncomePeriod;
}
export interface GuarantorInput extends PersonInput { kind: 'physique' | 'visale'; visale_number: string }
export interface CandidateInput extends PersonInput { guarantors: GuarantorInput[] }
/** Justificatif annoncé : `person` = « c0 » (candidat 1), « c0g0 » (premier garant du candidat 1)… */
export interface FileDecl { person: string; category: FileCategory; name: string; size: number; type: string }
export interface ApplicationInput {
  candidates: CandidateInput[];
  move_in_date: string | null;
  message: string;
  consent: boolean;
  files: FileDecl[];
  /** Champ piège invisible (robots) : doit rester vide. */
  website?: string;
}

export const emptyPerson = (): PersonInput => ({ first_name: '', last_name: '', email: '', phone: '', address: '', situation: '', employer: '', income_amount: null, income_period: 'mensuel' });
export const emptyGuarantor = (): GuarantorInput => ({ ...emptyPerson(), kind: 'physique', visale_number: '' });
export const emptyCandidate = (): CandidateInput => ({ ...emptyPerson(), guarantors: [] });

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^\+?[0-9 .()-]{6,25}$/;
const fullName = (p: { first_name?: string | null; last_name: string }) => [p.first_name, p.last_name].map((x) => x?.trim()).filter(Boolean).join(' ');
export const personKey = (c: number, g?: number) => (g === undefined ? `c${c}` : `c${c}g${g}`);
export function personLabel(input: Pick<ApplicationInput, 'candidates'>, key: string): string {
  const m = /^c(\d+)(?:g(\d+))?$/.exec(key);
  if (!m) return key;
  const c = input.candidates[Number(m[1])];
  const n = Number(m[1]) + 1;
  if (m[2] === undefined) return fullName(c ?? { last_name: '' }) || `Candidat ${n}`;
  const g = c?.guarantors[Number(m[2])];
  return g?.kind === 'visale' ? `Garantie Visale de ${fullName(c ?? { last_name: '' }) || `candidat ${n}`}` : (g && fullName(g)) || `Garant ${Number(m[2]) + 1} du candidat ${n}`;
}

/** Revenu mensuel (annuel ÷ 12). */
export const monthlyIncome = (p: { income_amount: number | null; income_period: IncomePeriod | null }) =>
  p.income_amount == null ? null : p.income_period === 'annuel' ? Math.round((p.income_amount / 12) * 100) / 100 : p.income_amount;

export interface LinkTerms { max_candidates: number; available_from: string | null }

/**
 * Contrôle des réponses : erreurs par champ (clé « c0.last_name », « c0g0.email », « files »…).
 * Les mêmes règles s'appliquent dans le formulaire et sur le serveur.
 */
export function validateApplication(input: ApplicationInput, link: LinkTerms): Record<string, string> {
  const e: Record<string, string> = {};
  if (!input.candidates.length) e.candidates = 'Ajoutez au moins un candidat.';
  if (input.candidates.length > link.max_candidates) e.candidates = link.max_candidates === 1 ? 'Ce logement est proposé à un seul locataire.' : `${link.max_candidates} colocataires au plus pour ce logement.`;
  const emails = new Set<string>();
  const person = (k: string, p: PersonInput, garant: boolean) => {
    if (!p.last_name.trim()) e[`${k}.last_name`] = 'Nom requis.';
    if (!p.first_name.trim()) e[`${k}.first_name`] = 'Prénom requis.';
    if (p.last_name.length > 120 || p.first_name.length > 120) e[`${k}.last_name`] = '120 caractères au plus.';
    const mail = p.email.trim().toLowerCase();
    if (!mail) e[`${k}.email`] = 'E-mail requis.';
    else if (!EMAIL.test(mail) || mail.length > 200) e[`${k}.email`] = 'Adresse e-mail invalide.';
    else if (!garant) { if (emails.has(mail)) e[`${k}.email`] = 'Chaque colocataire doit avoir sa propre adresse e-mail.'; emails.add(mail); }
    if (!p.phone.trim()) e[`${k}.phone`] = 'Téléphone requis.';
    else if (!PHONE.test(p.phone.trim())) e[`${k}.phone`] = 'Numéro de téléphone invalide.';
    if (garant && !p.address.trim()) e[`${k}.address`] = 'Adresse du garant requise (acte de cautionnement).';
    if (p.address.length > 300) e[`${k}.address`] = '300 caractères au plus.';
    if (!p.situation) e[`${k}.situation`] = 'Choisissez la situation professionnelle.';
    if (p.employer.length > 200) e[`${k}.employer`] = '200 caractères au plus.';
    if (p.income_amount == null || !Number.isFinite(p.income_amount)) e[`${k}.income_amount`] = 'Revenus requis (0 si aucun).';
    else if (p.income_amount < 0 || p.income_amount >= 1e8) e[`${k}.income_amount`] = 'Montant invalide.';
  };
  input.candidates.forEach((c, i) => {
    person(personKey(i), c, false);
    if (c.guarantors.length > MAX_GUARANTORS) e[`${personKey(i)}.guarantors`] = `${MAX_GUARANTORS} garants au plus par candidat.`;
    c.guarantors.forEach((g, j) => {
      const k = personKey(i, j);
      if (g.kind === 'visale') {
        if (!/^[A-Za-z0-9 -]{4,40}$/.test(g.visale_number.trim())) e[`${k}.visale_number`] = 'Numéro du visa Visale requis.';
      } else person(k, g, true);
    });
  });
  if (input.move_in_date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.move_in_date)) e.move_in_date = 'Date invalide.';
    else if (link.available_from && input.move_in_date < link.available_from) e.move_in_date = `Le logement est disponible à partir du ${link.available_from.split('-').reverse().join('/')}.`;
  }
  if (input.message.length > 2000) e.message = '2 000 caractères au plus.';
  // justificatifs : pièces de la liste officielle, 20 Mo, identité et ressources pour chaque personne
  const keys = new Set(input.candidates.flatMap((c, i) => [personKey(i), ...c.guarantors.map((_, j) => personKey(i, j))]));
  if (input.files.length > MAX_FILES) e.files = `${MAX_FILES} justificatifs au plus par dossier.`;
  const byPerson = new Map<string, FileDecl[]>();
  for (const f of input.files) {
    if (!keys.has(f.person)) { e.files = 'Justificatif rattaché à une personne inconnue.'; continue; }
    if (!(f.category in FILE_CATEGORIES)) { e.files = 'Type de justificatif non prévu par la liste officielle.'; continue; }
    if (!fileMime(f.name, f.type)) e[`${f.person}.files`] = `Format non accepté (${f.name}) : PDF, JPEG, PNG, WebP ou HEIC.`;
    else if (!(f.size > 0)) e[`${f.person}.files`] = `Fichier vide (${f.name}).`;
    else if (f.size > MAX_FILE_BYTES) e[`${f.person}.files`] = `Fichier trop volumineux (${f.name}) : 20 Mo au plus par document.`;
    byPerson.set(f.person, [...(byPerson.get(f.person) ?? []), f]);
  }
  input.candidates.forEach((c, i) => {
    const need = (k: string, what: string, ok: (fs: FileDecl[]) => boolean) => {
      const fs = byPerson.get(k) ?? [];
      if (fs.length > MAX_FILES_PER_PERSON) e[`${k}.files`] = `${MAX_FILES_PER_PERSON} justificatifs au plus par personne.`;
      else if (!e[`${k}.files`] && !ok(fs)) e[`${k}.files`] = what;
    };
    const hasId = (fs: FileDecl[]) => fs.some((f) => f.category === 'identite');
    const hasIncome = (fs: FileDecl[]) => fs.some((f) => ['avis_imposition', 'bulletins_salaire', 'autres_ressources'].includes(f.category));
    need(personKey(i), 'Ajoutez au moins une pièce d’identité et un justificatif de ressources.', (fs) => hasId(fs) && hasIncome(fs));
    c.guarantors.forEach((g, j) => need(personKey(i, j), g.kind === 'visale' ? 'Ajoutez le visa Visale.' : 'Ajoutez au moins une pièce d’identité et un justificatif de ressources du garant.',
      (fs) => (g.kind === 'visale' ? fs.some((f) => f.category === 'visale') : hasId(fs) && hasIncome(fs))));
  });
  if (!input.consent) e.consent = 'Cochez la case pour envoyer votre dossier.';
  return e;
}

// ------------------------------------------------------------------ données

export type ApplicationStatus = 'depot_en_cours' | 'recue' | 'retenue' | 'refusee';
export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  depot_en_cours: 'Envoi en cours', recue: 'À étudier', retenue: 'Retenue', refusee: 'Refusée',
};

export interface LinkRow {
  id: string; user_id: string; property_id: string; token: string; title: string; furnished: boolean;
  rent_hc: number; charges_amount: number; deposit_amount: number; available_from: string | null; max_candidates: number;
  landlord_message: string | null; active: boolean; expires_at: string | null; created_at: string; updated_at: string;
}
export interface ApplicationRow {
  id: string; user_id: string; link_id: string | null; property_id: string; status: ApplicationStatus;
  move_in_date: string | null; message: string | null; upload_token_hash: string | null; ip: string | null; user_agent: string | null;
  consent_text: string; lease_id: string | null; created_at: string; submitted_at: string | null; decided_at: string | null; purge_after: string | null;
}
export interface PersonRow {
  id: string; application_id: string; user_id: string; role: 'candidat' | 'garant'; candidate_id: string | null; position: number;
  guarantor_kind: 'physique' | 'visale' | null; visale_number: string | null;
  first_name: string | null; last_name: string; email: string | null; phone: string | null; address: string | null;
  situation: Situation | null; employer: string | null; income_amount: number | null; income_period: IncomePeriod | null; created_at: string;
}
export interface FileRow {
  id: string; application_id: string; person_id: string; user_id: string; category: FileCategory; file_name: string; mime_type: string;
  size_bytes: number; storage_path: string; uploaded_at: string | null; created_at: string;
}
export interface PropertyInfo { title: string; address: string | null; zip: string | null; city: string | null; property_type: string; surface: number | null; rooms: number | null }

export interface CandidatureStore {
  linkByToken(token: string): Promise<LinkRow | null>;
  property(userId: string, propertyId: string): Promise<PropertyInfo | null>;
  /** Nombre de dossiers déposés depuis cette adresse IP depuis une date (limite anti-abus). */
  recentFromIp(ip: string, sinceIso: string): Promise<number>;
  countForLink(linkId: string): Promise<number>;
  insertApplication(r: ApplicationRow): Promise<void>;
  updateApplication(id: string, patch: Partial<ApplicationRow>): Promise<void>;
  application(id: string): Promise<ApplicationRow | null>;
  insertPeople(rows: PersonRow[]): Promise<void>;
  people(applicationId: string): Promise<PersonRow[]>;
  insertFiles(rows: FileRow[]): Promise<void>;
  files(applicationId: string): Promise<FileRow[]>;
  updateFile(id: string, patch: Partial<FileRow>): Promise<void>;
  /** Lien d'envoi signé (en ligne) ; null : envoi direct par l'appelant (démonstration). */
  uploadTarget(path: string): Promise<{ url: string; token: string } | null>;
  /** Taille du fichier déposé, null s'il est absent. */
  objectSize(path: string): Promise<number | null>;
  landlordEmail(userId: string): Promise<string | null>;
}

export interface CandidatureDeps {
  store: CandidatureStore;
  mail?: (m: MailMessage) => Promise<void>;
  html?: (subject: string, text: string) => string;
  appUrl: string;
  now?: () => Date;
}
export interface Meta { ip: string | null; userAgent: string | null }
export class CandidatureError extends Error {
  constructor(message: string, readonly status = 400, readonly fields?: Record<string, string>) { super(message); }
}

/** Ce que voit le candidat en ouvrant le lien. */
export interface PublicLink {
  title: string; property: { title: string; city: string | null; zip: string | null; property_type: string; surface: number | null; rooms: number | null };
  furnished: boolean; rent_hc: number; charges_amount: number; deposit_amount: number; available_from: string | null; max_candidates: number;
  landlord_message: string | null;
}
export interface SubmitResult {
  application_id: string; upload_token: string;
  uploads: { file_id: string; index: number; path: string; signed: { url: string; token: string } | null }[];
}

export function applyUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/?$/, '/')}#/candidater?lien=${token}`;
}

export async function sha256Hex(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const eur = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 2 }).replace(/[  ]/g, ' ')} €`;
const FOOTER = '--\nMessage envoyé avec Immo-Zen. L’équipe Immo-Zen se tient à votre disposition pour toute question sur le service : contact@immo-zen.fr';

export function createCandidature(deps: CandidatureDeps) {
  const { store } = deps;
  const now = () => (deps.now ? deps.now() : new Date());
  const iso = () => now().toISOString();
  async function send(to: string, subject: string, body: string) {
    if (!deps.mail) return false;
    const text = `${body}\n\n${FOOTER}`;
    try { await deps.mail({ to: [to], subject, text, ...(deps.html ? { html: deps.html(subject, text) } : {}), attachments: [] }); return true; } catch { return false; }
  }

  async function openLink(token: string): Promise<LinkRow> {
    if (!/^[0-9a-f]{64}$/.test(token)) throw new CandidatureError('Lien de candidature invalide.', 404);
    const link = await store.linkByToken(token);
    if (!link) throw new CandidatureError('Lien de candidature invalide.', 404);
    if (!link.active || (link.expires_at && Date.parse(link.expires_at) < now().getTime())) throw new CandidatureError('Ce logement n’accepte plus de candidatures.', 410);
    return link;
  }

  return {
    /** Présentation du logement au candidat. */
    async link(token: string): Promise<PublicLink> {
      const l = await openLink(token);
      const p = await store.property(l.user_id, l.property_id);
      return {
        title: l.title, furnished: l.furnished, rent_hc: Number(l.rent_hc), charges_amount: Number(l.charges_amount), deposit_amount: Number(l.deposit_amount),
        available_from: l.available_from, max_candidates: l.max_candidates, landlord_message: l.landlord_message,
        property: { title: p?.title ?? l.title, city: p?.city ?? null, zip: p?.zip ?? null, property_type: p?.property_type ?? 'appartement', surface: p?.surface ?? null, rooms: p?.rooms ?? null },
      };
    },

    /** Dépôt du formulaire : dossier créé (envoi en cours) et liens d'envoi des justificatifs. */
    async submit(token: string, meta: Meta, input: ApplicationInput): Promise<SubmitResult> {
      const link = await openLink(token);
      if (input.website) throw new CandidatureError('Envoi refusé.', 400);
      const errors = validateApplication(input, link);
      if (Object.keys(errors).length) throw new CandidatureError(Object.values(errors)[0]!, 400, errors);
      if (meta.ip && (await store.recentFromIp(meta.ip, new Date(now().getTime() - 3600_000).toISOString())) >= MAX_APPLICATIONS_PER_HOUR) {
        throw new CandidatureError('Trop de dossiers envoyés depuis cette connexion : réessayez dans une heure.', 429);
      }
      if ((await store.countForLink(link.id)) >= MAX_APPLICATIONS_PER_LINK) throw new CandidatureError('Ce logement a reçu trop de candidatures : contactez le bailleur.', 429);

      const id = crypto.randomUUID();
      const uploadToken = randomToken();
      const created = iso();
      const clean = (s: string, n: number) => s.trim().slice(0, n) || null;
      await store.insertApplication({
        id, user_id: link.user_id, link_id: link.id, property_id: link.property_id, status: 'depot_en_cours',
        move_in_date: input.move_in_date || null, message: clean(input.message, 2000), upload_token_hash: await sha256Hex(uploadToken),
        ip: meta.ip, user_agent: meta.userAgent?.slice(0, 400) ?? null, consent_text: CONSENT_TEXT, lease_id: null,
        created_at: created, submitted_at: null, decided_at: null, purge_after: null,
      });
      const ids = new Map<string, string>();
      const people: PersonRow[] = [];
      const row = (p: PersonInput, role: PersonRow['role'], position: number, candidateId: string | null, g?: GuarantorInput): PersonRow => ({
        id: crypto.randomUUID(), application_id: id, user_id: link.user_id, role, candidate_id: candidateId, position,
        guarantor_kind: g ? g.kind : null, visale_number: g?.kind === 'visale' ? g.visale_number.trim() : null,
        first_name: clean(p.first_name, 120), last_name: p.last_name.trim().slice(0, 120) || (g?.kind === 'visale' ? 'Visale' : '—'),
        email: clean(p.email.toLowerCase(), 200), phone: clean(p.phone, 40), address: clean(p.address, 300),
        situation: p.situation || null, employer: clean(p.employer, 200),
        income_amount: p.income_amount ?? null, income_period: p.income_amount == null ? null : p.income_period, created_at: created,
      });
      input.candidates.forEach((c, i) => {
        const cr = row(c, 'candidat', i, null);
        people.push(cr); ids.set(personKey(i), cr.id);
        c.guarantors.forEach((g, j) => {
          const gr = g.kind === 'visale' ? row({ ...emptyPerson(), last_name: 'Visale', first_name: 'Garantie' }, 'garant', j, cr.id, g) : row(g, 'garant', j, cr.id, g);
          people.push(gr); ids.set(personKey(i, j), gr.id);
        });
      });
      await store.insertPeople(people);
      const files: FileRow[] = input.files.map((f) => {
        const fid = crypto.randomUUID();
        return {
          id: fid, application_id: id, person_id: ids.get(f.person)!, user_id: link.user_id, category: f.category,
          file_name: safeFileName(f.name).slice(-200), mime_type: fileMime(f.name, f.type)!, size_bytes: f.size,
          storage_path: `${link.user_id}/candidatures/${id}/${fid}-${safeFileName(f.name)}`, uploaded_at: null, created_at: created,
        };
      });
      await store.insertFiles(files);
      const uploads = [];
      for (const [index, f] of files.entries()) uploads.push({ file_id: f.id, index, path: f.storage_path, signed: await store.uploadTarget(f.storage_path) });
      return { application_id: id, upload_token: uploadToken, uploads };
    },

    /** Fin de l'envoi : vérification des fichiers, dossier transmis au bailleur. */
    async complete(applicationId: string, uploadToken: string, _meta: Meta): Promise<{ missing: string[] }> {
      const a = await store.application(applicationId);
      if (!a || !a.upload_token_hash || !uploadToken || (await sha256Hex(uploadToken)) !== a.upload_token_hash) throw new CandidatureError('Envoi introuvable ou déjà terminé.', 404);
      if (a.status !== 'depot_en_cours') throw new CandidatureError('Dossier déjà transmis.', 409);
      if (now().getTime() - Date.parse(a.created_at) > UPLOAD_HOURS * 3600_000) throw new CandidatureError('Délai d’envoi dépassé : recommencez votre candidature.', 410);
      const files = await store.files(a.id);
      const missing: string[] = [];
      for (const f of files) {
        const size = await store.objectSize(f.storage_path);
        if (size == null) { missing.push(f.file_name); continue; }
        if (size > MAX_FILE_BYTES) throw new CandidatureError(`Fichier trop volumineux (${f.file_name}) : 20 Mo au plus.`);
        await store.updateFile(f.id, { size_bytes: size, uploaded_at: iso() });
      }
      if (missing.length) return { missing };
      await store.updateApplication(a.id, { status: 'recue', upload_token_hash: null, submitted_at: iso() });

      const people = await store.people(a.id);
      const candidates = people.filter((p) => p.role === 'candidat').sort((x, y) => x.position - y.position);
      const names = candidates.map(fullName).join(', ');
      const landlord = await store.landlordEmail(a.user_id);
      if (landlord) {
        const total = candidates.reduce((s, c) => s + (monthlyIncome(c) ?? 0), 0);
        await send(landlord, `Nouvelle candidature : ${names}`,
          `Bonjour,\n\nUne nouvelle candidature a été déposée pour votre logement : ${names} (${candidates.length} candidat${candidates.length > 1 ? 's' : ''}, ${files.length} justificatif${files.length > 1 ? 's' : ''}).\n` +
          `Revenus mensuels déclarés des candidats : ${eur(total)}.\n\nConsultez le dossier dans Immo-Zen (Mes biens, Candidatures) :\n${deps.appUrl.replace(/\/?$/, '/')}#/candidatures\n\n` +
          `Le dossier sera supprimé automatiquement ${RETENTION_MONTHS} mois après son dépôt s’il n’est pas retenu.`);
      }
      for (const c of candidates) {
        if (!c.email) continue;
        await send(c.email, 'Votre candidature a bien été transmise',
          `Bonjour ${fullName(c)},\n\nVotre dossier de candidature (${files.length} justificatif${files.length > 1 ? 's' : ''}) a bien été transmis au bailleur. Il vous répondra directement.\n\n` +
          `Vos informations servent uniquement à l’étude de votre candidature. Si elle n’est pas retenue, votre dossier est supprimé au plus tard ${RETENTION_MONTHS} mois après son dépôt. Vous pouvez en demander la suppression au bailleur à tout moment.`);
      }
      return { missing: [] };
    },
  };
}
export type Candidature = ReturnType<typeof createCandidature>;
