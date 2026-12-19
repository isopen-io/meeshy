package me.meeshy.app.feed

import me.meeshy.ui.component.chrome.CollapsibleHeaderMotion

/**
 * Le repli de l'en-tête « Meeshy Feed » (iOS `FeedView` + `CollapsibleHeader`), une projection pure de la géométrie
 * du défilement : la barre se replie à mesure que [progress] monte, et c'est tout ce que l'état porte. Le titre et
 * les actions Reels / Carte / Amis restent à l'écran pendant le mouvement ; la bande de stories compacte a sa
 * rangée sous la barre (#24573).
 */
internal data class FeedHeaderCollapseState(
    val progress: Float,
) {
    /** La barre a fini de se replier : le titre y reste, à sa taille repliée. */
    val isCollapsed: Boolean get() = progress >= COLLAPSED_AT

    companion object {
        const val COLLAPSED_AT: Float = 1f

        fun of(
            firstVisibleItemIndex: Int,
            firstVisibleItemScrollOffsetPx: Int,
            thresholdPx: Int,
        ): FeedHeaderCollapseState = FeedHeaderCollapseState(
            progress = CollapsibleHeaderMotion.collapseProgress(
                firstVisibleItemIndex = firstVisibleItemIndex,
                firstVisibleItemScrollOffsetPx = firstVisibleItemScrollOffsetPx,
                thresholdPx = thresholdPx,
            ),
        )
    }
}
