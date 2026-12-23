/**
 * **COMMENT UN AUTEUR SE NOMME SUR LA CARTE** (#25964) — LOI PURE à trois
 * miroirs, vecteurs `packages/shared/fixtures/imager/identity.vectors.json`.
 *
 * Un traitement par BLOC : celui du contenu cité, celui de la réponse. Sous un
 * masque (flou, barre, particules), le vrai nom ne quitte JAMAIS cette loi : le
 * peintre ne reçoit que le mot « Anonyme », le masque et sa largeur. Un nom
 * flouté se devine, un nom trop court ou trop long aussi ; ici il n'y a rien à
 * retrouver, pas même une longueur.
 */
export const CARD_IDENTITIES = ['name', 'handle', 'anonymous', 'blur', 'strike', 'particles', 'hidden'] as const;
export type CardIdentity = (typeof CARD_IDENTITIES)[number];
export type CardNameMask = 'blur' | 'strike' | 'particles';
export const DEFAULT_IDENTITY: CardIdentity = 'name';

export type CardPaintedName = { readonly text: string; readonly mask: CardNameMask | null };

const bare = (handle: string | null): string | null => {
  const trimmed = (handle ?? '').trim().replace(/^@+/, '');
  return trimmed === '' ? null : trimmed;
};

export const offeredIdentities = (handle: string | null): readonly CardIdentity[] => CARD_IDENTITIES.filter((identity) => identity !== 'handle' || bare(handle) !== null);

/** `null` : l'auteur n'est pas peint. */
export function paintedName(author: { readonly name: string; readonly handle: string | null }, identity: CardIdentity, anonymousLabel: string): CardPaintedName | null {
  switch (identity) {
    case 'hidden':
      return null;
    case 'name':
      return { text: author.name, mask: null };
    case 'handle': {
      const handle = bare(author.handle);
      return { text: handle === null ? author.name : `@${handle}`, mask: null };
    }
    case 'anonymous':
      return { text: anonymousLabel, mask: null };
    default:
      return { text: anonymousLabel, mask: identity };
  }
}

/** L'auteur se lit-il ? Sinon, ni avatar, ni pseudo, ni nom ailleurs sur la carte. */
export const revealsAuthor = (identity: CardIdentity): boolean => identity === 'name' || identity === 'handle';

/** Les réglages d'un format enregistré avant les traitements. */
export type LegacyNaming = { readonly showAuthors: boolean; readonly anonymized: boolean; readonly usePseudonyms: boolean };

export const identityOfLegacy = ({ showAuthors, anonymized, usePseudonyms }: LegacyNaming): CardIdentity =>
  !showAuthors ? 'hidden' : anonymized ? 'anonymous' : usePseudonyms ? 'handle' : 'name';

export type CardMaskParticle = { readonly x: number; readonly y: number; readonly radius: number; readonly alpha: number };

const MODULUS = 2_147_483_647;
const MULTIPLIER = 48_271;
const SEED = 7;

/** Les grains d'un nom en particules : les mêmes à chaque peinture, et sans rapport avec le nom. */
export function maskParticles(width: number, height: number): readonly CardMaskParticle[] {
  const count = Math.min(400, Math.max(24, Math.round((width * height) / 40)));
  let state = SEED;
  const next = () => {
    state = (state * MULTIPLIER) % MODULUS;
    return state / MODULUS;
  };
  return Array.from({ length: count }, () => ({ x: next() * width, y: next() * height, radius: (0.03 + 0.05 * next()) * height, alpha: 0.35 + 0.65 * next() }));
}
