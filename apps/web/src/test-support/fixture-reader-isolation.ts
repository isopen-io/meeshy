/**
 * LE LECTEUR DE FIXTURE EST LE MÊME POUR TOUS LES TÉMOINS.
 *
 * `READER_LANGUAGES` (`lib/reader.ts`) se calcule UNE fois, à l'import, avec la langue du navigateur. Importé avant
 * happy-dom, il vaut `['fr']` ; importé en différé par un écran déjà monté (`navigator.language` = `en-US`), il vaut
 * `['fr', 'en']` pour tout le reste du processus : un texte anglais devient lisible, et « Voir en français » disparaît
 * des fichiers suivants. Mesuré le 2026-12-26 : `battery-panel.test.tsx` joué avant `content-translation.test.tsx`
 * y faisait douze rouges. Préchargé ici, avant tout DOM, il ne dépend plus de l'ordre des fichiers.
 */
import '@/lib/reader';
