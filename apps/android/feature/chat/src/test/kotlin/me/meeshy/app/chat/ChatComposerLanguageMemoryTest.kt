package me.meeshy.app.chat

import androidx.work.WorkManager
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.justRun
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.chat.ComposeLanguageMemoryStore
import me.meeshy.sdk.chat.InMemoryComposeLanguageMemoryStore
import me.meeshy.sdk.chat.InMemoryConversationDraftStore
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.lang.LanguageIdentification
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ComposerLanguageState
import me.meeshy.sdk.model.ConversationClearance
import me.meeshy.sdk.model.ConversationDraft
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.sdk.model.sticker.ref.ProviderMediaSource
import me.meeshy.sdk.reaction.InMemoryRecentEmojiStore
import me.meeshy.sdk.session.InMemoryAnonymousSessionStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.translation.ComposeLanguagePrompt
import org.junit.Test

/**
 * #26727 — une conversation retient la dernière langue qu'on y a écrite : la pastille s'ouvre dessus, l'écrire ne
 * demande rien, une troisième langue demande encore et sa réponse devient la langue retenue. Seul un texte parti
 * l'apprend à la conversation.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatComposerLanguageMemoryTest {

    private val me = MeeshyUser(id = "me", username = "atabeth", systemLanguage = "fr")

    private class Rig(
        val controller: ChatComposerController,
        val flow: MutableStateFlow<ChatUiState>,
        val repo: MessageRepository,
        val memory: ComposeLanguageMemoryStore,
    ) {
        val state: ChatUiState get() = flow.value
    }

    private object Unreadable : ComposeLanguageMemoryStore {
        override suspend fun load(conversationId: String): String? = error("disk")
        override suspend fun save(conversationId: String, language: String): Unit = error("disk")
        override suspend fun clear() = Unit
    }

    private fun remembering(language: String) = InMemoryComposeLanguageMemoryStore(mapOf("c1" to language, "c2" to "ja"))

    private fun TestScope.rig(
        interfaceLanguage: String = "fr",
        memory: ComposeLanguageMemoryStore = InMemoryComposeLanguageMemoryStore(),
        recognised: String? = null,
        loaded: List<LocalMessage> = emptyList(),
        drafts: Map<String, ConversationDraft> = emptyMap(),
    ): Rig {
        val flow = MutableStateFlow(ChatUiState(conversationId = "c1", composerLanguageSeed = interfaceLanguage))
        val repo = mockk<MessageRepository>(relaxed = true)
        coEvery { repo.sendOptimistic(any(), any(), any(), any(), any(), origin = any()) } returns "cmid_1"
        coEvery { repo.editOptimistic(any(), any(), any()) } returns true
        val session = mockk<SessionRepository>()
        every { session.currentUser } returns MutableStateFlow(me)
        val socket = mockk<MessageSocketManager>()
        justRun { socket.emitTypingStart(any()) }
        justRun { socket.emitTypingStop(any()) }
        val controller = ChatComposerController(
            scope = screenScope(),
            state = ChatStateAccess(flow),
            conversationId = "c1",
            messages = MutableStateFlow(loaded),
            messageRepository = repo,
            sessionRepository = session,
            draftStore = InMemoryConversationDraftStore(drafts),
            mediaUploadQueue = mockk<MediaUploadQueue>(relaxed = true),
            mentionSearch = mockk<MentionSearch>(relaxed = true),
            anonymousSessionStore = InMemoryAnonymousSessionStore(null),
            messageSocketManager = socket,
            workManager = mockk<WorkManager>(relaxed = true),
            clock = object : CacheClock {
                override fun nowMillis(): Long = NOW
            },
            composerText = ComposerTextHolder(),
            recentEmojis = InMemoryRecentEmojiStore(),
            languageIdentifier = recognised?.let { code -> LanguageIdentifying { LanguageIdentification(code, 0.99) } }
                ?: LanguageIdentifying.Unavailable,
            languageMemoryStore = memory,
            clearance = { ConversationClearance.CLEAR },
        )
        return Rig(controller, flow, repo, memory)
    }

    private fun ownRecent(id: String, content: String) = LocalMessage(
        ApiMessage(
            id = id,
            conversationId = "c1",
            senderId = "me",
            content = content,
            createdAt = java.time.Instant.ofEpochMilli(NOW - 60_000L).toString(),
        ),
    )

    // --- la pastille s'ouvre sur la langue retenue ------------------------------------------------

    @Test
    fun `the pill opens on the last language written here, before the interface language`() = runTest {
        val r = rig(interfaceLanguage = "fr", memory = remembering("en"))

        r.controller.restoreRememberedLanguage()

        assertThat(r.state.composerLanguageCode).isEqualTo("en")
    }

    @Test
    fun `a conversation never written in opens on the interface language`() = runTest {
        val r = rig(interfaceLanguage = "en", memory = InMemoryComposeLanguageMemoryStore(mapOf("c2" to "ja")))

        r.controller.restoreRememberedLanguage()

        assertThat(r.state.composerLanguage).isEqualTo(ComposerLanguageState())
        assertThat(r.state.composerLanguageCode).isEqualTo("en")
    }

    @Test
    fun `a resumed draft keeps its picked language above the remembered one, whichever is read first`() = runTest {
        val draft = mapOf("c1" to ConversationDraft(conversationId = "c1", text = "hola", selectedLanguage = "de"))
        val draftFirst = rig(memory = remembering("en"), drafts = draft)
        val memoryFirst = rig(memory = remembering("en"), drafts = draft)

        draftFirst.controller.restoreStoredDraft()
        draftFirst.controller.restoreRememberedLanguage()
        memoryFirst.controller.restoreRememberedLanguage()
        memoryFirst.controller.restoreStoredDraft()

        assertThat(draftFirst.state.composerLanguage)
            .isEqualTo(ComposerLanguageState(chosen = "de", isDeclaredByHand = true, remembered = "en"))
        assertThat(memoryFirst.state.composerLanguage).isEqualTo(draftFirst.state.composerLanguage)
    }

    // --- écrire la langue retenue ne demande rien -------------------------------------------------

    @Test
    fun `writing the remembered language under another interface asks nothing and leaves in it`() = runTest {
        val r = rig(interfaceLanguage = "en", memory = remembering("fr"), recognised = "fr")
        r.controller.restoreRememberedLanguage()
        r.controller.onDraftChange("Bonjour mon cher ami, comment vas-tu")

        r.controller.send()
        advanceUntilIdle()

        assertThat(r.state.languageQuestion).isNull()
        coVerify(exactly = 1) { r.repo.sendOptimistic("c1", "Bonjour mon cher ami, comment vas-tu", "fr", me, null, origin = any()) }
        assertThat(r.state.composerLanguageCode).isEqualTo("fr")
    }

    @Test
    fun `a third language still asks, against the remembered one, and its answer becomes the conversation's`() = runTest {
        val r = rig(interfaceLanguage = "en", memory = remembering("fr"), recognised = "es")
        r.controller.restoreRememberedLanguage()
        r.controller.onDraftChange("Hola amigo mio, como estas hoy")
        r.controller.send()
        advanceUntilIdle()
        assertThat(r.state.languageQuestion).isEqualTo(ComposeLanguagePrompt("es", "fr", ComposeLanguagePrompt.Wording.MESSAGE))
        coVerify(exactly = 0) { r.repo.sendOptimistic(any(), any(), any(), any(), any(), origin = any()) }

        r.controller.answerLanguageQuestion("es")
        advanceUntilIdle()

        coVerify(exactly = 1) { r.repo.sendOptimistic("c1", "Hola amigo mio, como estas hoy", "es", me, null, origin = any()) }
        assertThat(r.state.composerLanguageCode).isEqualTo("es")
        assertThat(r.memory.load("c1")).isEqualTo("es")
    }

    @Test
    fun `the language answered once is not asked again at the next message`() = runTest {
        val r = rig(interfaceLanguage = "en", recognised = "es")
        r.controller.onDraftChange("Hola amigo mio, como estas hoy")
        r.controller.send()
        advanceUntilIdle()
        r.controller.answerLanguageQuestion("es")
        advanceUntilIdle()

        r.controller.onDraftChange("Hasta luego, nos vemos por la tarde")
        r.controller.send()
        advanceUntilIdle()

        assertThat(r.state.languageQuestion).isNull()
        coVerify(exactly = 1) { r.repo.sendOptimistic("c1", "Hasta luego, nos vemos por la tarde", "es", me, null, origin = any()) }
    }

    // --- seul un texte parti l'apprend à la conversation ------------------------------------------

    @Test
    fun `a text sent in the interface language is what the next opening finds`() = runTest {
        val memory = InMemoryComposeLanguageMemoryStore()
        val first = rig(interfaceLanguage = "fr", memory = memory)
        first.controller.onDraftChange("bonjour")
        first.controller.send()
        advanceUntilIdle()

        val reopened = rig(interfaceLanguage = "en", memory = memory)
        reopened.controller.restoreRememberedLanguage()

        assertThat(memory.load("c1")).isEqualTo("fr")
        assertThat(reopened.state.composerLanguageCode).isEqualTo("fr")
    }

    @Test
    fun `a language picked at the pill and sent with a text replaces the remembered one`() = runTest {
        val r = rig(memory = remembering("en"))
        r.controller.restoreRememberedLanguage()
        r.controller.onComposerLanguagePicked("de")
        r.controller.onDraftChange("Guten Tag")

        r.controller.send()
        advanceUntilIdle()

        coVerify(exactly = 1) { r.repo.sendOptimistic("c1", "Guten Tag", "de", me, null, origin = any()) }
        assertThat(r.state.composerLanguage).isEqualTo(ComposerLanguageState(remembered = "de"))
        assertThat(r.memory.load("c1")).isEqualTo("de")
    }

    @Test
    fun `a place sent alone teaches the conversation nothing, even under a picked language`() = runTest {
        val place = SharedPlace(48.8584, 2.2945, "Tour Eiffel", "Paris", "landmark")
        val r = rig(memory = remembering("en"))
        r.controller.restoreRememberedLanguage()
        r.controller.onComposerLanguagePicked("de")
        r.controller.setPendingPlace(place)

        r.controller.send()
        advanceUntilIdle()

        coVerify(exactly = 1) {
            r.repo.sendOptimistic(conversationId = "c1", content = "", originalLanguage = any(), sender = me, location = place, origin = any())
        }
        assertThat(r.state.composerLanguage).isEqualTo(ComposerLanguageState(chosen = "de", remembered = "en"))
        assertThat(r.memory.load("c1")).isEqualTo("en")
    }

    @Test
    fun `a GIF sent under a picked language teaches the conversation nothing`() = runTest {
        val gif = ProviderMediaRef.fromSource(ProviderMediaSource("klipy", "gif", "chat-roux", "Chat roux", 480, 350))!!
        val r = rig(memory = remembering("en"))
        r.controller.restoreRememberedLanguage()
        r.controller.onComposerLanguagePicked("de")

        assertThat(r.controller.sendStickerReference(gif)).isTrue()
        advanceUntilIdle()

        assertThat(r.state.composerLanguage.remembered).isEqualTo("en")
        assertThat(r.memory.load("c1")).isEqualTo("en")
    }

    @Test
    fun `editing a message in another language teaches the conversation nothing`() = runTest {
        val r = rig(memory = remembering("en"), loaded = listOf(ownRecent("m1", "typo")))
        r.controller.restoreRememberedLanguage()

        r.controller.startEdit("m1")
        r.controller.onDraftChange("Il gatto")
        r.controller.onComposerLanguagePicked("it")
        r.controller.send()
        advanceUntilIdle()

        coVerify(exactly = 1) { r.repo.editOptimistic("m1", "Il gatto", "it") }
        assertThat(r.state.composerLanguage).isEqualTo(ComposerLanguageState(remembered = "en"))
        assertThat(r.memory.load("c1")).isEqualTo("en")
    }

    @Test
    fun `a remembered language read while an edit is open is still there when the edit ends`() = runTest {
        val r = rig(memory = remembering("en"), loaded = listOf(ownRecent("m1", "typo")))
        r.controller.startEdit("m1")
        r.controller.restoreRememberedLanguage()

        r.controller.cancelEdit()

        assertThat(r.state.composerLanguage).isEqualTo(ComposerLanguageState(remembered = "en"))
    }

    // --- un magasin en échec ne gêne rien ---------------------------------------------------------

    @Test
    fun `a store that can neither be read nor written blocks neither the opening nor the send`() = runTest {
        val r = rig(memory = Unreadable)
        r.controller.restoreRememberedLanguage()
        r.controller.onDraftChange("bonjour")

        r.controller.send()
        advanceUntilIdle()

        coVerify(exactly = 1) { r.repo.sendOptimistic("c1", "bonjour", "fr", me, null, origin = any()) }
        assertThat(r.state.composerLanguage).isEqualTo(ComposerLanguageState(remembered = "fr"))
        assertThat(r.state.errorMessage).isNull()
    }

    private companion object {
        const val NOW = 1_700_000_000_000L
    }
}
