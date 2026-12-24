package me.meeshy.ui.component

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.socket.ConversationPeekReporting
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.avatar.AvatarPeekBadge
import me.meeshy.ui.component.avatar.AvatarPeekBadgeTestTag
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** 👀 sur l'avatar d'une conversation (#26259) : tant que quelqu'un l'épie, jamais au-delà, jamais fabriqué. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ConversationPeekSurfacesTest {

    @get:Rule
    val compose = createComposeRule()

    private val peekers = MutableStateFlow(ConversationPeekers())

    private fun peek(vararg users: String, conversation: String = "c1") {
        peekers.value = ConversationPeekers(if (users.isEmpty()) emptyMap() else mapOf(conversation to users.toSet()))
        compose.waitForIdle()
    }

    private fun showAvatar(reduceMotion: Boolean = false, direction: LayoutDirection = LayoutDirection.Ltr) {
        compose.setContent {
            CompositionLocalProvider(
                LocalConversationPeekers provides peekers,
                LocalReduceMotion provides reduceMotion,
                LocalLayoutDirection provides direction,
            ) {
                MeeshyTheme {
                    val users = rememberConversationPeekers("c1")
                    val spoken = conversationPeekSpoken(users) { id -> "Alice".takeIf { id == "u1" } }
                    MeeshyAvatar(
                        name = "Équipe",
                        size = 48.dp,
                        badges = { AvatarPeekBadge(users.isNotEmpty(), spoken) },
                    )
                }
            }
        }
    }

    private fun badges() = compose.onAllNodesWithTag(AvatarPeekBadgeTestTag, useUnmergedTree = true)

    @Test
    fun `le regard parait tant qu'un membre epie et part avec le dernier`() {
        showAvatar()
        badges().assertCountEquals(0)
        peek("u1", "u2")
        badges().assertCountEquals(1)
        peek("u2")
        badges().assertCountEquals(1)
        peek()
        badges().assertCountEquals(0)
        peek("u1")
        badges().assertCountEquals(1)
    }

    @Test
    fun `sous animations reduites il parait et part aussi`() {
        showAvatar(reduceMotion = true)
        peek("u1")
        badges().assertCountEquals(1)
        peek()
        badges().assertCountEquals(0)
    }

    @Test
    fun `une autre conversation epiee ne montre rien ici`() {
        showAvatar()
        peek("u1", conversation = "c2")
        badges().assertCountEquals(0)
    }

    @Test
    fun `TalkBack dit qui, ou combien`() {
        showAvatar()
        peek("u1")
        compose.onNodeWithTag(AvatarPeekBadgeTestTag, useUnmergedTree = true)
            .assertContentDescriptionEquals("Alice is peeking at the conversation")
        peek("u9")
        compose.onNodeWithTag(AvatarPeekBadgeTestTag, useUnmergedTree = true)
            .assertContentDescriptionEquals("1 person is peeking at the conversation")
        peek("u1", "u2", "u3")
        compose.onNodeWithTag(AvatarPeekBadgeTestTag, useUnmergedTree = true)
            .assertContentDescriptionEquals("3 people are peeking at the conversation")
    }

    private fun badgeAgainstFace(direction: LayoutDirection): Pair<Float, Float> {
        showAvatar(direction = direction)
        peek("u1")
        val face = compose.onNodeWithContentDescription("Équipe", useUnmergedTree = true).getUnclippedBoundsInRoot()
        val badge = compose.onNodeWithTag(AvatarPeekBadgeTestTag, useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertThat((badge.top + badge.bottom).value).isLessThan((face.top + face.bottom).value)
        return (badge.left + badge.right).value to (face.left + face.right).value
    }

    @Test
    fun `il se pose en haut a droite`() {
        val (badge, face) = badgeAgainstFace(LayoutDirection.Ltr)
        assertThat(badge).isGreaterThan(face)
    }

    @Test
    fun `en ecriture de droite a gauche il se pose en haut a gauche`() {
        val (badge, face) = badgeAgainstFace(LayoutDirection.Rtl)
        assertThat(badge).isLessThan(face)
    }

    @Test
    fun `un apercu monte dit qu'il epie, demonte qu'il n'epie plus`() {
        val said = mutableListOf<String>()
        val reporting = object : ConversationPeekReporting {
            override fun previewShown(conversationId: String) { said += "shown $conversationId" }
            override fun previewHidden(conversationId: String) { said += "hidden $conversationId" }
        }
        var open by mutableStateOf(true)
        compose.setContent {
            CompositionLocalProvider(LocalConversationPeekReporting provides reporting) {
                if (open) ReportsConversationPeeking("c1")
            }
        }
        compose.waitForIdle()
        assertThat(said).containsExactly("shown c1")

        open = false
        compose.waitForIdle()
        assertThat(said).containsExactly("shown c1", "hidden c1").inOrder()
    }

    @Test
    fun `le nom vient des participants de la ligne, jamais d'ailleurs`() {
        val group = ApiConversation(
            id = "c1",
            participants = listOf(
                ApiParticipant(id = "p1", userId = "u1", displayName = "Alice"),
                ApiParticipant(id = "p2", userId = "u2", displayName = " ", username = "bob"),
            ),
        )
        assertThat(group.peekerName("u1")).isEqualTo("Alice")
        assertThat(group.peekerName("u2")).isEqualTo("bob")
        assertThat(group.peekerName("u3")).isNull()
    }
}
