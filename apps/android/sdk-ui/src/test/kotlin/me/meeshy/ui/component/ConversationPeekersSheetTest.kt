package me.meeshy.ui.component

import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.model.presence.ConversationPeekSubject
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.model.presence.PeekMember
import me.meeshy.sdk.model.presence.PeekingJournal
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.avatar.AvatarPeekBadgeTouchTestTag
import me.meeshy.ui.component.avatar.ConversationPeekOverlay
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** « Qui épie ? » (#26295) : la feuille d'un groupe, celle d'une conversation privée, et le toucher qui les ouvre. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ConversationPeekersSheetTest {

    @get:Rule
    val compose = createComposeRule()

    private val peekers = MutableStateFlow(ConversationPeekers())
    private val journal = MutableStateFlow(PeekingJournal())
    private val group = ConversationPeekSubject(
        conversationId = "c1",
        name = "Équipe",
        members = listOf(PeekMember("u1", "Awa"), PeekMember("u2", "Kofi")),
    )
    private val direct = ConversationPeekSubject(conversationId = "c1", name = "Awa", peerUserId = "u1")

    private fun peekersOf(vararg users: String) =
        ConversationPeekers(if (users.isEmpty()) emptyMap() else mapOf("c1" to users.toSet()))

    /** Ce que la liaison publie à [atMillis] : le journal d'abord, puis qui épie. */
    private fun peek(vararg users: String, atMillis: Long = 0) {
        val next = peekersOf(*users)
        journal.value = journal.value.recording(before = peekers.value, after = next, atMillis = atMillis)
        peekers.value = next
    }

    private fun show(subject: ConversationPeekSubject, onClose: () -> Unit = {}) {
        compose.setContent {
            CompositionLocalProvider(
                LocalConversationPeekers provides peekers,
                LocalConversationPeekJournal provides journal,
                LocalReduceMotion provides true,
            ) {
                MeeshyTheme { ConversationPeekersSheetContent(subject, MeeshyPalette.Indigo500, onClose) }
            }
        }
    }

    private fun title() = compose.onNodeWithTag(PEEKERS_SHEET_TITLE_TEST_TAG)

    @Test
    fun `un groupe dit combien, nomme chacun et suit les arrivees et departs`() {
        peek("u1", "u2")
        show(group)
        title().assertContentDescriptionEquals("2 people are peeking right now")
        compose.onNodeWithText("Awa").assertExists()
        compose.onNodeWithText("Kofi").assertExists()

        peek("u2", "u9")
        compose.onAllNodesWithText("Awa").assertCountEquals(0)
        compose.onNodeWithText("A member").assertExists()

        peek()
        title().assertContentDescriptionEquals("Nobody is peeking right now")
        compose.onAllNodesWithText("Kofi").assertCountEquals(0)
    }

    private fun todayAt(hour: Int, minute: Int): Long =
        ZonedDateTime.now(ZoneId.systemDefault()).with(LocalTime.of(hour, minute)).toInstant().toEpochMilli()

    @Test
    fun `une conversation privee liste les epiages, le plus recent d'abord, et se met a jour`() {
        peek("u1", atMillis = todayAt(9, 5))
        peek(atMillis = todayAt(9, 7))
        peek("u1", atMillis = todayAt(10, 12))
        show(direct)

        title().assertTextEquals("Awa is peeking right now")
        val episodes = compose.onAllNodesWithTag(PEEKERS_SHEET_EPISODE_TEST_TAG)
        episodes.assertCountEquals(2)
        episodes[0].assertTextEquals("Started", "10:12", "Stopped", "Ongoing")
        episodes[1].assertTextEquals("Started", "09:05", "Stopped", "09:07")

        peek(atMillis = todayAt(10, 20))
        title().assertTextEquals("Awa is no longer peeking")
        compose.onAllNodesWithTag(PEEKERS_SHEET_EPISODE_TEST_TAG)[0].assertTextEquals("Started", "10:12", "Stopped", "10:20")
    }

    @Test
    fun `une conversation privee ne montre que qui epie et quand, jamais ou la liste est gardee`() {
        peek("u1", atMillis = todayAt(9, 5))
        show(direct)

        title().assertTextEquals("Awa is peeking right now")
        compose.onAllNodesWithTag(PEEKERS_SHEET_EPISODE_TEST_TAG).assertCountEquals(1)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text)).assertCountEquals(2)
    }

    @Test
    fun `la fermeture est a l'hote`() {
        var closed = 0
        show(group) { closed++ }
        compose.onNodeWithContentDescription("Close").performClick()
        assertThat(closed).isEqualTo(1)
    }

    private fun showOverlay(direction: LayoutDirection = LayoutDirection.Ltr, onTap: (() -> Unit)?) {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalLayoutDirection provides direction) {
                MeeshyTheme {
                    ConversationPeekOverlay(peeked = true, footprint = 44.dp, modifier = Modifier.size(44.dp), spoken = "Awa", onTap = onTap)
                }
            }
        }
    }

    private fun zone() = compose.onNodeWithTag(AvatarPeekBadgeTouchTestTag, useUnmergedTree = true)

    @Test
    fun `sans hote qui l'ouvre, le regard reste un signe`() {
        showOverlay(onTap = null)
        compose.onAllNodesWithTag(AvatarPeekBadgeTouchTestTag, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun `la zone fait 48 dp et ne prend pas le cote du visage`() {
        var taps = 0
        showOverlay { taps++ }
        zone().assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        zone().performTouchInput { click(center) }
        assertThat(taps).isEqualTo(1)
        zone().performTouchInput { click(percentOffset(0.1f, 0.9f)) }
        assertThat(taps).isEqualTo(1)
    }

    @Test
    fun `en ecriture de droite a gauche le cote du visage est a droite`() {
        var taps = 0
        showOverlay(LayoutDirection.Rtl) { taps++ }
        zone().performTouchInput { click(percentOffset(0.9f, 0.9f)) }
        assertThat(taps).isEqualTo(0)
        zone().performTouchInput { click(center) }
        assertThat(taps).isEqualTo(1)
    }
}
