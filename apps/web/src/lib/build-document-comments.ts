/**
 * LE DOCUMENT NE TÉLÉCHARGE PAS SA DOCUMENTATION (#22544).
 *
 * Les commentaires d'`index.html` expliquent aux développeurs le viewport,
 * l'icône et les deux scripts d'amorçage. Vite les recopiait tels quels dans
 * `dist/index.html`, et chaque démarrage à froid les téléchargeait avant le
 * premier pixel : 1 063 octets gzip sur la première peinture, mesurés le
 * 2026-12-07. La source les garde ; le document construit ne les porte plus.
 *
 * Le texte d'un `<script>` ou d'un `<style>` n'est jamais touché : « <!-- » y
 * est du texte, et ses empreintes CSP doivent rester celles de la source.
 */
const SCRIPT_STYLE_OR_COMMENT =
  /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|^[ \t]*<!--[\s\S]*?-->[ \t]*(?:\r?\n|$)|<!--[\s\S]*?-->/gim;

export const withoutDocumentComments = (html: string): string =>
  html.replace(SCRIPT_STYLE_OR_COMMENT, (match: string, rawTextElement: string | undefined) => (rawTextElement ? match : ''));
