import { parseAppearanceDesign, type AppearanceDesign } from '@meeshy/shared/types/appearance-design';
import type { CONVERSATION_DEFAULT_WALLPAPERS } from '@meeshy/shared/types/conversation-appearance';

/**
 * **LE FOND SIGNATURE D'UN TYPE, CHARGÉ SEUL** (#24363) — le fil n'a besoin que du
 * fond de son type : il charge ce seul fichier (3 à 8 Ko compressés), jamais le
 * catalogue entier, que seul le sélecteur ouvre. Un fichier par fond par défaut,
 * chacun son morceau de build ; la table est typée par
 * `CONVERSATION_DEFAULT_WALLPAPERS`, donc un fond par défaut ajouté sans son
 * chargeur ne compile pas. Une fois lu, il reste en mémoire (cinq au plus) : un
 * fil rouvert peint son fond dès la première image.
 */
type DefaultWallpaperKey = (typeof CONVERSATION_DEFAULT_WALLPAPERS)[keyof typeof CONVERSATION_DEFAULT_WALLPAPERS];

const LOADERS: Readonly<Record<DefaultWallpaperKey, () => Promise<{ readonly default: unknown }>>> = {
  'signature-prisme': () => import('@meeshy/shared/design/appearance/wallpapers/signature/signature-prisme.json'),
  'signature-bulles': () => import('@meeshy/shared/design/appearance/wallpapers/signature/signature-bulles.json'),
  'signature-constellation': () => import('@meeshy/shared/design/appearance/wallpapers/signature/signature-constellation.json'),
  'signature-routes': () => import('@meeshy/shared/design/appearance/wallpapers/signature/signature-routes.json'),
  'signature-diffusion': () => import('@meeshy/shared/design/appearance/wallpapers/signature/signature-diffusion.json'),
};

const isDefaultKey = (key: string): key is DefaultWallpaperKey => Object.prototype.hasOwnProperty.call(LOADERS, key);

const loaded = new Map<DefaultWallpaperKey, AppearanceDesign | undefined>();

export const cachedSignatureWallpaper = (key: string): AppearanceDesign | undefined => (isDefaultKey(key) ? loaded.get(key) : undefined);

/** Fail-closed : un fichier que le contrat refuse rend `undefined`, et le fil garde sa couche d'attente. */
export async function loadSignatureWallpaper(key: string): Promise<AppearanceDesign | undefined> {
  if (!isDefaultKey(key)) return undefined;
  if (loaded.has(key)) return loaded.get(key);
  const module = await LOADERS[key]();
  const design = parseAppearanceDesign(module.default, 'wallpaper') ?? undefined;
  loaded.set(key, design);
  return design;
}
