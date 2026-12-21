package me.meeshy.app.navigation

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import me.meeshy.app.navigation.graph.StoryRoutes
import me.meeshy.ui.motion.meeshyReducedFadeIn
import me.meeshy.ui.motion.meeshyReducedFadeOut

/**
 * Le lecteur de stories se présente comme iOS (`.fullScreenCover`, `StoryViewerCoordinator`) : il MONTE du bas sur
 * toute la hauteur et redescend à la fermeture, pendant que la liste reste peinte et opaque dessous. Sans cela, la route
 * prenait le fondu par défaut du `NavHost` (700 ms), et liste et lecteur se fondaient l'un dans l'autre.
 * « Réduire les animations » ne garde que le fondu court.
 */
internal object StoryCoverTransitions {

    const val COVER_MILLIS: Int = 350

    /** Le lecteur part du bas de l'écran (décalage positif = sous l'écran), sur toute sa hauteur. */
    fun coverOffset(fullHeight: Int): Int = fullHeight

    fun isStoryCover(route: String?): Boolean = route == Routes.STORY_VIEWER || route == StoryRoutes.STORY_POST

    fun enter(reduceMotion: Boolean): EnterTransition =
        if (reduceMotion) meeshyReducedFadeIn() else slideInVertically(tween(COVER_MILLIS), ::coverOffset)

    fun popExit(reduceMotion: Boolean): ExitTransition =
        if (reduceMotion) meeshyReducedFadeOut() else slideOutVertically(tween(COVER_MILLIS), ::coverOffset)

    /** La liste sous le lecteur qui monte : tenue composée et opaque jusqu'à la fin de la montée. */
    fun underlayExit(reduceMotion: Boolean): ExitTransition =
        if (reduceMotion) meeshyReducedFadeOut() else fadeOut(tween(COVER_MILLIS), targetAlpha = 1f)

    /** La liste sous le lecteur qui redescend : déjà là, rien ne la fait apparaître. */
    fun underlayPopEnter(reduceMotion: Boolean): EnterTransition =
        if (reduceMotion) meeshyReducedFadeIn() else EnterTransition.None
}
