package me.meeshy.app.reels

import me.meeshy.sdk.model.ReelPosterPhase

/**
 * Le fond TOUJOURS monté sous le poster et la vidéo d'un réel (iOS `ReelImageBackdrop`) : il ne s'efface pas
 * à la première image, si bien qu'une vidéo paysage tenue en entier a des marges d'image, jamais des bandes noires.
 */
internal sealed interface ReelVideoBackdrop {
    /** Le ThumbHash étiré : décodé sur place, sans réseau ni flou par image (iOS #7009). */
    data class ThumbHash(val hash: String) : ReelVideoBackdrop

    /** Repli sans ThumbHash : le poster lui-même, flouté. */
    data class BlurredPoster(val url: String) : ReelVideoBackdrop

    data object None : ReelVideoBackdrop
}

internal val ReelPresentation.videoBackdrop: ReelVideoBackdrop
    get() = posterThumbHash?.let { ReelVideoBackdrop.ThumbHash(it) }
        ?: posterUrl?.let { ReelVideoBackdrop.BlurredPoster(it) }
        ?: ReelVideoBackdrop.None

/**
 * Ce que la page vidéo couvre en attendant son image. Le lecteur libéré (arrière-plan, page sortie de la
 * fenêtre) rend le poster : la page ne retombe jamais sur le noir de sa surface vide.
 */
internal data class ReelVideoCover(
    val posterLoaded: Boolean = false,
    val firstFrameShown: Boolean = false,
) {
    fun onPosterLoaded(): ReelVideoCover = copy(posterLoaded = true)

    fun onFirstFrame(): ReelVideoCover = copy(firstFrameShown = true)

    fun onPlayerReleased(): ReelVideoCover = copy(firstFrameShown = false)

    fun phase(hasPoster: Boolean): ReelPosterPhase =
        ReelPosterPhase.of(hasPoster = hasPoster, posterLoaded = posterLoaded, firstFrameShown = firstFrameShown)

    /** Le shimmer n'existe que faute de mieux : un ThumbHash couvre déjà la page dès la première image composée. */
    fun showsShimmer(hasPoster: Boolean, hasThumbHash: Boolean): Boolean =
        !hasThumbHash && phase(hasPoster) == ReelPosterPhase.SHIMMER
}
