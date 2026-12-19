package me.meeshy.app.stories

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.semantics.SemanticsProperties
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.StoryComment
import me.meeshy.sdk.model.StoryCommentStatus
import me.meeshy.sdk.model.StoryCommentsState
import me.meeshy.sdk.model.StoryCommentsZone
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class StoryCommentsOverlayComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private fun comment(id: String, author: String = "Alice", authorId: String = "u-alice") = StoryComment(
        id = id, clientId = null, authorName = author, avatarUrl = null, content = "Bonjour $id", isTranslated = false,
        createdAt = null, status = StoryCommentStatus.Sent, authorId = authorId,
    )

    private val frame = StoryCommentsZone.Frame(bottomInset = 80f, maxHeight = 400f)

    private fun actions(replied: MutableList<String> = mutableListOf(), reacted: MutableList<Pair<String, String>> = mutableListOf()) = StoryCommentsOverlayActions(
        row = StoryCommentRowCallbacks(
            onReply = { replied += it.id },
            onReact = { id, emoji -> reacted += id to emoji },
            onToggleOriginal = {},
            onCommitEdit = { _, _ -> },
            onDelete = {},
            onRequestRemove = {},
            onRequestReport = {},
        ),
        onToggleThread = {},
        onLoadMoreReplies = {},
        onLoadMoreRoots = {},
    )

    private fun show(state: StoryCommentsUiState, expired: Boolean = false, actions: StoryCommentsOverlayActions = actions()) {
        compose.setContent {
            MeeshyTheme(darkTheme = true) {
                StoryCommentsOverlay(
                    state = state,
                    isStoryExpired = expired,
                    frame = frame,
                    targetCommentId = null,
                    targetParentCommentId = null,
                    actions = actions,
                    onListTop = {},
                )
            }
        }
    }

    @Test
    fun `an empty thread says there are no comments, in one line`() {
        show(StoryCommentsUiState())

        compose.onNodeWithText("No comments").assertIsDisplayed()
        compose.onAllNodesWithText("Be the first to comment!").assertCountEquals(0)
    }

    @Test
    fun `a failed first load on an empty cache says so instead of the empty state`() {
        show(StoryCommentsUiState(isOffline = true))

        compose.onNodeWithText("Couldn't load comments").assertIsDisplayed()
        compose.onNodeWithText("No comments").assertDoesNotExist()
    }

    @Test
    fun `the list shows each comment and its reply button`() {
        val replied = mutableListOf<String>()
        show(
            StoryCommentsUiState(comments = StoryCommentsState(roots = listOf(comment("a"), comment("b", "Bob", "u-bob")), hasLoaded = true), viewerId = "u-me"),
            actions = actions(replied),
        )

        compose.onNodeWithText("Bonjour a").assertIsDisplayed()
        compose.onNodeWithText("Bonjour b").assertIsDisplayed()
        compose.onNodeWithText("No comments").assertDoesNotExist()
    }

    @Test
    fun `reply hands the comment to the host`() {
        val replied = mutableListOf<String>()
        show(
            StoryCommentsUiState(comments = StoryCommentsState(roots = listOf(comment("a")), hasLoaded = true), viewerId = "u-me"),
            actions = actions(replied),
        )

        compose.onNodeWithContentDescription("Reply").performClick()

        assertThat(replied).containsExactly("a")
    }

    @Test
    fun `a comment offers four reactions drawn as glyphs, and a tap sends the emoji`() {
        val reacted = mutableListOf<Pair<String, String>>()
        show(
            StoryCommentsUiState(comments = StoryCommentsState(roots = listOf(comment("a")), hasLoaded = true), viewerId = "u-me"),
            actions = actions(reacted = reacted),
        )

        compose.onNodeWithContentDescription("\uD83D\uDC4D").performClick()
        compose.onNodeWithContentDescription("Like").performClick()

        assertThat(reacted).containsExactly("a" to "\uD83D\uDC4D", "a" to "❤️").inOrder()
        compose.onAllNodesWithText("\uD83D\uDC4D").assertCountEquals(0)
    }

    @Test
    fun `my reaction and the served counts come from the reaction summary`() {
        val mine = comment("a").copy(reactions = mapOf("❤️" to 2, "\uD83E\uDD23" to 5), myReactions = setOf("❤️"))
        show(StoryCommentsUiState(comments = StoryCommentsState(roots = listOf(mine), hasLoaded = true), viewerId = "u-me"))

        val heart = compose.onNodeWithContentDescription("Unlike").assertIsSelected().fetchSemanticsNode()
        val laugh = compose.onNodeWithContentDescription("\uD83E\uDD23").fetchSemanticsNode()
        assertThat(heart.config[SemanticsProperties.StateDescription]).isEqualTo("2")
        assertThat(laugh.config[SemanticsProperties.StateDescription]).isEqualTo("5")
    }

    @Test
    fun `an emoji-only comment grows like a message bubble`() {
        show(StoryCommentsUiState(comments = StoryCommentsState(roots = listOf(comment("a").copy(content = "🎉🎉")), hasLoaded = true)))

        compose.onNodeWithTag(StoryCommentEmojiTag, useUnmergedTree = true).assertIsDisplayed()
        compose.onAllNodesWithTag(StoryCommentTextTag, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun `a very long author name is cut on one line, inside the row`() {
        val long = comment("a", author = "Maximilien-Alexandre de la Tour d'Auvergne ".repeat(4)).copy(createdAt = "2026-12-19T10:00:00Z")
        val short = comment("b", author = "Bo", authorId = "u-bo").copy(createdAt = "2026-12-19T10:00:00Z")
        show(StoryCommentsUiState(comments = StoryCommentsState(roots = listOf(long, short), hasLoaded = true)))

        val names = compose.onAllNodesWithTag(StoryCommentAuthorTag, useUnmergedTree = true).fetchSemanticsNodes()
        assertThat(names).hasSize(2)
        assertThat(names[0].size.height).isEqualTo(names[1].size.height)
        val rootWidth = compose.onRoot().fetchSemanticsNode().size.width
        assertThat(names[0].boundsInRoot.right).isLessThan(rootWidth.toFloat())
    }
}
