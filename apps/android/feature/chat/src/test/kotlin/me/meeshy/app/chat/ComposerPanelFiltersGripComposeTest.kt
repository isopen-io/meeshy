package me.meeshy.app.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.feature.chat.R
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Les filtres à la place du titre (#26178) : toute la zone se tire, un toucher choisit, un glissement ne choisit rien. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp")
class ComposerPanelFiltersGripComposeTest {

    @get:Rule val compose = createComposeRule()

    private val picked = mutableListOf<String>()

    private fun show(filters: List<String>) {
        val size = ComposerPanelSizeState()
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                    ComposerPanelStack(size = size, resting = 324.dp, offersWhole = true, panel = {
                        ComposerPanelHandle(size, "Galerie", onClose = {}, modifier = Modifier.testTag("zone"), filters = {
                            MeeshyChipRow(
                                chips = filters.map { MeeshyChip(id = it, title = it) },
                                selection = setOf(filters.first()),
                                label = "Filtres",
                                onChange = { _, tapped -> picked += tapped },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        })
                    }) { Box(Modifier.fillMaxWidth().height(60.dp)) }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun handleTop(): Float {
        val label = RuntimeEnvironment.getApplication().getString(R.string.composer_panel_handle_label)
        return compose.onNodeWithContentDescription(label).getUnclippedBoundsInRoot().top.value
    }

    private fun chip(name: String) = compose.onNodeWithContentDescription(name)

    /** Ce dont le panneau est monté quand le doigt, posé en [from], monte de 100 dp. */
    private fun SemanticsNodeInteraction.pullUp(from: TouchInjectionScope.() -> Offset = { center }): Float {
        val start = handleTop()
        performTouchInput {
            down(from())
            repeat(10) { moveBy(Offset(0f, -10.dp.toPx()), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()
        return start - handleTop()
    }

    @Test
    fun `tirer la feuille en partant d'un filtre la monte sans choisir de filtre`() {
        show(listOf("Photos", "Collections"))

        assertThat(chip("Collections").pullUp()).isGreaterThan(70f)
        assertThat(picked).isEmpty()
    }

    @Test
    fun `un toucher simple choisit le filtre et ne bouge pas la feuille`() {
        show(listOf("Photos", "Collections"))
        val start = handleTop()

        chip("Collections").performClick()
        compose.waitForIdle()

        assertThat(picked).containsExactly("Collections")
        assertThat(handleTop()).isWithin(0.5f).of(start)
    }

    @Test
    fun `les vides de la zone du titre tirent la feuille, d'un bord à l'autre et à hauteur des filtres`() {
        show(listOf("Photos", "Collections"))
        val zone = compose.onNodeWithTag("zone")
        listOf<TouchInjectionScope.() -> Offset>(
            { Offset(2f, 2f) },
            { Offset(right - 2f, 2f) },
            { Offset(right - 2f, bottom - 2f) },
        ).forEachIndexed { index, from ->
            assertWithMessage("point $index").that(zone.pullUp(from)).isGreaterThan(70f)
            zone.performTouchInput {
                down(center)
                repeat(12) { moveBy(Offset(0f, 10.dp.toPx()), delayMillis = 16) }
                up()
            }
            compose.waitForIdle()
        }
        assertThat(picked).isEmpty()
    }

    @Test
    fun `les filtres défilent encore de côté, sans bouger la feuille`() {
        show(List(12) { "Filtre $it" })
        val start = handleTop()
        val before = chip("Filtre 2").getUnclippedBoundsInRoot().left.value

        chip("Filtre 2").performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(-10.dp.toPx(), 0f), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()

        assertThat(chip("Filtre 2").getUnclippedBoundsInRoot().left.value).isLessThan(before - 50f)
        assertThat(handleTop()).isWithin(0.5f).of(start)
        assertThat(picked).isEmpty()
    }
}
