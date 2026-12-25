package me.meeshy.app.chat.river

import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import java.time.ZoneOffset
import java.util.Locale
import me.meeshy.sdk.model.ThreadNoticeKind
import me.meeshy.ui.component.StoryRingState
import me.meeshy.ui.component.bubble.THREAD_NOTICE_TAG
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26335 — la Rivière dit une trace comme le fil : la même capsule, au même endroit, sans identité ni couloir. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RiverThreadNoticeTest {

    @get:Rule
    val compose = createComposeRule()

    private val trace = riverBubble("t1", "awa", 1, system = true, text = "Awa a épié la conversation")
        .copy(threadNotice = ThreadNoticeKind.PEEK)

    private fun contents(): List<RiverBubbleContent> = listOf(riverBubble("a", "alice", 0), trace).let { bubbles ->
        RiverRenderingBuilder.build(
            geometry = RiverThreadMapping.geometry(bubbles),
            bubbles = bubbles,
            storyRing = { StoryRingState.None },
            zone = ZoneOffset.UTC,
            locale = Locale.FRANCE,
        ).contents
    }

    @Test
    fun `une trace garde son rang et n'est la voix de personne`() {
        val drawn = contents().single { it.bubble.messageId == "t1" }

        assertThat(drawn.threadNotice).isEqualTo(ThreadNoticeKind.PEEK)
        assertThat(drawn.identity).isNull()
    }

    @Test
    fun `une trace se dessine dans sa capsule`() {
        compose.setContent {
            MeeshyTheme { RiverBubble(content = contents().last(), contentWidth = 320.dp, actions = RiverBubbleActions()) }
        }

        compose.onNodeWithTag(THREAD_NOTICE_TAG).assertContentDescriptionEquals("Awa a épié la conversation")
    }
}
