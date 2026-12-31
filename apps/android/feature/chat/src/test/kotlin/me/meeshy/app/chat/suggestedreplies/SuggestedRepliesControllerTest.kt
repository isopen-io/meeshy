package me.meeshy.app.chat.suggestedreplies

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.app.chat.ChatControllerHost
import me.meeshy.app.chat.ChatUiState
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.suggestedreplies.SuggestedRepliesCoordinator
import me.meeshy.sdk.model.suggestedreplies.SuggestedReply
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyCandidate
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyContext
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyFloor
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyItemKind
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyOutput
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplySituations
import me.meeshy.sdk.suggestedreplies.SuggestedReplyEngine
import me.meeshy.ui.component.bubble.BubbleBlurRevealSpec
import me.meeshy.ui.component.bubble.BubbleContent
import org.junit.Test

/**
 * Le contrôleur des réponses suggérées (#22909, #22923) : il lit le fil SERVI et l'état réel du protégé, rédige par le
 * moteur local au plus ~1,5 s, et révèle UNE liste par ancre — le modèle à temps, sinon le plancher à l'échéance. La
 * première frappe, le départ de l'écran, un nouveau message et un changement de régime annulent ce qui est en cours. Le
 * réglage de la personne (#22911) les coupe à l'instant, et rallumé il attend l'ancre suivante.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SuggestedRepliesControllerTest {

    private val question = "Tu viens ce soir ?"

    private val modelAnswer = listOf(
        SuggestedReplyCandidate("positive", "Oui, avec plaisir"),
        SuggestedReplyCandidate("neutral", "Je te redis vite"),
        SuggestedReplyCandidate("negative", "Désolé, pas ce soir"),
    )

    private class FakeHost(override val scope: CoroutineScope, ui: MutableStateFlow<ChatUiState>) : ChatControllerHost {
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> = ui
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) = Unit
    }

    private class Engine(private val answer: suspend () -> List<SuggestedReplyCandidate>) : SuggestedReplyEngine {
        override val engineName = "fake"
        var calls = 0
        var cancelled = 0
        var lastLanguage: String? = null
        var lastContext: SuggestedReplyContext? = null

        override suspend fun propose(context: SuggestedReplyContext, replyLanguage: String): List<SuggestedReplyCandidate> {
            calls += 1
            lastLanguage = replyLanguage
            lastContext = context
            return try {
                answer()
            } catch (e: CancellationException) {
                cancelled += 1
                throw e
            }
        }
    }

    private fun bubble(id: String, text: String, isOutgoing: Boolean, build: BubbleContent.() -> BubbleContent = { this }) = BubbleContent(
        messageId = id,
        text = text,
        isOutgoing = isOutgoing,
        isTranslated = false,
        originalText = null,
        senderName = if (isOutgoing) null else "Alice",
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = null,
        senderId = if (isOutgoing) "me" else "u1",
        originalLanguage = "fr",
    ).build()

    private fun received(id: String, text: String = question, build: BubbleContent.() -> BubbleContent = { this }) = bubble(id, text, false, build)

    private fun mine(id: String) = bubble(id, "D'accord", isOutgoing = true)

    private fun floorFor(text: String): List<SuggestedReply> {
        val situation = SuggestedReplySituations.classify(text, SuggestedReplyItemKind.Text, "fr")
        return SuggestedReplyOutput.accept(emptyList(), "fr", text, SuggestedReplyFloor.of(situation, "fr")).orEmpty()
    }

    private class Rig(
        scope: TestScope,
        val engine: Engine,
        messages: List<BubbleContent>,
        language: String? = "fr",
        displayed: List<String> = messages.map { it.messageId },
        enabled: Boolean = true,
    ) {
        val ui = MutableStateFlow(ChatUiState(conversationId = "c1", messages = messages))
        val setting = MutableStateFlow(enabled)
        val controller = SuggestedRepliesController(
            engine = engine,
            reader = { SuggestedRepliesReader(language = language, username = "me") },
            enabled = setting,
            now = { BASE + scope.testScheduler.currentTime },
        )

        init {
            controller.attach(FakeHost(scope.backgroundScope, ui))
            controller.noteOnScreen(true)
            controller.noteDisplayed(displayed)
            scope.runCurrent()
        }

        fun arrive(scope: TestScope, bubble: BubbleContent) {
            ui.update { it.copy(messages = it.messages + bubble) }
            controller.noteDisplayed(ui.value.messages.map { it.messageId })
            scope.runCurrent()
        }
    }

    private fun TestScope.passDeadline() {
        advanceTimeBy(SuggestedRepliesCoordinator.DEADLINE_MILLIS)
        runCurrent()
    }

    @Test
    fun `a model on time is revealed in the reader's first language`() = runTest {
        val rig = Rig(this, Engine { delay(300); modelAnswer }, listOf(received("m1")))

        advanceTimeBy(300)
        runCurrent()

        assertThat(rig.controller.row.value?.anchorId).isEqualTo("m1")
        assertThat(rig.controller.row.value?.replies?.map { it.text })
            .containsExactly("Oui, avec plaisir", "Je te redis vite", "Désolé, pas ce soir").inOrder()
        assertThat(rig.engine.lastLanguage).isEqualTo("fr")
        assertThat(rig.engine.lastContext?.entries?.map { it.text }).containsExactly(question)
    }

    @Test
    fun `a silent model gives way to the floor at the deadline`() = runTest {
        val rig = Rig(this, Engine { awaitCancellation() }, listOf(received("m1")))

        advanceTimeBy(SuggestedRepliesCoordinator.DEADLINE_MILLIS - 1)
        runCurrent()
        assertThat(rig.controller.row.value).isNull()
        advanceTimeBy(1)
        runCurrent()

        assertThat(rig.controller.row.value?.replies).isEqualTo(floorFor(question))
        assertThat(rig.controller.row.value?.replies).isNotEmpty()
        assertThat(rig.engine.cancelled).isEqualTo(1)
    }

    @Test
    fun `a model answer the output law refuses falls back to the floor`() = runTest {
        val rig = Rig(this, Engine { listOf(SuggestedReplyCandidate("joyful", "Super"), SuggestedReplyCandidate("positive", "Appelle le 06 12 34")) }, listOf(received("m1")))

        runCurrent()

        assertThat(rig.controller.row.value?.replies).isEqualTo(floorFor(question))
    }

    @Test
    fun `the first keystroke cancels the draft and nothing is revealed while the composer is not empty`() = runTest {
        val rig = Rig(this, Engine { delay(1_000); modelAnswer }, listOf(received("m1")))

        rig.controller.noteComposer(empty = false, writable = true)
        runCurrent()
        passDeadline()

        assertThat(rig.engine.cancelled).isEqualTo(1)
        assertThat(rig.controller.row.value).isNull()
    }

    @Test
    fun `leaving the screen cancels the draft and hides the row`() = runTest {
        val rig = Rig(this, Engine { awaitCancellation() }, listOf(received("m1")))

        rig.controller.noteOnScreen(false)
        runCurrent()
        passDeadline()

        assertThat(rig.engine.cancelled).isEqualTo(1)
        assertThat(rig.controller.row.value).isNull()
    }

    @Test
    fun `one list per anchor - it hides while typing and comes back unchanged, a new message drafts again`() = runTest {
        val rig = Rig(this, Engine { delay(100); modelAnswer }, listOf(received("m1")))
        advanceTimeBy(100)
        runCurrent()
        val first = rig.controller.row.value
        assertThat(first).isNotNull()

        rig.controller.noteComposer(empty = false, writable = true)
        runCurrent()
        assertThat(rig.controller.row.value).isNull()
        rig.controller.noteComposer(empty = true, writable = true)
        runCurrent()

        assertThat(rig.controller.row.value).isSameInstanceAs(first)
        assertThat(rig.engine.calls).isEqualTo(1)

        rig.arrive(this, received("m2", "Tu as faim ?"))
        assertThat(rig.controller.row.value).isNull()
        advanceTimeBy(100)
        runCurrent()
        assertThat(rig.controller.row.value?.anchorId).isEqualTo("m2")
        assertThat(rig.engine.calls).isEqualTo(2)
    }

    @Test
    fun `a new message cancels the draft of the previous one`() = runTest {
        val rig = Rig(this, Engine { awaitCancellation() }, listOf(received("m1")))

        rig.arrive(this, received("m2", "Tu as faim ?"))

        assertThat(rig.engine.cancelled).isEqualTo(1)
        assertThat(rig.engine.calls).isEqualTo(2)
    }

    @Test
    fun `nothing is suggested when the last message is mine`() = runTest {
        val rig = Rig(this, Engine { modelAnswer }, listOf(received("m1"), mine("m2")))

        passDeadline()

        assertThat(rig.engine.calls).isEqualTo(0)
        assertThat(rig.controller.row.value).isNull()
    }

    @Test
    fun `nothing is drafted while the anchor is off screen`() = runTest {
        val rig = Rig(this, Engine { modelAnswer }, listOf(received("m0", "Salut"), received("m1")), displayed = listOf("m0"))

        passDeadline()
        assertThat(rig.engine.calls).isEqualTo(0)
        assertThat(rig.controller.row.value).isNull()

        rig.controller.noteDisplayed(listOf("m0", "m1"))
        runCurrent()
        assertThat(rig.controller.row.value?.anchorId).isEqualTo("m1")
    }

    @Test
    fun `a view-once enters only once opened, and its list dies when it is closed`() = runTest {
        val viewOnce = received("m1") { copy(isViewOnce = true, blurReveal = BubbleBlurRevealSpec(isViewOnce = true)) }
        val rig = Rig(this, Engine { modelAnswer }, listOf(viewOnce))
        passDeadline()
        assertThat(rig.engine.calls).isEqualTo(0)
        assertThat(rig.controller.row.value).isNull()

        rig.controller.noteViewOnceRevealed("m1")
        runCurrent()
        assertThat(rig.controller.row.value?.anchorId).isEqualTo("m1")

        rig.controller.noteViewOnceClosed("m1")
        runCurrent()
        assertThat(rig.controller.row.value).isNull()
        rig.controller.noteViewOnceRevealed("m1")
        runCurrent()
        assertThat(rig.controller.row.value).isNull()
    }

    @Test
    fun `a sealed end-to-end message is never drafted, an opened one is`() = runTest {
        val sealed = Rig(this, Engine { modelAnswer }, listOf(received("m1") { copy(isEndToEndSealed = true) }))
        passDeadline()
        assertThat(sealed.engine.calls).isEqualTo(0)
        assertThat(sealed.controller.row.value).isNull()

        val opened = Rig(this, Engine { modelAnswer }, listOf(received("m2") { copy(isEndToEndOpened = true) }))
        runCurrent()
        assertThat(opened.controller.row.value?.anchorId).isEqualTo("m2")
    }

    @Test
    fun `a change of encryption regime kills the list of the current anchor, even where the reader still writes`() = runTest {
        val rig = Rig(this, Engine { modelAnswer }, listOf(received("m1")))
        rig.ui.update { it.copy(endToEndAvailable = true, directPeerUserId = "u1") }
        runCurrent()
        assertThat(rig.controller.row.value).isNotNull()

        rig.ui.update { it.copy(encryptionMode = "e2ee") }
        runCurrent()
        assertThat(rig.ui.value.viewerMayWrite).isTrue()
        assertThat(rig.controller.row.value).isNull()

        rig.controller.noteComposer(empty = false, writable = true)
        rig.controller.noteComposer(empty = true, writable = true)
        runCurrent()
        assertThat(rig.controller.row.value).isNull()
        assertThat(rig.engine.calls).isEqualTo(1)
    }

    @Test
    fun `a closed composer and a reader without language get nothing`() = runTest {
        val closed = Rig(this, Engine { modelAnswer }, listOf(received("m1")))
        closed.controller.noteComposer(empty = true, writable = false)
        runCurrent()
        passDeadline()
        assertThat(closed.controller.row.value).isNull()

        val mute = Rig(this, Engine { modelAnswer }, listOf(received("m2")), language = null)
        passDeadline()
        assertThat(mute.engine.calls).isEqualTo(0)
        assertThat(mute.controller.row.value).isNull()
    }

    @Test
    fun `nothing is drafted while suggestions are off in the settings`() = runTest {
        val rig = Rig(this, Engine { modelAnswer }, listOf(received("m1")), enabled = false)

        passDeadline()

        assertThat(rig.engine.calls).isEqualTo(0)
        assertThat(rig.controller.row.value).isNull()
    }

    @Test
    fun `turning suggestions off hides the open row at once, turning them back on waits for the next anchor`() = runTest {
        val rig = Rig(this, Engine { modelAnswer }, listOf(received("m1")))
        runCurrent()
        assertThat(rig.controller.row.value?.anchorId).isEqualTo("m1")

        rig.setting.value = false
        runCurrent()
        assertThat(rig.controller.row.value).isNull()

        rig.setting.value = true
        runCurrent()
        assertThat(rig.controller.row.value).isNull()
        assertThat(rig.engine.calls).isEqualTo(1)

        rig.arrive(this, received("m2", "Tu as faim ?"))
        assertThat(rig.controller.row.value?.anchorId).isEqualTo("m2")
        assertThat(rig.engine.calls).isEqualTo(2)
    }

    @Test
    fun `detaching forgets everything`() = runTest {
        val rig = Rig(this, Engine { modelAnswer }, listOf(received("m1")))
        runCurrent()
        assertThat(rig.controller.row.value).isNotNull()

        rig.controller.detach()
        runCurrent()

        assertThat(rig.controller.row.value).isNull()
    }

    private companion object {
        const val BASE = 1_800_000_000_000L
    }
}
