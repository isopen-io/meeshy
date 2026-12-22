package me.meeshy.app.calls

import android.content.Context
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #24395 — la vignette réduite dit « Appel terminé · durée » quand l'autre raccroche, puis se résorbe (iOS #24389). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallVignetteFarewellTest {
    @get:Rule val rule = createComposeRule()

    private val config = CallConfig(peerId = "u1", peerName = "Alice", isVideo = false, isOutgoing = true)

    private fun text(id: Int): String = ApplicationProvider.getApplicationContext<Context>().getString(id)

    private fun ended(reason: CallEndReason, elapsed: Long) =
        CallPresenter.present(CallState.Ended(reason), config, CallMedia(), elapsedSeconds = elapsed)

    private fun spokenDuration(seconds: Long): String =
        CallSpokenDuration.spoken(ApplicationProvider.getApplicationContext<Context>().resources, seconds)

    @Test
    fun `l'autre raccroche, la vignette dit le motif et la duree, et ne rouvre plus l'appel`() {
        var opened = 0
        val frozen = ended(CallEndReason.Remote, elapsed = 88)
        rule.setContent {
            MeeshyTheme {
                CallVignette(
                    state = frozen,
                    onClick = { opened++ },
                    farewell = CallVignetteFarewell(CallEndReason.Remote, frozen.durationLabel, leaving = false),
                )
            }
        }
        // TalkBack entend la durée dite (« 1 minute 28 secondes »), jamais « 01:28 » lu comme une heure (iOS `spokenDuration`).
        val node = rule.onNodeWithContentDescription("${text(R.string.call_ended_remote)}, ${spokenDuration(88)}")
        node.performClick()
        assertThat(opened).isEqualTo(0)
        val live = node.fetchSemanticsNode().config.getOrNull(SemanticsProperties.LiveRegion)
        assertThat(live).isNotNull()
    }

    @Test
    fun `un appel jamais connecte ne dit pas de duree`() {
        val frozen = ended(CallEndReason.Missed, elapsed = 0)
        rule.setContent {
            MeeshyTheme {
                CallVignette(
                    state = frozen,
                    onClick = {},
                    farewell = CallVignetteFarewell(CallEndReason.Missed, frozen.durationLabel, leaving = false),
                )
            }
        }
        rule.onNodeWithContentDescription(text(R.string.call_ended_missed)).assertExists()
    }

    @Test
    fun `la vignette qui s'en va ne propose plus de changer de taille`() {
        val frozen = ended(CallEndReason.Remote, elapsed = 88)
        rule.setContent {
            MeeshyTheme {
                CallVignette(
                    state = frozen,
                    onClick = {},
                    sizeLabel = "Petite",
                    sizeActions = listOf(CustomAccessibilityAction("Agrandir") { true }),
                    farewell = CallVignetteFarewell(CallEndReason.Remote, frozen.durationLabel, leaving = false),
                )
            }
        }
        val config = rule.onNodeWithContentDescription("${text(R.string.call_ended_remote)}, ${spokenDuration(88)}")
            .fetchSemanticsNode().config
        assertThat(config.getOrNull(SemanticsActions.CustomActions)).isNull()
        assertThat(config.getOrNull(SemanticsProperties.StateDescription)).isNull()
    }
}
