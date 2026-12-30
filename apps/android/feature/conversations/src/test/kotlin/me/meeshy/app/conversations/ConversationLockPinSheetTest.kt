package me.meeshy.app.conversations

import android.content.Context
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.lock.LockPinError
import me.meeshy.sdk.model.lock.LockPinMode
import me.meeshy.sdk.model.lock.LockPinState
import me.meeshy.ui.R as UiR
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

    private fun show(mode: LockPinMode, name: String, prompt: LockPinState = LockPinState(mode, "a")) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ConversationLockPinSheet(
                    prompt = prompt,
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
    fun `before the Kernel it names the chat whose code it asks`() {
        show(LockPinMode.MOVE_TO_KERNEL, name = "Famille")

        compose.onNodeWithText(context.getString(R.string.conversations_kernel_action)).assertExists()
        compose.onNodeWithText(context.getString(R.string.conversations_lock_subtitle_move_to_kernel, "Famille")).assertExists()
    }

    @Test
    fun `without a name it asks for the code and writes no sentence with a hole`() {
        show(LockPinMode.OPEN_CONVERSATION, name = "")

        compose.onNodeWithText(context.getString(R.string.conversations_lock_title_open)).assertExists()
        compose.onAllNodesWithText(context.getString(R.string.conversations_lock_subtitle_open, "")).assertCountEquals(0)
    }

    @Test
    fun `too many tries say how long to wait`() {
        val mode = LockPinMode.OPEN_CONVERSATION
        show(mode, name = "", LockPinState(mode, "a", retryInSeconds = 60))

        compose.onNodeWithText(context.getString(UiR.string.lock_pin_wait, "1 minute")).assertExists()
    }

    @Test
    fun `a code the vault refused to keep says so`() {
        val mode = LockPinMode.LOCK_CONVERSATION
        show(mode, name = "", LockPinState(mode, "a", step = 1, error = LockPinError.CODE_NOT_SAVED))

        compose.onNodeWithText(context.getString(UiR.string.protected_chats_code_not_saved)).assertExists()
    }

    @Test
    fun `a code another account still needs says why it stays`() {
        val mode = LockPinMode.UNLOCK_CONVERSATION
        show(mode, name = "", LockPinState(mode, "a", error = LockPinError.KEPT_BY_ANOTHER_ACCOUNT))

        compose.onNodeWithText(context.getString(UiR.string.lock_pin_kept_by_another_account)).assertExists()
    }

    @Test
    fun `a sentence that names nobody stays`() {
        show(LockPinMode.UNLOCK_ALL, name = "")

        compose.onNodeWithText(context.getString(R.string.conversations_lock_subtitle_unlock_all)).assertExists()
    }
}
