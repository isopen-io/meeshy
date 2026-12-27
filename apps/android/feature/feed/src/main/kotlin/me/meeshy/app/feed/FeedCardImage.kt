package me.meeshy.app.feed

import me.meeshy.sdk.model.ImageVariantPicker
import me.meeshy.sdk.model.MeeshyImageVariant

/**
 * L'adresse qu'une carte du fil charge pour une image (#26656) : la plus petite variante servie qui COUVRE la largeur de la
 * carte, sinon le fichier d'origine. UN seul site, que l'affichage et le préchargement partagent : deux élections
 * différentes tireraient deux fichiers pour la même image. Le plein écran, l'enregistrement et le Kernel gardent
 * l'adresse d'origine.
 */
internal object FeedCardImage {

    /** [cardWidthPx] nul ou négatif : largeur inconnue, l'original. Une source sans largeur connue ne se laisse pas étirer. */
    fun url(original: String, originalWidth: Int?, variants: List<MeeshyImageVariant>, cardWidthPx: Int): String = when {
        cardWidthPx <= 0 -> original
        originalWidth == null && variants.none { it.width >= cardWidthPx } -> original
        else -> ImageVariantPicker.bestImageUrl(variants, original, originalWidth, cardWidthPx)
    }
}

internal fun FeedMediaItem.cardUrl(cardWidthPx: Int): String = FeedCardImage.url(url, width, variants, cardWidthPx)

internal fun FeedPostImage.cardUrl(cardWidthPx: Int): String = FeedCardImage.url(url, width, variants, cardWidthPx)

internal fun ReelCover.Poster.cardUrl(cardWidthPx: Int): String = FeedCardImage.url(url, width, variants, cardWidthPx)
