/**
 * Lecture d'un justificatif choisi ou photographié dans l'application :
 * - PDF avec texte : lu sur place (pdf.js), sans rien envoyer ;
 * - photo, ou PDF scanné dont le texte manque : lecture assistée par la fonction serveur « justificatif ».
 * Les photos sont réduites (2 000 px, JPEG) avant l'envoi et le rangement dans Documents.
 */
import { readPdfLines } from '../../domain/loanSchedule.ts';
import { emptyReceipt, mergeReceipt, parseReceiptText, receiptScore, RECEIPT_MAX_BYTES, type ReceiptData, type ReceiptMedia } from '../../../supabase/functions/_shared/receipt.ts';
import type { PlatformApi } from '../../data/platform.ts';
import { fileType } from './Documents.tsx';

export interface ReceiptReadResult {
  receipt: ReceiptData;
  /** Fichier à ranger dans Documents (photo réduite, ou fichier d'origine). */
  file: File;
  /** Comment les valeurs ont été trouvées. */
  how: 'texte' | 'assistee' | 'manuel';
  /** Raison pour laquelle la ligne reste à compléter à la main. */
  note?: string;
}

const MAX_SIDE = 2000;

/** Photo réduite en JPEG (côté le plus long : 2 000 px) ; null si le navigateur ne sait pas la lire (HEIC hors Safari…). */
export async function shrinkImage(file: File): Promise<File | null> {
  try {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('image illisible')); i.src = url; });
      const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      if (k === 1 && file.type === 'image/jpeg' && file.size <= RECEIPT_MAX_BYTES) return file;
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d');
      if (!g) return null;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
      if (!blob) return null;
      return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
    } finally { URL.revokeObjectURL(url); }
  } catch { return null; }
}

export async function base64(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Texte d'un PDF (lignes reconstituées), vide s'il n'en contient pas (scan). */
async function pdfText(file: File): Promise<string> {
  try {
    const lines = await readPdfLines(await file.arrayBuffer());
    return lines.map((l) => l.map((t) => t.text).join(' ')).join('\n');
  } catch { return ''; }
}

/**
 * Lit un justificatif. `assisted` absent (mode démonstration) : seuls les PDF avec texte sont lus.
 * Ne lève pas d'erreur : une lecture impossible donne une ligne à compléter, avec la raison.
 */
export async function readReceiptFile(file: File, assisted: PlatformApi['readReceipt'] | null): Promise<ReceiptReadResult> {
  const type = fileType(file);
  if (type === 'application/pdf') {
    const text = await pdfText(file);
    const local = text.trim().length > 30 ? parseReceiptText(text) : emptyReceipt();
    // montant et date trouvés dans le texte : pas besoin de lecture assistée
    if (local.amount !== null && local.date && receiptScore(local) >= 5) return { receipt: local, file, how: 'texte' };
    if (!assisted) return { receipt: local, file, how: receiptScore(local) ? 'texte' : 'manuel', note: 'PDF sans texte lisible : complétez la ligne.' };
    if (file.size > RECEIPT_MAX_BYTES) return { receipt: local, file, how: receiptScore(local) ? 'texte' : 'manuel', note: 'PDF trop lourd pour la lecture automatique (4 Mo au plus).' };
    try {
      const r = await assisted({ data: await base64(file), media_type: 'application/pdf' });
      return { receipt: mergeReceipt(r, local), file, how: 'assistee' };
    } catch (e) {
      return { receipt: local, file, how: receiptScore(local) ? 'texte' : 'manuel', note: e instanceof Error ? e.message : String(e) };
    }
  }
  if (type?.startsWith('image/')) {
    const small = await shrinkImage(file);
    if (!small) return { receipt: emptyReceipt(), file, how: 'manuel', note: 'Format de photo non lu par ce navigateur (HEIC ?) : complétez la ligne, ou reprenez la photo en JPEG.' };
    if (!assisted) return { receipt: emptyReceipt(), file: small, how: 'manuel', note: 'Lecture automatique des photos indisponible : complétez la ligne.' };
    try {
      const r = await assisted({ data: await base64(small), media_type: (small.type || 'image/jpeg') as ReceiptMedia });
      return { receipt: r, file: small, how: 'assistee' };
    } catch (e) {
      return { receipt: emptyReceipt(), file: small, how: 'manuel', note: e instanceof Error ? e.message : String(e) };
    }
  }
  return { receipt: emptyReceipt(), file, how: 'manuel', note: 'Type de fichier non lu automatiquement : complétez la ligne.' };
}
