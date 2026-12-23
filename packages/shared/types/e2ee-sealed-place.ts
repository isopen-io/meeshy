/**
 * LE LIEU FIXE CHIFFRÉ (#12526) : une position est un contenu au même titre
 * qu'un texte. En conversation `e2ee`, elle voyage DANS le contenu libsignal, sous
 * `location` ; la passerelle n'en voit rien et n'écrit pas `metadata.location`.
 *
 * Lecture TOLÉRANTE, comme le sticker : un lieu hors contrat tombe et le message
 * se lit par son `text` de repli, qui nomme le lieu et ses coordonnées. Copié
 * champ par champ : une clé étrangère (une URL, une fenêtre en direct) reste dehors.
 *
 * Miroir : `packages/MeeshySDK/Sources/MeeshyE2EE/E2EESealedPlace.swift`.
 * Vecteurs : `packages/shared/fixtures/e2ee-content/location.vectors.json`.
 */
import { z } from 'zod';

/** La borne des textes d'un lieu, celle de la passerelle pour un lieu en clair (unités UTF-16). */
export const E2EE_PLACE_TEXT_MAX_LENGTH = 200;

/** Une clé à `null` se lit absente (`decodeIfPresent`). */
const placeText = z
  .string()
  .max(E2EE_PLACE_TEXT_MAX_LENGTH)
  .nullish()
  .transform((value): string | undefined => value ?? undefined);

export const e2eeSealedPlaceSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  name: placeText,
  address: placeText,
  /** Catégorie du point d'intérêt, telle que la carte de l'émetteur la nomme. */
  category: placeText,
});

export type E2EESealedPlace = Readonly<z.output<typeof e2eeSealedPlaceSchema>>;

export type SealedPlaceFields = {
  /** Le lieu fixe, DANS le chiffré ; jamais à côté. */
  readonly location?: E2EESealedPlace;
};

export const sealedPlaceOf = (value: unknown): SealedPlaceFields => {
  const place = e2eeSealedPlaceSchema.safeParse(value);
  return place.success ? { location: place.data } : {};
};
