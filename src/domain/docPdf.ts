/**
 * Rendu PDF d'un document structuré (contrat de bail, dossier de déclaration fiscale) avec pdf-lib.
 * Polices standard (encodage WinAnsi) : les caractères non représentables sont remplacés.
 */
import { pdfSafe } from '../../supabase/functions/_shared/receiptPdf.ts';
import type { Block } from './leaseContract.ts';
import type { SignBox } from '../../supabase/functions/_shared/esignPdf.ts';

/** Tableau : en-têtes, lignes, largeurs relatives et alignement par colonne ; `total` met la dernière ligne en gras. */
export interface TableBlock { t: 'table'; head: string[]; rows: string[][]; widths?: number[]; align?: ('l' | 'r')[]; total?: boolean; caption?: string }
export type PdfBlock = Block | TableBlock;
export interface PdfSection { title: string; blocks: PdfBlock[]; newPage?: boolean }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PdfLib = { PDFDocument: { create(): Promise<any> }; StandardFonts: { Helvetica: string; HelveticaBold: string; Courier?: string }; rgb(r: number, g: number, b: number): unknown; degrees?: (d: number) => unknown };

export interface PdfDoc {
  title: string; subtitle?: string; sections: PdfSection[]; footer?: string;
  /** Pages dessinées à la main après les sections (formulaires), numérotées avec le reste. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  extraPages?: (ctx: { pdf: any; lib: any; font: any; bold: any }) => Promise<void>;
  /** Mise en page aérée (actes : statuts) : texte plus grand, interlignes et marges plus larges, texte justifié. */
  airy?: boolean;
  /** Rempli pendant le rendu : position des cadres de signature (signature électronique). */
  signBoxes?: SignBox[];
  /** Signature électronique : chaque signataire paraphe chaque page (initiales apposées à la signature). */
  initials?: boolean;
}

const W = 595.28, H = 841.89;

/** Espace insécable provisoire : un nombre n'est jamais séparé de ses milliers ni de son unité en fin de ligne. */
const NB = '\u0001';
const glueNumbers = (s: string): string => s
  .replace(/(?<![\d.,])\d{1,3}(?: \d{3})+(?!\d)/g, (m) => m.replace(/ /g, NB))
  .replace(/(\d) (?=(?:euros?|€|%|ans|mois|parts?|m²)(?![\p{L}\d]))/gu, `$1${NB}`)
  .replace(/(n°) (?=\d)/g, `$1${NB}`);

/**
 * Paraphe d'une partie : initiales du prénom et du nom (« M. Jean MARTIN » → « J.M. ») ; pour une société, celles
 * de son représentant (« DG HOLDING, représentée par M. David GIRARDEAU, président » → « D.G. »).
 */
export function initialsOf(label: string): string {
  const rep = /représentée? par ([^,]+)/i.exec(label)?.[1] ?? label.split(',')[0]!;
  const words = rep.replace(/^(M\.|Mme|Mlle|Monsieur|Madame)\s+/i, '').split(/[\s-]+/).filter((w) => /^\p{L}/u.test(w));
  if (!words.length) return '';
  const first = words[0]!, last = words.length > 1 ? words[words.length - 1]! : '';
  return `${first[0]!.toUpperCase()}.${last ? `${last[0]!.toUpperCase()}.` : ''}`;
}

export async function buildDocPdf(lib: PdfLib, doc: PdfDoc): Promise<Uint8Array> {
  const A = !!doc.airy;
  const M = A ? 62 : 50;
  // corps du texte : taille, interligne, espace après un paragraphe
  const fs = A ? 10.5 : 9.5, lh = A ? 15.5 : 12.5, after = A ? 9 : 4;
  const pdf = await lib.PDFDocument.create();
  pdf.setTitle(pdfSafe(doc.title));
  pdf.setCreator('Immo-Zen');
  const font = await pdf.embedFont(lib.StandardFonts.Helvetica);
  const bold = await pdf.embedFont(lib.StandardFonts.HelveticaBold);
  const ink = lib.rgb(0.09, 0.2, 0.18), grey = lib.rgb(0.35, 0.38, 0.37), rule = lib.rgb(0.8, 0.85, 0.82);
  let page = pdf.addPage([W, H]);
  let y = H - M;
  let dateSpot: { page: number; x: number; y: number; size: number } | null = null;

  const wrap = (text: string, f: typeof font, size: number, width: number): string[] => {
    const out: string[] = [];
    for (const para of glueNumbers(pdfSafe(text)).split('\n')) {
      let line = '';
      // groupe trop long pour la colonne : on revient aux espaces ordinaires
      const words = para.split(/\s+/).filter(Boolean).flatMap((w) => {
        const plain = w.replaceAll(NB, ' ');
        return plain !== w && f.widthOfTextAtSize(plain, size) > width ? w.split(NB) : [plain];
      });
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (f.widthOfTextAtSize(test, size) <= width) { line = test; continue; }
        if (line) out.push(line);
        // mot plus long que la ligne : coupé
        let w = word;
        while (f.widthOfTextAtSize(w, size) > width) {
          let k = w.length - 1;
          while (k > 1 && f.widthOfTextAtSize(w.slice(0, k), size) > width) k--;
          out.push(w.slice(0, k)); w = w.slice(k);
        }
        line = w;
      }
      out.push(line);
    }
    return out;
  };
  const need = (h: number) => { if (y - h < M + 20) { page = pdf.addPage([W, H]); y = H - M; } };
  const text = (s: string, x: number, size: number, f = font, color = ink) => page.drawText(s, { x, y, size, font: f, color });

  // titre
  const ts = A ? 17 : 15;
  for (const l of wrap(doc.title, bold, ts, W - 2 * M)) { need(ts + 5); text(l, M, ts, bold); y -= ts + 4; }
  if (doc.subtitle) { y -= A ? 4 : 2; for (const l of wrap(doc.subtitle, font, A ? 9.5 : 8.5, W - 2 * M)) { need(13); text(l, M, A ? 9.5 : 8.5, font, grey); y -= A ? 13 : 11; } }
  y -= A ? 18 : 8;
  /** Ligne justifiée (sauf la dernière d'un paragraphe). */
  const justified = (l: string, x: number, width: number, last: boolean) => {
    const words = l.split(' ');
    if (!A || last || words.length < 2) { text(l, x, fs); return; }
    const gap = (width - words.reduce((a, w) => a + font.widthOfTextAtSize(w, fs), 0)) / (words.length - 1);
    if (gap > fs * 1.2) { text(l, x, fs); return; }
    let cx = x;
    for (const w of words) { text(w, cx, fs); cx += font.widthOfTextAtSize(w, fs) + gap; }
  };
  const paragraph = (t: string, x: number, width: number, bullet?: boolean) => {
    for (const para of t.split('\n')) {
      const lines = wrap(para, font, fs, width);
      lines.forEach((l, i) => { need(lh + 1); if (bullet && i === 0) text('-', x - 11, fs); justified(l, x, width, i === lines.length - 1); y -= lh; });
    }
  };

  /** Mentions imprimées sous une rangée de deux cadres de signature, et leur hauteur. */
  const signMentions = (b: Extract<PdfBlock, { t: 'sign' }>, i: number) => {
    const bw = (W - 2 * M - 20) / 2;
    const ment = b.parties.slice(i, i + 2).map((_, j) => (b.mentions?.[i + j] ? wrap(b.mentions[i + j]!, bold, 8.5, bw) : []));
    return { ment, extra: Math.max(0, ...ment.map((m) => m.length)) * 11 };
  };
  /** Hauteur du titre, du texte et de la première rangée de cadres d'une section de signature (0 si le texte est long). */
  const signHeight = (s: PdfSection): number => {
    let h = A ? 39 : 24;
    for (const b of s.blocks) {
      if (b.t === 'sign') { h += 90 + signMentions(b, 0).extra; return h < H / 2 ? h : 0; }
      if (b.t === 'signdate') h += lh + after;
      else if (b.t === 'p') h += wrap(b.text, font, fs, W - 2 * M).length * lh + after;
      else return 0;
    }
    return 0;
  };

  for (const s of doc.sections) {
    if (s.newPage && y < H - M - 1) { page = pdf.addPage([W, H]); y = H - M; }
    // « Fait à …, le » reste sur la même page que les premiers cadres de signature
    need(Math.max(A ? 60 : 40, signHeight(s)));
    y -= A ? 14 : 6;
    text(pdfSafe(s.title), M, A ? 12 : 11, bold);
    y -= A ? 7 : 5;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rule });
    y -= A ? 18 : 13;
    for (const b of s.blocks) {
      if (b.t === 'p') {
        paragraph(b.text, M, W - 2 * M);
        y -= after;
      } else if (b.t === 'signdate') {
        // « Fait à …, le » : la date de la dernière signature électronique s'inscrit à la suite
        const t = pdfSafe(b.text);
        need(lh * 2);
        text(t, M, fs);
        dateSpot = { page: pdf.getPageCount() - 1, x: M + font.widthOfTextAtSize(t, fs) + 4, y, size: fs };
        y -= lh + after;
      } else if (b.t === 'table') {
        const fs = 7.6, lh = 9.4, pad = 3;
        const total = W - 2 * M;
        const rel = b.widths ?? b.head.map((_, i) => (i === 0 ? 3 : 1.4));
        const sumRel = rel.reduce((a, x) => a + x, 0);
        const cw = rel.map((x) => (x / sumRel) * total);
        const align = b.align ?? b.head.map((_, i) => (i === 0 ? 'l' : 'r'));
        const xs = cw.map((_, i) => M + cw.slice(0, i).reduce((a, x) => a + x, 0));
        const cellLines = (row: string[], f: typeof font) => row.map((c, i) => wrap(c || '', f, fs, cw[i]! - 2 * pad));
        const drawRow = (row: string[], f: typeof font, color: unknown, shade: boolean) => {
          const lines = cellLines(row, f);
          const h = Math.max(1, ...lines.map((l) => l.length)) * lh + 2 * pad;
          need(h);
          if (shade) page.drawRectangle({ x: M, y: y - h, width: total, height: h, color: lib.rgb(0.93, 0.95, 0.94) });
          lines.forEach((ls, i) => ls.forEach((l, k) => {
            const w = f.widthOfTextAtSize(l, fs);
            const x = align[i] === 'r' ? xs[i]! + cw[i]! - pad - w : xs[i]! + pad;
            page.drawText(l, { x, y: y - pad - (k + 1) * lh + 2, size: fs, font: f, color });
          }));
          y -= h;
          page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: rule });
        };
        if (b.caption) { for (const l of wrap(b.caption, bold, 9, total)) { need(30); text(l, M, 9, bold); y -= 12; } y -= 2; }
        need(lh * 3);
        drawRow(b.head, bold, ink, true);
        b.rows.forEach((r, i) => {
          const f = b.total && i === b.rows.length - 1 ? bold : font;
          const h = Math.max(1, ...cellLines(r, f).map((l) => l.length)) * lh + 2 * pad;
          // saut de page : l'en-tête du tableau est répété
          if (y - h < M + 20) { page = pdf.addPage([W, H]); y = H - M; drawRow(b.head, bold, ink, true); }
          drawRow(r, f, ink, false);
        });
        y -= 16;
      } else if (b.t === 'list') {
        for (const it of b.items) { paragraph(it, M + 14, W - 2 * M - 14, true); if (A) y -= 4; }
        y -= after;
      } else if (b.t === 'kv') {
        const lw = 200;
        for (const [k, v] of b.rows) {
          const kl = wrap(k, font, fs - 0.5, lw - 8);
          const vl = wrap(v || '—', bold, fs, W - 2 * M - lw);
          const h = Math.max(kl.length, vl.length) * lh;
          need(h);
          const top = y;
          kl.forEach((l, i) => { y = top - i * lh; text(l, M, fs - 0.5, font, grey); });
          vl.forEach((l, i) => { y = top - i * lh; text(l, M + lw, fs, bold); });
          y = top - h - (A ? 5 : 2);
        }
        y -= after;
      } else {
        const bw = (W - 2 * M - 20) / 2;
        for (let i = 0; i < b.parties.length; i += 2) {
          // mention imprimée en gras sous le cadre (« Bon pour acceptation… »)
          const { ment, extra } = signMentions(b, i);
          need(90 + extra);
          for (const [j, who] of b.parties.slice(i, i + 2).entries()) {
            const x = M + j * (bw + 20);
            page.drawRectangle({ x, y: y - 80, width: bw, height: 80, borderColor: rule, borderWidth: 0.8 });
            doc.signBoxes?.push({ party: i + j, page: pdf.getPageCount() - 1, x, y: y - 80, width: bw, height: 80, label: who,
              ...(dateSpot ? { date: dateSpot } : {}), ...(doc.initials ? { initials: initialsOf(who) } : {}) });
            for (const [k, l] of wrap(who, font, 9, bw - 12).slice(0, 2).entries()) page.drawText(l, { x: x + 6, y: y - 13 - k * 11, size: 9, font, color: grey });
            ment[j]!.forEach((l, k) => page.drawText(l, { x, y: y - 92 - k * 11, size: 8.5, font: bold, color: ink }));
          }
          y -= 92 + extra + (extra ? 4 : 0);
        }
      }
    }
  }
  const body = pdf.getPageCount();
  if (doc.extraPages) await doc.extraPages({ pdf, lib, font, bold });
  const pages = pdf.getPages();
  pages.forEach((p: { drawText: (s: string, o: object) => void }, i: number) => {
    const label = `${doc.footer ? pdfSafe(doc.footer) + ' - ' : ''}Page ${i + 1} / ${pages.length}`;
    // pages de formulaires : numérotation dans la marge haute, le bas de page appartient à l'imprimé
    if (i >= body) p.drawText(label, { x: 24, y: H - 14, size: 6.5, font, color: grey });
    else p.drawText(label, { x: M, y: 28, size: 7.5, font, color: grey });
  });
  return pdf.save();
}
