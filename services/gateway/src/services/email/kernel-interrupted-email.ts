/**
 * Le courriel « ouvertures interrompues » de My Kernel (#26124), à part des
 * courriels E1 à E5 : il ne parle jamais de code faux et n'offre aucun
 * effacement. Il ne nomme ni appareil ni lieu : une interruption se constate au
 * passage SUIVANT, dont l'appareil n'est pas forcément celui qui s'est tu.
 * Langues : fr et en, comme les autres courriels de My Kernel.
 */
export interface KernelInterruptedEmailData {
  readonly to: string;
  readonly name: string;
  readonly language?: string;
  readonly interruptions: number;
  /** Déjà formaté dans le fuseau de l'utilisateur. */
  readonly retryAt: string | null;
}

const COPY = {
  fr: {
    subject: 'Ouvertures interrompues de ton Kernel - Meeshy',
    title: 'Ouvertures interrompues',
    greeting: 'Bonjour',
    intro: (n: number) => `${n} ouvertures de ton Kernel ont été interrompues ces derniers jours. Elles ne rapprochent pas ton Kernel de l'effacement.`,
    pause: (until: string) => `Une nouvelle ouverture sera possible à partir du ${until}.`,
    advice: "Si ce n'est pas toi, quelqu'un utilise peut-être ton compte : ferme les autres sessions depuis les réglages de Meeshy, puis change ton mot de passe.",
  },
  en: {
    subject: 'Interrupted openings of your Kernel - Meeshy',
    title: 'Interrupted openings',
    greeting: 'Hello',
    intro: (n: number) => `${n} openings of your Kernel were interrupted in recent days. They do not bring your Kernel any closer to being erased.`,
    pause: (until: string) => `You can open it again from ${until}.`,
    advice: "If this wasn't you, someone may be using your account: close the other sessions from Meeshy's settings, then change your password.",
  },
} as const;

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function composeKernelInterruptedEmail(
  data: KernelInterruptedEmailData,
  shell: { styles: string; footerHtml: string; footerText: string }
): { subject: string; html: string; text: string } {
  const c = data.language === 'fr' ? COPY.fr : COPY.en;
  const paragraphs = [c.intro(data.interruptions), ...(data.retryAt ? [c.pause(data.retryAt)] : []), c.advice];
  const header = 'background:linear-gradient(135deg,#6366F1 0%,#4338CA 100%)';
  return {
    subject: c.subject,
    html: `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>${shell.styles}</style></head><body><div class="container"><div class="header" style="${header}"><h1>${c.title}</h1></div><div class="content"><p>${c.greeting} <strong>${escapeHtml(data.name)}</strong>,</p>${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}</div><div class="footer">${shell.footerHtml}</div></div></body></html>`,
    text: [`${c.greeting} ${data.name},`, ...paragraphs, shell.footerText].join('\n\n'),
  };
}
