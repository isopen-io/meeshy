// L'INDEX DU CADRE DES FILMS (#24022) : ce que `mesure.mjs --index` écrit dans `cadre.json` et que le témoin
// `apps/web/scripts/stickers-cadre.test.ts` relit. Sans navigateur : le témoin ne fait que comparer des empreintes.
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
/** Les dossiers des films animés, relatifs à la racine du dépôt : le catalogue, ses films sans donnée, Mee et Meo. */
export const FILM_ROOTS = ['apps/web/public/stickers/catalogue/films', 'apps/web/public/stickers/catalogue/films-instants', 'packages/MeeshySDK/Sources/MeeshyUI/Resources/MeeStickers'];
export const INDEX = join(REPO, 'tools/stickers-generateurs/cadre/cadre.json');
/** Un pixel de la toile de mesure (1/128, arrondi comme les boîtes) : un bord lissé qui touche le cadre n'en sort pas. */
export const TOLERANCE = 0.008;
export const filmDigest = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
/** Vrai quand la boîte que le film couvre sur toute son animation, en fraction de sa toile, en sort. */
export const outside = (box) => box !== null && (box[0] < -TOLERANCE || box[1] < -TOLERANCE || box[2] > 1 + TOLERANCE || box[3] > 1 + TOLERANCE);
const walk = (dir) => readdirSync(dir).sort().flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : path.endsWith('.lottie') ? [path] : []; });
/** Chaque film animé du dépôt, en chemin relatif à sa racine. */
export const repoFilms = () => FILM_ROOTS.flatMap((root) => walk(join(REPO, root)).map((file) => file.slice(REPO.length + 1)));
