package me.meeshy.sdk.model

/**
 * Nombre maximal de médias d'une publication — miroir de `MAX_POST_MEDIA`
 * (`packages/shared/types/attachment.ts`), que la passerelle applique déjà.
 * C'est la borne technique d'un message, plus un plafond de produit (#26893).
 */
public const val MAX_POST_MEDIA: Int = 199
