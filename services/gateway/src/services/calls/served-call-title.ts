/**
 * Le titre de groupe que SERVENT la sonnerie par push et la sonnerie par
 * socket (#23843). Borné en points de code pour garder la charge APNs/FCM sous
 * 4 Ko sans jamais séparer une paire de substitution ; le même titre part sur
 * `call:initiated`, pour que les deux sonneries disent le même nom.
 */
const SERVED_CALL_TITLE_MAX_CODE_POINTS = 80;

export function servedCallTitle(title: string | null | undefined): string | null {
  const trimmed = title?.trim();
  if (!trimmed) return null;
  const codePoints = Array.from(trimmed);
  if (codePoints.length <= SERVED_CALL_TITLE_MAX_CODE_POINTS) return trimmed;
  return `${codePoints.slice(0, SERVED_CALL_TITLE_MAX_CODE_POINTS).join('')}…`;
}
