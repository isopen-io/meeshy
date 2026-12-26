/**
 * Les courriels de My Kernel (conception § 3.3, E1 à E5).
 *
 * - E1 `first-alert`   : 3e échec — heure, lieu (déduit de l'IP), appareil, IP ; pause d'1 h.
 * - E2/E3 `offer-destroy` : 5e, 7e, 8e échec — mêmes détails + « Tout supprimer maintenant ».
 * - E4 `final-warning` : avant-dernier échec — le prochain détruit le coffre.
 * - E5 `destroyed`     : le coffre vient d'être détruit.
 *
 * Le lien « Tout supprimer maintenant » mène à la page W1, qui exige d'être
 * connecté au compte et son mot de passe : le lien seul ne détruit rien.
 *
 * Composé hors d'`EmailService` (hors budget) : ce module rend le sujet, le
 * HTML et le texte ; le service fournit ses styles et son pied de page.
 * Les textes, dans les sept langues, vivent dans `kernel-email-copy.ts`.
 */
import { kernelEmailOffersDestroy, type KernelAlertEmail } from '@meeshy/shared/utils/kernel-attempt-policy';
import { KERNEL_ALERT_COPY, kernelEmailHtmlTag, kernelEmailLanguage } from './kernel-email-copy';

export interface KernelAlertEmailData {
  readonly to: string;
  readonly name: string;
  readonly language?: string;
  readonly kind: KernelAlertEmail;
  readonly consecutiveFailures: number;
  readonly destroyAt: number;
  /** Déjà formatés dans le fuseau de l'utilisateur. */
  readonly when: string;
  readonly lockedUntil: string | null;
  readonly location: string | null;
  readonly device: string | null;
  readonly ip: string | null;
  /** La position GPS, seulement avec le consentement du propriétaire (#22777). */
  readonly position?: string | null;
  readonly destroyUrl: string | null;
  /** L'effacement a été demandé par le propriétaire. */
  readonly byOwner?: boolean;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function composeKernelAlertEmail(
  data: KernelAlertEmailData,
  shell: { styles: string; footerHtml: string; footerText: string }
): { subject: string; html: string; text: string } {
  const language = kernelEmailLanguage(data.language);
  const c = KERNEL_ALERT_COPY[language];
  const kind = data.kind;
  const subject = c.subject[kind];
  const rows: Array<[string, string | null]> = [
    [c.rows.when, data.when],
    [c.rows.where, data.location],
    [c.rows.position, data.position ?? null],
    [c.rows.device, data.device],
    [c.rows.ip, data.ip],
  ];
  const detailsHtml = `<table style="width:100%;border-collapse:collapse;margin:16px 0">${rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td style="padding:6px 12px;color:#6b7280;white-space:nowrap;vertical-align:top">${escapeHtml(k)}</td><td style="padding:6px 12px;font-weight:600">${escapeHtml(v!)}</td></tr>`)
    .join('')}</table>`;
  const detailsText = rows.filter(([, v]) => v).map(([k, v]) => `${k} : ${v}`).join('\n');

  const paragraphs: string[] = [];
  if (kind === 'destroyed') {
    paragraphs.push(c.destroyedIntro(data.consecutiveFailures, data.byOwner ?? false), c.recreate);
  } else {
    paragraphs.push(c.intro(data.consecutiveFailures));
  }
  const after: string[] = [];
  if (kind !== 'destroyed' && data.lockedUntil) after.push(c.pause(data.lockedUntil));
  if (kind === 'final-warning') after.push(c.finalWarning);
  const offer = kernelEmailOffersDestroy(kind) && data.destroyUrl;
  if (offer) after.push(c.advice);

  const buttonHtml = offer
    ? `<p style="text-align:center;margin:24px 0"><a href="${escapeHtml(data.destroyUrl!)}" style="display:inline-block;padding:12px 24px;background:#dc2626;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">${escapeHtml(c.button)}</a></p><p style="font-size:13px;color:#6b7280">${escapeHtml(c.notYou)}</p>`
    : '';
  const headerBg = 'background:linear-gradient(135deg,#dc2626 0%,#b91c1c 100%)';
  const html = `<!DOCTYPE html>${kernelEmailHtmlTag(language)}<head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>${shell.styles}</style></head><body><div class="container"><div class="header" style="${headerBg}"><h1>${escapeHtml(c.title[kind])}</h1></div><div class="content"><p>${c.greeting} <strong>${escapeHtml(data.name)}</strong>,</p>${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}${kind === 'destroyed' && data.consecutiveFailures === 0 ? '' : detailsHtml}${after.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}${buttonHtml}</div><div class="footer">${shell.footerHtml}</div></div></body></html>`;
  const text = [
    `${c.greeting} ${data.name},`,
    ...paragraphs,
    kind === 'destroyed' && data.consecutiveFailures === 0 ? '' : detailsText,
    ...after,
    offer ? `${c.button} : ${data.destroyUrl}\n${c.notYou}` : '',
    shell.footerText,
  ].filter(Boolean).join('\n\n');
  return { subject, html, text };
}
