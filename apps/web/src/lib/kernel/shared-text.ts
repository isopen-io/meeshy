const REFUSED = /[\p{Cc}\p{Cf}/\\:*?"<>|\s]+/gu;
const EDGES = /^[ .]+|[ .]+$/g;
const LONGEST = 48;

/** Le nom d'un texte ou d'un lien reçu d'une autre app, celui des apps (`KernelIncomingName.text`) : sa première ligne ; `null` : rien n'en reste. */
export function sharedTextName(text: string): string | null {
  const line = text.split(/\r?\n/).map((each) => each.trim()).find((each) => each !== '');
  if (line === undefined) return null;
  const name = line.replace(/^https?:\/\/(www\.)?/i, '').replace(REFUSED, ' ').replace(EDGES, '');
  const short = [...name].slice(0, LONGEST).join('').replace(EDGES, '');
  return short === '' ? null : `${short}.txt`;
}

/** Ce texte en document, que le Kernel range et ouvre. */
export const sharedTextFile = (text: string): File => new File([text], sharedTextName(text) ?? '', { type: 'text/plain' });
