package me.meeshy.ui.component.kit

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.LayoutDirection
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * K09 rendu : un seul élément d'accessibilité (nom, rôle d'indicateur, valeur dite), `label = null` le retire de l'arbre,
 * `valueText` prime, le décompte dit le temps qui reste dans la langue du lecteur ; sous « réduire les animations » l'arc
 * SAUTE à sa valeur ; en RTL l'anneau n'est pas reflété. Miroir de `MeeshyProgressRingTests` (iOS).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MeeshyProgressRingBehaviorTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun render(
        direction: LayoutDirection = LayoutDirection.Ltr,
        reduceMotion: Boolean = false,
        content: @Composable () -> Unit,
    ) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalLayoutDirection provides direction, LocalReduceMotion provides reduceMotion) {
                    Box(Modifier.background(MeeshyMediaChromeColors.MediaBackdrop)) { content() }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun shot(): Bitmap {
        val root = compose.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { root.draw(Canvas(bitmap)) }
        return bitmap
    }

    private fun stateDescription(expected: String) = SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, expected)

    private fun range(expected: ProgressBarRangeInfo) = SemanticsMatcher.expectValue(SemanticsProperties.ProgressBarRangeInfo, expected)

    @Test
    fun `l'anneau porte son nom, son role d'indicateur et le pourcentage dit`() {
        render { MeeshyProgressRing(progress = 0.62f, label = PUBLISH) }

        compose.onNodeWithContentDescription(PUBLISH)
            .assert(range(ProgressBarRangeInfo(current = 0.62f, range = 0f..1f)))
            .assert(stateDescription("62%"))
    }

    @Test
    fun `valueText prime sur le pourcentage`() {
        render { MeeshyProgressRing(progress = 0.62f, label = PUBLISH, valueText = READY) }

        compose.onNodeWithContentDescription(PUBLISH).assert(stateDescription(READY))
    }

    @Test
    fun `une progression absente est indeterminee et se dit en cours`() {
        render { MeeshyProgressRing(progress = null, label = PUBLISH) }

        compose.onNodeWithContentDescription(PUBLISH)
            .assert(range(ProgressBarRangeInfo.Indeterminate))
            .assert(stateDescription("In progress"))
    }

    @Test
    fun `sans nom l'anneau est decoratif et sort de l'arbre d'accessibilite`() {
        render { MeeshyProgressRing(progress = 0.4f, label = null) }

        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.StateDescription)).assertCountEquals(0)
    }

    @Test
    fun `le centre pose par l'hote est masque aux lecteurs d'ecran`() {
        render {
            MeeshyProgressRing(progress = 0.45f, label = PUBLISH, center = {
                Box(Modifier.background(MeeshyMediaChromeColors.OnMedia)) { Text(STOP) }
            })
        }

        compose.onAllNodesWithContentDescription(STOP).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Text, listOf(AnnotatedString(STOP)))).assertCountEquals(0)
        compose.onNodeWithContentDescription(PUBLISH).assert(stateDescription("45%"))
    }

    @Test
    @Config(qualifiers = "fr")
    fun `le decompte dit le temps qui reste dans la langue du lecteur`() {
        render {
            MeeshyProgressRing(
                countdown = MeeshyProgressRingCountdown.resolve(remainingSeconds = 25_500.0, totalSeconds = 28_800.0),
                label = SHARING,
            )
        }

        compose.onNodeWithContentDescription(SHARING).assert(stateDescription("reste 7 h 05"))
    }

    @Test
    fun `sous reduire les animations l'arc saute a sa valeur`() {
        assertThat(arcJumps(reduceMotion = true)).isTrue()
    }

    @Test
    fun `sans reduire les animations l'arc rejoint sa valeur en 200 ms`() {
        assertThat(arcJumps(reduceMotion = false)).isFalse()
    }

    /** L'image trois images après le changement de valeur est-elle déjà l'image finale ? */
    private fun arcJumps(reduceMotion: Boolean): Boolean {
        var progress by mutableFloatStateOf(0.1f)
        compose.mainClock.autoAdvance = false
        render(reduceMotion = reduceMotion) { MeeshyProgressRing(progress = progress, label = PUBLISH, showsPercent = false) }
        compose.mainClock.advanceTimeBy(FRAME_MILLIS * 4)

        progress = 0.9f
        Snapshot.sendApplyNotifications()
        compose.mainClock.advanceTimeBy(FRAME_MILLIS * 3)
        val early = shot()
        compose.mainClock.advanceTimeBy(SETTLE_MILLIS)
        val settled = shot()
        compose.mainClock.autoAdvance = true
        return early.sameAs(settled)
    }

    @Test
    fun `en RTL l'arc part de midi dans le sens horaire, sans reflet`() {
        var direction by mutableStateOf(LayoutDirection.Ltr)
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalLayoutDirection provides direction, LocalReduceMotion provides true) {
                    Box(Modifier.background(MeeshyMediaChromeColors.MediaBackdrop)) {
                        MeeshyProgressRing(progress = 0.25f, label = PUBLISH)
                    }
                }
            }
        }
        compose.waitForIdle()
        val ltr = shot()

        direction = LayoutDirection.Rtl
        compose.waitForIdle()
        val rtl = shot()

        assertThat(rtl.sameAs(ltr)).isTrue()
    }

    private companion object {
        const val PUBLISH = "Publication"
        const val READY = "Prêt"
        const val STOP = "Arrêt"
        const val SHARING = "Partage de position"
        const val FRAME_MILLIS = 16L
        const val SETTLE_MILLIS = 1_000L
    }
}
