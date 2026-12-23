package me.meeshy.app.conversations

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.swipe.SwipeRowCoordinator
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConversationSwipeActionsTest {

    @get:Rule
    val compose = createComposeRule()

    private fun swipeFirstRowOpen() {
        compose.onAllNodesWithTag(ROW_TEST_TAG)[0].performTouchInput { openTowardsRight() }
        compose.waitForIdle()
    }

    @Test
    fun `swiping toward the reading start reveals pin alone, mute and lock living in the long press menu`() {
        compose.setContent { SwipeTestHost(rows = listOf(swipeTestConversation("a") to ConversationRowActions())) }

        swipeFirstRowOpen()

        compose.onNodeWithText("Pin").assertExists()
        compose.onAllNodesWithText("Mute").assertCountEquals(0)
        compose.onAllNodesWithText("Lock").assertCountEquals(0)
    }

    @Test
    fun `tapping a revealed action runs it and closes the panel`() {
        val pinned = mutableListOf<String>()
        val coordinator = SwipeRowCoordinator()
        compose.setContent {
            SwipeTestHost(
                rows = listOf(swipeTestConversation("a") to ConversationRowActions(onTogglePin = { pinned += "a" })),
                coordinator = coordinator,
            )
        }
        swipeFirstRowOpen()

        compose.onNodeWithText("Pin").performClick()
        compose.waitForIdle()

        assertThat(pinned).containsExactly("a")
        assertThat(coordinator.hasOpenRow).isFalse()
        compose.onAllNodesWithText("Pin").assertCountEquals(0)
    }

    @Test
    fun `opening a second row closes the first so a single panel is open`() {
        val coordinator = SwipeRowCoordinator()
        compose.setContent {
            SwipeTestHost(
                rows = listOf(
                    swipeTestConversation("a") to ConversationRowActions(),
                    swipeTestConversation("b") to ConversationRowActions(),
                ),
                coordinator = coordinator,
            )
        }
        swipeFirstRowOpen()
        compose.onAllNodesWithText("Pin").assertCountEquals(1)

        compose.onAllNodesWithTag(ROW_TEST_TAG)[1].performTouchInput { openTowardsRight() }
        compose.waitForIdle()

        compose.onAllNodesWithText("Pin").assertCountEquals(1)
        assertThat(coordinator.hasOpenRow).isTrue()
    }

    @Test
    fun `forcing the swipe to the left archives on release and closes the row`() {
        val ran = mutableListOf<String>()
        val coordinator = SwipeRowCoordinator()
        compose.setContent {
            SwipeTestHost(
                rows = listOf(
                    swipeTestConversation("a") to ConversationRowActions(
                        onTogglePin = { ran += "pin" },
                        onToggleArchive = { ran += "archive" },
                    ),
                ),
                coordinator = coordinator,
            )
        }

        compose.onAllNodesWithTag(ROW_TEST_TAG)[0].performTouchInput { swipeLeft() }
        compose.waitForIdle()

        assertThat(ran).containsExactly("archive")
        assertThat(coordinator.hasOpenRow).isFalse()
        compose.onAllNodesWithText("Archive").assertCountEquals(0)
    }

    @Test
    fun `forcing the swipe to the right pins on release`() {
        val ran = mutableListOf<String>()
        compose.setContent {
            SwipeTestHost(
                rows = listOf(swipeTestConversation("a") to ConversationRowActions(onTogglePin = { ran += "pin" })),
            )
        }

        compose.onAllNodesWithTag(ROW_TEST_TAG)[0].performTouchInput { swipeRight() }
        compose.waitForIdle()

        assertThat(ran).containsExactly("pin")
    }

    @Test
    fun `a short swipe opens the panel without running anything`() {
        val ran = mutableListOf<String>()
        compose.setContent {
            SwipeTestHost(
                rows = listOf(swipeTestConversation("a") to ConversationRowActions(onToggleArchive = { ran += "archive" })),
            )
        }

        compose.onAllNodesWithTag(ROW_TEST_TAG)[0].performTouchInput { openTowardsLeft() }
        compose.waitForIdle()

        assertThat(ran).isEmpty()
        compose.onNodeWithText("Archive").assertExists()
    }
}
