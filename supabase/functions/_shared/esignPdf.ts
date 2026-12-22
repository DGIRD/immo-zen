/**
 * Signature électronique des baux : apposition des signatures sur le PDF et dossier de preuve.
 * Module partagé sans dépendance à Deno (testé sous Node, utilisé aussi par le mode démonstration).
 *
 * Le PDF soumis à la signature est généré avec des cadres de signature dont la position est connue
 * (SignBox). À la fin de la procédure, chaque signature manuscrite (image PNG) est placée dans son
 * cadre avec la date et l'heure de signature, puis un dossier de preuve est ajouté en fin de document.
 */
import { pdfSafe } from './receiptPdf.ts';

/** Cadre de signature dans le PDF (coordonnées PDF : origine en bas à gauche, en points). */
export interface SignBox {
  party: number; page: number; x: number; y: number; width: number; height: number; label: string;
  /** Emplacement de la date après « Fait à …, le » : date de la dernière signature, inscrite à la finalisation. */
  date?: { page: number; x: number; y: number; size: number };
  /** Paraphe du signataire (initiales), apposé en bas de chaque page du document. */
  initials?: string;
}

export interface ProofSigner {
  role: 'bailleur' | 'locataire' | 'signataire';
  name: string;
  email: string;
  box: number;
  signed_at: string;
  /** Image PNG de la signature (data URL). */
  image: string;
  ip: string | null;
  user_agent: string | null;
  /** Mode d'identification du signataire. */
  method: 'compte' | 'code_email';
  consent_text: string | null;
}
export interface ProofEvent { at: string; event: string; signer: string | null; ip: string | null }
export interface ProofRequest { id: string; title: string; original_sha256: string; created_at: string; completed_at: string; landlord_name: string; kind?: string }

/** Libellés des événements du journal. */
export const EVENT_LABELS: Record<string, string> = {
  creation: 'Procédure créée',
  envoi: 'Invitation à signer envoyée par e-mail',
  lien: 'Lien de signature communiqué par l’expéditeur',
  ouverture: 'Document ouvert par le signataire',
  code_envoye: 'Code à usage unique envoyé par e-mail',
  code_errone: 'Code erroné saisi',
  signature: 'Signature apposée',
  relance: 'Relance envoyée',
  annulation: 'Procédure annulée',
  expiration: 'Procédure expirée',
  finalisation: 'Document signé scellé et archivé',
  integrite: 'Contrôle d’intégrité du document en échec',
  erreur_finalisation: 'Scellement du document en échec (à relancer)',
};

const PARIS = 'Europe/Paris';
/** « 13/12/2026 » en heure de Paris. */
export function parisDate(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));
}

/** « 13/12/2026 à 11:42:05 » en heure de Paris. */
export function parisDateTime(iso: string): string {
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat('fr-FR', { timeZone: PARIS, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
  const time = new Intl.DateTimeFormat('fr-FR', { timeZone: PARIS, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d);
  return `${date} à ${time}`;
}

/** Ligne imprimée sous chaque signature. */
export function stampLine(iso: string): string {
  return `Signé électroniquement le ${parisDateTime(iso)} (heure de Paris)`;
}

export function dataUrlBytes(dataUrl: string): Uint8Array {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw new Error('Image de signature invalide (PNG attendu).');
  const bin = atob(m[1]!);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PdfLib = { PDFDocument: { load(b: Uint8Array): Promise<any> }; StandardFonts: { Helvetica: string; HelveticaBold: string; HelveticaOblique?: string }; rgb(r: number, g: number, b: number): unknown };

const W = 595.28, H = 841.89, M = 50;

export async function stampSignedPdf(lib: PdfLib, input: { original: Uint8Array; boxes: SignBox[]; signers: ProofSigner[]; request: ProofRequest; events: ProofEvent[] }): Promise<Uint8Array> {
  const pdf = await lib.PDFDocument.load(input.original);
  const font = await pdf.embedFont(lib.StandardFonts.Helvetica);
  const bold = await pdf.embedFont(lib.StandardFonts.HelveticaBold);
  const ink = lib.rgb(0.09, 0.2, 0.18), grey = lib.rgb(0.35, 0.38, 0.37), rule = lib.rgb(0.8, 0.85, 0.82), blue = lib.rgb(0.05, 0.15, 0.45);
  const pages = pdf.getPages();

  // 1. signatures dans leurs cadres
  for (const s of input.signers) {
    const box = input.boxes[s.box];
    if (!box) throw new Error(`Cadre de signature introuvable pour ${s.name}.`);
    const page = pages[box.page];
    if (!page) throw new Error('Page de signature introuvable dans le document.');
    const img = await pdf.embedPng(dataUrlBytes(s.image));
    // zone utile : sous le libellé (2 lignes) et au-dessus de la mention de date
    const top = box.y + box.height - 28, bottom = box.y + 16;
    const maxW = box.width - 12, maxH = Math.max(10, top - bottom);
    const scale = Math.min(maxW / img.width, maxH / img.height, 1);
    const w = img.width * scale, h = img.height * scale;
    page.drawImage(img, { x: box.x + (box.width - w) / 2, y: bottom + (maxH - h) / 2, width: w, height: h });
    const line = pdfSafe(stampLine(s.signed_at));
    let size = 6.5;
    while (size > 4.5 && font.widthOfTextAtSize(line, size) > box.width - 8) size -= 0.25;
    page.drawText(line, { x: box.x + 4, y: box.y + 5, size, font, color: blue });
  }

  // 2. date après « Fait à …, le » (dernière signature) et paraphes en bas de chaque page du document signé
  const spot = input.boxes.find((b) => b.date)?.date;
  if (spot && pages[spot.page]) pages[spot.page].drawText(pdfSafe(parisDate(input.request.completed_at)), { x: spot.x, y: spot.y, size: spot.size, font: bold, color: blue });
  const initials = input.signers.map((s) => input.boxes[s.box]).filter((b): b is SignBox => !!b?.initials).sort((a, b) => a.party - b.party).map((b) => pdfSafe(b.initials!));
  if (initials.length) {
    const ital = await pdf.embedFont(lib.StandardFonts.HelveticaOblique ?? lib.StandardFonts.Helvetica);
    const txt = initials.join('    ');
    for (const p of pages) {
      const { width } = p.getSize();
      p.drawText(txt, { x: width - 56 - ital.widthOfTextAtSize(txt, 10), y: 42, size: 10, font: ital, color: blue });
    }
  }

  // 2. dossier de preuve
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const wrap = (text: string, f: typeof font, size: number, width: number): string[] => {
    const out: string[] = [];
    for (const para of pdfSafe(text).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const test = line ? `${line} ${word}` : word;
        if (f.widthOfTextAtSize(test, size) <= width) { line = test; continue; }
        if (line) out.push(line);
        let rest = word;
        while (f.widthOfTextAtSize(rest, size) > width) {
          let k = rest.length - 1;
          while (k > 1 && f.widthOfTextAtSize(rest.slice(0, k), size) > width) k--;
          out.push(rest.slice(0, k)); rest = rest.slice(k);
        }
        line = rest;
      }
      out.push(line);
    }
    return out;
  };
  const need = (h: number) => { if (y - h < M + 20) { page = pdf.addPage([W, H]); y = H - M; } };
  const para = (text: string, size = 8.5, f = font, color = ink, indent = 0) => {
    for (const l of wrap(text, f, size, W - 2 * M - indent)) { need(size + 3); page.drawText(l, { x: M + indent, y, size, font: f, color }); y -= size + 3; }
  };
  const heading = (text: string) => {
    need(36); y -= 8;
    page.drawText(pdfSafe(text), { x: M, y, size: 10.5, font: bold, color: ink });
    y -= 5; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rule }); y -= 12;
  };
  const kv = (rows: [string, string][]) => {
    const lw = 170;
    for (const [k, v] of rows) {
      const kl = wrap(k, font, 8, lw - 8), vl = wrap(v || '-', bold, 8.5, W - 2 * M - lw);
      const h = Math.max(kl.length, vl.length) * 11;
      need(h);
      kl.forEach((l, i) => page.drawText(l, { x: M, y: y - i * 11, size: 8, font, color: grey }));
      vl.forEach((l, i) => page.drawText(l, { x: M + lw, y: y - i * 11, size: 8.5, font: bold, color: ink }));
      y -= h + 2;
    }
  };

  const r = input.request;
  page.drawText(pdfSafe('Dossier de preuve de la signature électronique'), { x: M, y, size: 14, font: bold, color: ink });
  y -= 18;
  para('Signature électronique simple au sens du règlement (UE) n° 910/2014 (eIDAS) et des articles 1366 et 1367 du Code civil. Les dates et heures sont celles du serveur Immo-Zen (temps universel), affichées en heure de Paris.', 8, font, grey);
  heading('Document');
  kv([
    ['Document signé', r.title],
    [!r.kind || r.kind === 'bail' ? 'Bailleur' : 'Expéditeur', r.landlord_name],
    ['Identifiant de la procédure', r.id],
    ['Empreinte SHA-256 du document soumis à la signature', r.original_sha256],
    ['Procédure créée le', `${parisDateTime(r.created_at)} (${r.created_at})`],
    ['Dernière signature le', `${parisDateTime(r.completed_at)} (${r.completed_at})`],
  ]);
  heading('Signataires');
  for (const s of [...input.signers].sort((a, b) => a.signed_at.localeCompare(b.signed_at))) {
    need(80);
    para(`${s.role === 'bailleur' ? 'Bailleur' : s.role === 'locataire' ? 'Locataire' : 'Signataire'} : ${s.name}`, 9.5, bold);
    y -= 2;
    kv([
      ['Adresse e-mail', s.email],
      ['Identification', s.method === 'compte'
        ? `Connexion authentifiée au compte Immo-Zen ${s.role === 'bailleur' ? 'du bailleur' : 'du signataire'} ; signature enregistrée dans son compte`
        : `Lien personnel envoyé à ${s.email}, puis code à usage unique envoyé à la même adresse et saisi avant la signature`],
      ['Date et heure de signature', `${parisDateTime(s.signed_at)}, heure de Paris (${s.signed_at})`],
      ['Adresse IP', s.ip ?? 'non disponible'],
      ['Navigateur', s.user_agent ? s.user_agent.slice(0, 220) : 'non disponible'],
      ...(s.consent_text ? [['Consentement', s.consent_text] as [string, string]] : []),
    ]);
    y -= 4;
  }
  heading('Journal des événements');
  const cols = [M, M + 120, M + 330, M + 430];
  need(14);
  ['Date et heure (Paris)', 'Événement', 'Signataire', 'Adresse IP'].forEach((t, i) => page.drawText(pdfSafe(t), { x: cols[i]!, y, size: 7.5, font: bold, color: ink }));
  y -= 11;
  for (const e of [...input.events].sort((a, b) => a.at.localeCompare(b.at))) {
    const ev = wrap(EVENT_LABELS[e.event] ?? e.event, font, 7.5, 200);
    const who = wrap(e.signer ?? '-', font, 7.5, 95);
    const h = Math.max(ev.length, who.length) * 9.5;
    need(h + 2);
    page.drawText(pdfSafe(parisDateTime(e.at)), { x: cols[0]!, y, size: 7.5, font, color: ink });
    ev.forEach((l, i) => page.drawText(l, { x: cols[1]!, y: y - i * 9.5, size: 7.5, font, color: ink }));
    who.forEach((l, i) => page.drawText(l, { x: cols[2]!, y: y - i * 9.5, size: 7.5, font, color: ink }));
    page.drawText(pdfSafe(e.ip ?? '-'), { x: cols[3]!, y, size: 7.5, font, color: ink });
    y -= h + 2;
  }
  y -= 6;
  para('Vérification : l’empreinte SHA-256 du document final est conservée par Immo-Zen et communiquée aux signataires dans l’e-mail de fin de signature. Toute modification du fichier change cette empreinte.', 7.5, font, grey);

  pdf.setProducer('Immo-Zen - signature électronique');
  pdf.setModificationDate(new Date(r.completed_at));
  return pdf.save({ useObjectStreams: false });
}
