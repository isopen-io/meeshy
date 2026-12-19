package me.meeshy.app.chat

import android.content.Context
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.test.core.app.ApplicationProvider
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.game.GroupChallengeOffer
import me.meeshy.sdk.model.game.GroupChallengeProgress
import me.meeshy.sdk.model.game.GroupChallengeWeek
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'avancée du défi retenu dans la fiche Conversation (#21212), iso d'iOS (#21193) : UNE phrase dit le groupe et ma
 * part, fini se dit relevé, et le signe des aïeux ne paraît qu'à qui a contribué. Les attendus se lisent dans le
 * catalogue de la langue courante : le témoin ne dépend pas de la langue du poste.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ConversationGroupChallengeProgressTest {

    @get:Rule
    val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val voice = GroupChallengeOffer("group-voice", partTarget = 3, commonTarget = 9)

    private fun show(progress: GroupChallengeProgress?) {
        val week = GroupChallengeWeek("2026-11-30", eligible = false, proposals = emptyList(), chosen = voice, progress = progress)
        compose.setContent {
            MeeshyTheme {
                ConversationGroupChallengeContent(
                    state = ConversationGroupChallengeState(asks = true, week = week),
                    accentColor = MeeshyPalette.Indigo500,
                    onChoose = {},
                )
            }
        }
    }

    @Test
    fun `le defi retenu dit en une phrase le groupe et ma part`() {
        show(GroupChallengeProgress(total = 4, mine = 2, commonTarget = 9, done = false, sign = false))

        compose.onNodeWithTag("conversation-group-challenge-progress", useUnmergedTree = true)
            .assertTextEquals(context.getString(R.string.group_challenge_progress, "4", "9", "2", "3"))
        compose.onNodeWithTag("conversation-group-challenge-done", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag("conversation-group-challenge-sign", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `fini, le defi se dit releve et le signe parait a qui a contribue`() {
        show(GroupChallengeProgress(total = 9, mine = 3, commonTarget = 9, done = true, sign = true))

        compose.onNodeWithTag("conversation-group-challenge-done", useUnmergedTree = true)
            .assertTextEquals(context.getString(R.string.group_challenge_done))
        compose.onNodeWithTag("conversation-group-challenge-sign", useUnmergedTree = true)
            .assertTextEquals(context.getString(R.string.group_challenge_sign))
    }

    @Test
    fun `fini sans part du lecteur, aucun signe`() {
        show(GroupChallengeProgress(total = 9, mine = 0, commonTarget = 9, done = true, sign = false))

        compose.onNodeWithTag("conversation-group-challenge-done", useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithTag("conversation-group-challenge-sign", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `sans avancee servie, ni phrase ni barre`() {
        show(null)

        compose.onNodeWithTag("conversation-group-challenge-chosen-group-voice").assertIsDisplayed()
        compose.onNodeWithTag("conversation-group-challenge-progress", useUnmergedTree = true).assertDoesNotExist()
    }
}
