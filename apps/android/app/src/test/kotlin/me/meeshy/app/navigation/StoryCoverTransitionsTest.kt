package me.meeshy.app.navigation

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.app.navigation.graph.StoryRoutes
import org.junit.Test

/**
 * Le lecteur de stories se présente comme iOS (`.fullScreenCover`) : il MONTE du bas et redescend à la fermeture,
 * pendant que la liste reste peinte dessous. Avant, la route prenait le fondu par défaut du `NavHost` (700 ms) : la
 * liste et le lecteur se fondaient l'un dans l'autre, et on voyait le fond de l'app à travers pendant 0,7 s.
 */
class StoryCoverTransitionsTest {

    private val millis = StoryCoverTransitions.COVER_MILLIS

    @Test
    fun `le lecteur monte du bas sur toute la hauteur`() {
        assertThat(StoryCoverTransitions.enter(reduceMotion = false))
            .isEqualTo(slideInVertically(tween(millis)) { it })
    }

    @Test
    fun `le lecteur redescend sur toute la hauteur a la fermeture`() {
        assertThat(StoryCoverTransitions.popExit(reduceMotion = false))
            .isEqualTo(slideOutVertically(tween(millis)) { it })
    }

    @Test
    fun `la liste reste peinte et opaque sous le lecteur qui monte`() {
        assertThat(StoryCoverTransitions.underlayExit(reduceMotion = false))
            .isEqualTo(fadeOut(tween(millis), targetAlpha = 1f))
    }

    @Test
    fun `la liste est deja la quand le lecteur redescend`() {
        assertThat(StoryCoverTransitions.underlayPopEnter(reduceMotion = false)).isEqualTo(EnterTransition.None)
    }

    @Test
    fun `sous reduire les animations, ni montee ni descente, un fondu court`() {
        assertThat(StoryCoverTransitions.enter(reduceMotion = true)).isEqualTo(fadeIn(tween(150)))
        assertThat(StoryCoverTransitions.popExit(reduceMotion = true)).isEqualTo(fadeOut(tween(150)))
    }

    @Test
    fun `la montee est celle d'une presentation iOS, ni lente ni brusque`() {
        assertThat(millis).isIn(300..400)
    }

    @Test
    fun `seules les deux routes du lecteur montent du bas`() {
        assertThat(StoryCoverTransitions.isStoryCover(Routes.STORY_VIEWER)).isTrue()
        assertThat(StoryCoverTransitions.isStoryCover(StoryRoutes.STORY_POST)).isTrue()
        assertThat(StoryCoverTransitions.isStoryCover(Routes.STORY_COMPOSER_ROUTE)).isFalse()
        assertThat(StoryCoverTransitions.isStoryCover(Routes.REELS)).isFalse()
        assertThat(StoryCoverTransitions.isStoryCover(null)).isFalse()
    }

    @Test
    fun `les quatre transitions du NavHost consultent le lecteur de stories`() {
        val source = File("src/main/kotlin/me/meeshy/app/navigation/StackTransitions.kt").readText()
        listOf("enter(reduceMotion)", "underlayExit(reduceMotion)", "underlayPopEnter(reduceMotion)", "popExit(reduceMotion)")
            .forEach { assertThat(source).contains("StoryCoverTransitions.$it") }
    }
}
