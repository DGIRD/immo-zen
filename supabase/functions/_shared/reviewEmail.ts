/**
 * E-mail de demande d'avis (Trustpilot) envoyé aux utilisateurs, en version HTML.
 * Le message est le même pour tous et ne dépend pas de la satisfaction : Trustpilot interdit de trier les destinataires.
 * Module sans dépendance : testé sous Node, utilisé par la fonction « daily ».
 */

export interface ReviewData {
  /** Lien de désinscription du destinataire (obligatoire). */
  unsub: string;
}

const SITE = 'https://immo-zen.fr';
export const REVIEW_URL = 'https://fr.trustpilot.com/evaluate/immo-zen.fr';
const C = { sapin: '#1f4a45', ink: '#33413e', muted: '#61706c', lichen: '#e6f1ec', line: '#dde6e2', paper: '#edf2ef' };
const SERIF = "Georgia,'Times New Roman',serif";
const SANS = "'Segoe UI',Helvetica,Arial,sans-serif";

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML de la demande d'avis. */
export function renderReviewHtml(subject: string, data: ReviewData): string {
  if (!data || typeof data.unsub !== 'string' || !/^https:\/\/[^\s"<>]+$/.test(data.unsub)) throw new Error('Lien de désinscription manquant.');
  const text = `font-family:${SANS};font-size:17px;line-height:1.65;color:${C.ink};`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title>
<style>@media(max-width:480px){.px{padding-left:24px!important;padding-right:24px!important}.out{padding:0!important}.card{border-radius:0!important}.btn{display:block!important;padding-left:12px!important;padding-right:12px!important}}</style></head>
<body style="margin:0;padding:0;background:${C.paper};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.paper};">Deux minutes pour nous dire ce qui vous plaît et ce qui vous manque.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.paper}"><tr><td class="out" align="center" style="padding:32px 16px;">
<table role="presentation" class="card" width="600" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:600px;border-radius:16px;overflow:hidden;">
<tr><td align="center" bgcolor="${C.sapin}" style="padding:28px 24px 8px;"><a href="${SITE}" style="text-decoration:none;"><img src="${SITE}/img/email/avis-logo.png" width="200" height="48" alt="Immo-Zen" style="display:block;border:0;font-family:${SERIF};font-size:28px;font-weight:bold;color:#ffffff;"></a></td></tr>
<tr><td bgcolor="${C.sapin}"><img src="${SITE}/img/email/avis-illustration.png" width="600" alt="" style="display:block;width:100%;height:auto;border:0;"></td></tr>
<tr><td class="px" style="padding:40px 48px 0;"><h1 style="margin:0;font-family:${SERIF};font-size:30px;line-height:1.2;font-weight:bold;color:${C.sapin};">Que pensez-vous <span style="white-space:nowrap;">d’Immo-Zen&nbsp;?</span></h1></td></tr>
<tr><td class="px" style="padding:20px 48px 0;${text}">
<p style="margin:0 0 16px;">Bonjour,</p>
<p style="margin:0 0 16px;">Vous avez créé un compte sur Immo-Zen, et votre avis nous intéresse.</p>
<p style="margin:0;">Qu’il soit positif ou négatif, il nous aide à améliorer l’application et éclaire les autres propriétaires bailleurs.</p></td></tr>
<tr><td class="px" align="center" style="padding:32px 48px 0;"><a class="btn" href="${REVIEW_URL}" style="display:inline-block;background:${C.sapin};color:#ffffff;text-decoration:none;font-family:${SANS};font-size:18px;font-weight:600;line-height:1.3;padding:17px 36px;border-radius:10px;">Donner mon avis sur Trustpilot</a>
<p style="margin:12px 0 0;font-family:${SANS};font-size:14px;color:${C.muted};">Environ deux minutes</p></td></tr>
<tr><td class="px" style="padding:36px 48px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.lichen}" style="border-radius:12px;"><tr><td style="padding:22px 24px;font-family:${SANS};font-size:16px;line-height:1.6;color:${C.ink};"><strong style="display:block;font-family:${SERIF};font-size:19px;color:${C.sapin};margin-bottom:4px;">Un problème, une fonction qui manque&nbsp;?</strong>Répondez simplement à cet e-mail, nous vous lirons avec attention.</td></tr></table></td></tr>
<tr><td class="px" style="padding:32px 48px 40px;${text}">Merci pour votre confiance,<br><strong style="color:${C.sapin};">L’équipe Immo-Zen</strong></td></tr>
<tr><td class="px" align="center" style="padding:24px 48px 28px;border-top:1px solid ${C.line};font-family:${SANS};font-size:13px;line-height:1.7;color:${C.muted};">Vous recevez cet e-mail car vous avez un compte Immo-Zen.<br><a href="${esc(data.unsub)}" style="color:${C.sapin};">Ne plus recevoir ce type de message</a> · <a href="${SITE}" style="color:${C.sapin};">immo-zen.fr</a></td></tr>
</table></td></tr></table></body></html>`;
}
