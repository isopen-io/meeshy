package me.meeshy.ui.appearance

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.appearance.AvatarRingStroke
import me.meeshy.sdk.model.appearance.RingStrokeStyle
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private class Compositions {
    var unrelated = 0
    val rings = mutableListOf<AvatarRingDesign?>()
}

@Composable
private fun UnrelatedSurface(seen: Compositions) {
    seen.unrelated++
}

@Composable
private fun RingReader(item: ServedProfileDecorItem, seen: Compositions) {
    seen.rings += rememberAvatarRing(item)
}

/**
 * Le catalogue d'apparence arrive APRÈS la première image : son résolveur ne doit recomposer que les avatars qui le
 * lisent, jamais tout l'arbre posé sous lui (#22233, troisième image du démarrage à froid).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AvatarRingResolverRecompositionTest {

    @get:Rule
    val compose = createComposeRule()

    private val item = ServedProfileDecorItem(pack = "contours", item = "anneau")

    private val design = AvatarRingDesign(key = "anneau", stroke = AvatarRingStroke(style = RingStrokeStyle.values().first(), width = 0.04, colors = listOf("#FF0000")))

    private fun mount(seen: Compositions) {
        val resolver = mutableStateOf(AvatarRingResolver.Absent)
        compose.setContent {
            CompositionLocalProvider(LocalAvatarRingResolver provides resolver.value) {
                UnrelatedSurface(seen)
                RingReader(item, seen)
            }
        }
        compose.waitForIdle()
        compose.runOnIdle { resolver.value = AvatarRingResolver { design } }
        compose.waitForIdle()
    }

    @Test
    fun `l arrivee du catalogue ne recompose pas une surface qui ne lit pas le contour`() {
        val seen = Compositions()

        mount(seen)

        assertThat(seen.unrelated).isEqualTo(1)
    }

    @Test
    fun `l arrivee du catalogue repeint l avatar qui lit le contour`() {
        val seen = Compositions()

        mount(seen)

        assertThat(seen.rings).containsExactly(null, design).inOrder()
    }
}
