package me.meeshy.app.chat

import androidx.work.WorkManager
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.justRun
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.chat.InMemoryConversationDraftStore
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.mention.MentionContacts
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MentionCandidate
import me.meeshy.sdk.model.mention.MentionContext
import me.meeshy.sdk.reaction.InMemoryRecentEmojiStore
import me.meeshy.sdk.session.InMemoryAnonymousSessionStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import org.junit.Test

/** #24605 — le salon d'une communauté OUVERTE propose mes contacts : l'ouverture est lue au détail au premier « @ ». */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatComposerMentionOpennessTest {

    private val me = MeeshyUser(id = "me", username = "moi", systemLanguage = "fr")
    private val mila = MentionCandidate(id = "m1", username = "mila", displayName = "mila")
    private val zoe = MentionCandidate(id = "c1", username = "zoe", displayName = "zoe")

    private class Contacts(private val cached: List<MentionCandidate>) : MentionContacts {
        private var served: List<MentionCandidate> = emptyList()
        override fun snapshot(): List<MentionCandidate> = served
        override suspend fun refresh() {
            served = cached
        }
    }

    private class Rig(val controller: ChatComposerController, val state: MutableStateFlow<ChatUiState>, val reads: () -> Int)

    private fun TestScope.rig(openness: Boolean?): Rig {
        val session = mockk<SessionRepository>()
        every { session.currentUser } returns MutableStateFlow(me)
        val socket = mockk<MessageSocketManager>()
        justRun { socket.emitTypingStart(any()) }
        justRun { socket.emitTypingStop(any()) }
        val state = MutableStateFlow(ChatUiState(conversationId = "c1"))
        var reads = 0
        val controller = ChatComposerController(
            scope = screenScope(),
            state = ChatStateAccess(state),
            conversationId = "c1",
            messages = MutableStateFlow(emptyList<LocalMessage>()),
            messageRepository = mockk<MessageRepository>(relaxed = true),
            sessionRepository = session,
            draftStore = InMemoryConversationDraftStore(emptyMap()),
            mediaUploadQueue = mockk<MediaUploadQueue>(relaxed = true),
            mentionSearch = mockk<MentionSearch>(relaxed = true),
            anonymousSessionStore = InMemoryAnonymousSessionStore(null),
            messageSocketManager = socket,
            workManager = mockk<WorkManager>(relaxed = true),
            clock = object : CacheClock {
                override fun nowMillis(): Long = 1_700_000_000_000L
            },
            composerText = ComposerTextHolder(),
            recentEmojis = InMemoryRecentEmojiStore(),
            mentionContacts = Contacts(listOf(mila, zoe)),
            readMentionOpenness = { reads++; openness },
        )
        return Rig(controller, state, { reads })
    }

    private val salon = ApiConversation(id = "c1", type = "group", currentUserRole = "member", communityId = "k1")

    /** Ce que fait l'écran à chaque émission : la portée, avec l'ouverture connue, et s'il faut la demander. */
    private fun Rig.bind(conversation: ApiConversation) {
        val known = controller.mentionOpenness.value
        controller.updateMentionRoster(
            roster = listOf(mila),
            context = MentionContext.of(conversation, "me", knownOpenCommunity = known),
            readsOpenness = MentionContext.readsOpenness(conversation, "me", isGuest = false, knownOpenCommunity = known),
        )
    }

    @Test
    fun `au premier arobase d'un salon de communaute ouverte, mes contacts s'ajoutent aux membres`() = runTest {
        val rig = rig(openness = true)
        rig.bind(salon)
        advanceUntilIdle()

        rig.controller.onDraftChange("@")
        advanceUntilIdle()
        rig.bind(salon)
        advanceUntilIdle()

        assertThat(rig.reads()).isEqualTo(1)
        assertThat(rig.state.value.mention.suggestions.map { it.username }).containsExactly("zoe", "mila")
    }

    @Test
    fun `une communaute privee garde la liste aux membres`() = runTest {
        val rig = rig(openness = false)
        rig.bind(salon)
        advanceUntilIdle()

        rig.controller.onDraftChange("@")
        advanceUntilIdle()
        rig.bind(salon)
        advanceUntilIdle()

        assertThat(rig.state.value.mention.suggestions.map { it.username }).containsExactly("mila")
    }

    @Test
    fun `un groupe hors communaute ne demande jamais l'ouverture`() = runTest {
        val rig = rig(openness = true)
        rig.bind(salon.copy(communityId = null))
        advanceUntilIdle()

        rig.controller.onDraftChange("@")
        advanceUntilIdle()

        assertThat(rig.reads()).isEqualTo(0)
        assertThat(rig.state.value.mention.suggestions.map { it.username }).containsExactly("mila")
    }

    @Test
    fun `sans arobase, rien n'est demande au reseau`() = runTest {
        val rig = rig(openness = true)
        rig.bind(salon)
        advanceUntilIdle()

        rig.controller.onDraftChange("bonjour")
        advanceUntilIdle()

        assertThat(rig.reads()).isEqualTo(0)
    }

    @Test
    fun `une ouverture deja servie par une ligne survit a la ligne suivante qui la tait`() = runTest {
        val rig = rig(openness = null)
        rig.controller.rememberMentionOpenness(true)
        rig.bind(salon)
        advanceUntilIdle()

        rig.controller.onDraftChange("@")
        advanceUntilIdle()

        assertThat(rig.reads()).isEqualTo(0)
        assertThat(rig.state.value.mention.suggestions.map { it.username }).containsExactly("zoe", "mila")
    }
}
