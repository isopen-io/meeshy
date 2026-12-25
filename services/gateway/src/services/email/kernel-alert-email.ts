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
 * Langues : fr et en ; les autres retombent sur l'anglais (dette notée dans l'issue).
 */
import { kernelEmailOffersDestroy, type KernelAlertEmail } from '@meeshy/shared/utils/kernel-attempt-policy';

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

type Copy = {
  subject: Record<KernelAlertEmail, string>;
  title: Record<KernelAlertEmail, string>;
  greeting: string;
  intro: (n: number) => string;
  destroyedIntro: (n: number, byOwner: boolean) => string;
  pause: (until: string) => string;
  finalWarning: string;
  advice: string;
  button: string;
  notYou: string;
  rows: { when: string; where: string; position: string; device: string; ip: string };
  recreate: string;
};

const COPY: Record<'fr' | 'en', Copy> = {
  fr: {
    subject: {
      'first-alert': 'Essais ratés pour ouvrir ton Kernel - Meeshy',
      'offer-destroy': 'Ton Kernel est visé : tu peux tout supprimer - Meeshy',
      'final-warning': 'Dernier avertissement : ton Kernel sera détruit au prochain échec - Meeshy',
      destroyed: 'Ton Kernel a été détruit - Meeshy',
    },
    title: {
      'first-alert': 'Essais ratés sur ton Kernel',
      'offer-destroy': 'Ton Kernel est visé',
      'final-warning': 'Dernier avertissement',
      destroyed: 'Ton Kernel a été détruit',
    },
    greeting: 'Bonjour',
    intro: (n) => `${n} essais ratés de suite pour ouvrir ton Kernel. Voici l'appareil qui a essayé :`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `Ton Kernel a été détruit après ${n} échecs consécutifs. Son contenu est effacé et ne peut pas être récupéré.`
      : `Ton Kernel a été détruit${byOwner ? ' à ta demande' : ''}. Son contenu est effacé et ne peut pas être récupéré.`,
    pause: (until) => `Par sécurité, aucun nouvel essai n'est possible avant le ${until}.`,
    finalWarning: 'Le prochain échec détruira définitivement ton Kernel et tout son contenu.',
    advice: "Si ce n'était pas toi, quelqu'un connaît peut-être ton téléphone ou ton compte. Nous te conseillons de tout supprimer maintenant, puis de changer le mot de passe de ton compte.",
    button: 'Tout supprimer maintenant',
    notYou: "Le lien te demandera de te connecter et de saisir le mot de passe de ton compte : à lui seul, il ne supprime rien.",
    rows: { when: 'Heure', where: 'Lieu (approximatif)', position: "Position déclarée par l'appareil (non vérifiée)", device: 'Appareil', ip: 'Adresse IP' },
    recreate: "Tu peux recréer un Kernel vide depuis l'application.",
  },
  en: {
    subject: {
      'first-alert': 'Failed attempts to open your Kernel - Meeshy',
      'offer-destroy': 'Your Kernel is being targeted: you can erase everything - Meeshy',
      'final-warning': 'Final warning: your Kernel will be destroyed on the next failure - Meeshy',
      destroyed: 'Your Kernel has been destroyed - Meeshy',
    },
    title: {
      'first-alert': 'Failed attempts on your Kernel',
      'offer-destroy': 'Your Kernel is being targeted',
      'final-warning': 'Final warning',
      destroyed: 'Your Kernel has been destroyed',
    },
    greeting: 'Hello',
    intro: (n) => `${n} failed attempts in a row to open your Kernel. This is the device that tried:`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `Your Kernel was destroyed after ${n} consecutive failures. Its content is erased and cannot be recovered.`
      : `Your Kernel was destroyed${byOwner ? ' at your request' : ''}. Its content is erased and cannot be recovered.`,
    pause: (until) => `For your safety, no new attempt is possible before ${until}.`,
    finalWarning: 'The next failure will permanently destroy your Kernel and everything in it.',
    advice: "If this wasn't you, someone may have access to your phone or account. We recommend erasing everything now, then changing your account password.",
    button: 'Erase everything now',
    notYou: 'The link will ask you to sign in and enter your account password: on its own, it erases nothing.',
    rows: { when: 'Time', where: 'Location (approximate)', position: 'Position reported by the device (unverified)', device: 'Device', ip: 'IP address' },
    recreate: 'You can create a new empty Kernel from the app.',
  },
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function composeKernelAlertEmail(
  data: KernelAlertEmailData,
  shell: { styles: string; footerHtml: string; footerText: string }
): { subject: string; html: string; text: string } {
  const c = data.language === 'fr' ? COPY.fr : COPY.en;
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
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>${shell.styles}</style></head><body><div class="container"><div class="header" style="${headerBg}"><h1>${escapeHtml(c.title[kind])}</h1></div><div class="content"><p>${c.greeting} <strong>${escapeHtml(data.name)}</strong>,</p>${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}${kind === 'destroyed' && data.consecutiveFailures === 0 ? '' : detailsHtml}${after.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}${buttonHtml}</div><div class="footer">${shell.footerHtml}</div></div></body></html>`;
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
