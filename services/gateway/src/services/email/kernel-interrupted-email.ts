/**
 * Le courriel « ouvertures interrompues » de My Kernel (#26124), à part des
 * courriels E1 à E5 : il ne parle jamais de code faux et n'offre aucun
 * effacement. Il ne nomme ni appareil ni lieu : une interruption se constate au
 * passage SUIVANT, dont l'appareil n'est pas forcément celui qui s'est tu.
 * Les textes, dans les sept langues, vivent dans `kernel-email-copy.ts`.
 */
import { KERNEL_INTERRUPTED_COPY, kernelEmailHtmlTag, kernelEmailLanguage } from './kernel-email-copy';

export interface KernelInterruptedEmailData {
  readonly to: string;
  readonly name: string;
  readonly language?: string;
  readonly interruptions: number;
  /** Déjà formaté dans le fuseau de l'utilisateur. */
  readonly retryAt: string | null;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function composeKernelInterruptedEmail(
  data: KernelInterruptedEmailData,
  shell: { styles: string; footerHtml: string; footerText: string }
): { subject: string; html: string; text: string } {
  const language = kernelEmailLanguage(data.language);
  const c = KERNEL_INTERRUPTED_COPY[language];
  const paragraphs = [c.intro(data.interruptions), ...(data.retryAt ? [c.pause(data.retryAt)] : []), c.advice];
  const header = 'background:linear-gradient(135deg,#6366F1 0%,#4338CA 100%)';
  return {
    subject: c.subject,
    html: `<!DOCTYPE html>${kernelEmailHtmlTag(language)}<head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>${shell.styles}</style></head><body><div class="container"><div class="header" style="${header}"><h1>${c.title}</h1></div><div class="content"><p>${c.greeting} <strong>${escapeHtml(data.name)}</strong>,</p>${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}</div><div class="footer">${shell.footerHtml}</div></div></body></html>`,
    text: [`${c.greeting} ${data.name},`, ...paragraphs, shell.footerText].join('\n\n'),
  };
}
