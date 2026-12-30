package me.meeshy.app.conversations

import android.content.Context
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.lock.LockPinMode
import me.meeshy.sdk.model.lock.LockPinState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La feuille de code ne nomme un chat que pour qui le lit déjà dans la liste, et n'écrit jamais une phrase sans son nom. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ConversationLockPinSheetTest {

    @get:Rule
    val compose = createComposeRule()

    private val context get() = ApplicationProvider.getApplicationContext<Context>()

    private fun show(mode: LockPinMode, name: String) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ConversationLockPinSheet(
                    prompt = LockPinState(mode, "a"),
                    conversationName = name,
                    onDigit = {},
                    onDelete = {},
                    onDismiss = {},
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `opened from the protected list it names the chat already read there`() {
        show(LockPinMode.OPEN_CONVERSATION, name = "Famille")

        compose.onNodeWithText(context.getString(R.string.conversations_lock_subtitle_open, "Famille")).assertExists()
    }

    @Test
    fun `without a name it asks for the code and writes no sentence with a hole`() {
        show(LockPinMode.OPEN_CONVERSATION, name = "")

        compose.onNodeWithText(context.getString(R.string.conversations_lock_title_open)).assertExists()
        compose.onAllNodesWithText(context.getString(R.string.conversations_lock_subtitle_open, "")).assertCountEquals(0)
    }

    @Test
    fun `a sentence that names nobody stays`() {
        show(LockPinMode.UNLOCK_ALL, name = "")

        compose.onNodeWithText(context.getString(R.string.conversations_lock_subtitle_unlock_all)).assertExists()
    }
}
