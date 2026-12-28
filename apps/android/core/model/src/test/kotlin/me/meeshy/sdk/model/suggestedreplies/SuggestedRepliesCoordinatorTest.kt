package me.meeshy.sdk.model.suggestedreplies

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * La rangée se révèle UNE FOIS par ancre (#22909, #22923) : le modèle local s'il répond avant l'échéance, sinon le plancher
 * à l'échéance, sinon rien ; une fois révélée elle ne change plus jusqu'à l'ancre suivante. La première frappe, le départ
 * de l'écran, un nouveau message et un changement de régime de chiffrement annulent ce qui est en cours.
 */
class SuggestedRepliesCoordinatorTest {

    private val question = "Tu viens ce soir ?"

    private val modelAnswer = listOf(
        SuggestedReplyCandidate("positive", "Oui, avec plaisir"),
        SuggestedReplyCandidate("neutral", "Je te redis vite"),
        SuggestedReplyCandidate("negative", "Désolé, pas ce soir"),
    )

    private fun received(id: String, text: String = question, nature: SuggestedReplyNature = SuggestedReplyNature.Ordinary, expiresAt: Long? = null) =
        SuggestedReplyThreadItem(id = id, role = SuggestedReplyRole.Other, speaker = "u1", text = text, language = "fr", nature = nature, expiresAt = expiresAt)

    private fun mine(id: String) = SuggestedReplyThreadItem(id = id, role = SuggestedReplyRole.Me, speaker = "me", text = "D'accord", language = "fr")

    private fun TestScope.now(): Long = BASE + testScheduler.currentTime

    private fun TestScope.input(
        items: List<SuggestedReplyThreadItem>,
        composerEmpty: Boolean = true,
        witness: SuggestedReplyWitness = SuggestedReplyWitness(),
    ) = SuggestedRepliesPlanInput(
        items = items,
        witness = witness,
        now = now(),
        readerLanguage = "fr",
        enabled = true,
        composerEmpty = composerEmpty,
        anchorDisplayed = true,
        readOnly = false,
        isGroup = false,
    )

    private fun floorOf(input: SuggestedRepliesPlanInput): List<SuggestedReply> {
        val plan = SuggestedReplyPlanner.plan(input) as SuggestedRepliesPlan.Suggest
        return SuggestedReplyOutput.accept(emptyList(), plan.replyLanguage, input.items.last().text, plan.floor).orEmpty()
    }

    private class Drafts(private val answer: suspend () -> List<SuggestedReplyCandidate>) {
        var calls = 0
        var cancelled = 0
        var lastLanguage: String? = null

        suspend fun draft(context: SuggestedReplyContext, language: String): List<SuggestedReplyCandidate> {
            calls += 1
            lastLanguage = language
            check(context.entries.isNotEmpty())
            return try {
                answer()
            } catch (e: CancellationException) {
                cancelled += 1
                throw e
            }
        }
    }

    private fun TestScope.coordinator(scope: CoroutineScope, drafts: Drafts) =
        SuggestedRepliesCoordinator(scope = scope, now = { now() }, draft = drafts::draft)

    @Test
    fun `a model that answers before the deadline is revealed, in the reader's language`() = runTest {
        val drafts = Drafts { delay(500); modelAnswer }
        val coordinator = coordinator(backgroundScope, drafts)

        coordinator.submit(input(listOf(received("m1"))), regime = null)
        advanceTimeBy(499)
        runCurrent()
        assertThat(coordinator.row.value).isNull()
        advanceTimeBy(1)
        runCurrent()

        val row = coordinator.row.value
        assertThat(row?.anchorId).isEqualTo("m1")
        assertThat(row?.replies?.map { it.text }).containsExactly("Oui, avec plaisir", "Je te redis vite", "Désolé, pas ce soir").inOrder()
        assertThat(drafts.lastLanguage).isEqualTo("fr")
    }

    @Test
    fun `a late model gives way to the floor at the deadline, and its answer is never shown`() = runTest {
        val drafts = Drafts { delay(5_000); modelAnswer }
        val coordinator = coordinator(backgroundScope, drafts)
        val anchor = input(listOf(received("m1")))

        coordinator.submit(anchor, regime = null)
        advanceTimeBy(SuggestedRepliesCoordinator.DEADLINE_MILLIS - 1)
        runCurrent()
        assertThat(coordinator.row.value).isNull()
        advanceTimeBy(1)
        runCurrent()
        assertThat(coordinator.row.value?.replies).isEqualTo(floorOf(anchor))
        assertThat(coordinator.row.value?.replies).isNotEmpty()

        advanceTimeBy(10_000)
        runCurrent()
        assertThat(coordinator.row.value?.replies).isEqualTo(floorOf(anchor))
        assertThat(drafts.cancelled).isEqualTo(1)
    }

    @Test
    fun `a model answer the output law refuses falls back to the floor`() = runTest {
        val drafts = Drafts { listOf(SuggestedReplyCandidate("positive", "Appelle le 06 12 34"), SuggestedReplyCandidate("joyful", "Super")) }
        val coordinator = coordinator(backgroundScope, drafts)
        val anchor = input(listOf(received("m1")))

        coordinator.submit(anchor, regime = null)
        runCurrent()

        assertThat(coordinator.row.value?.replies).isEqualTo(floorOf(anchor))
    }

    @Test
    fun `a failing engine falls back to the floor, a silent situation shows nothing`() = runTest {
        val failing = Drafts { error("moteur en panne") }
        val coordinator = coordinator(backgroundScope, failing)
        val anchor = input(listOf(received("m1")))
        coordinator.submit(anchor, regime = null)
        runCurrent()
        assertThat(coordinator.row.value?.replies).isEqualTo(floorOf(anchor))

        val nothing = coordinator(backgroundScope, Drafts { emptyList() })
        nothing.submit(input(listOf(received("m2", text = "Je relis le dossier"))), regime = null)
        advanceTimeBy(SuggestedRepliesCoordinator.DEADLINE_MILLIS * 2)
        runCurrent()
        assertThat(nothing.row.value).isNull()
    }

    @Test
    fun `the first keystroke cancels the pending draft and hides the row`() = runTest {
        val drafts = Drafts { awaitCancellation() }
        val coordinator = coordinator(backgroundScope, drafts)
        val items = listOf(received("m1"))

        coordinator.submit(input(items), regime = null)
        advanceTimeBy(200)
        coordinator.submit(input(items, composerEmpty = false), regime = null)
        runCurrent()
        advanceTimeBy(SuggestedRepliesCoordinator.DEADLINE_MILLIS * 2)
        runCurrent()

        assertThat(drafts.cancelled).isEqualTo(1)
        assertThat(coordinator.row.value).isNull()
    }

    @Test
    fun `one list per anchor - typing hides it, clearing shows the same list, a new message replaces it`() = runTest {
        val drafts = Drafts { modelAnswer }
        val coordinator = coordinator(backgroundScope, drafts)
        val first = listOf(received("m1"))

        coordinator.submit(input(first), regime = null)
        runCurrent()
        val revealed = coordinator.row.value
        assertThat(revealed?.anchorId).isEqualTo("m1")

        coordinator.submit(input(first, composerEmpty = false), regime = null)
        assertThat(coordinator.row.value).isNull()
        coordinator.submit(input(first), regime = null)
        runCurrent()
        assertThat(coordinator.row.value).isEqualTo(revealed)
        assertThat(drafts.calls).isEqualTo(1)

        coordinator.submit(input(first + received("m2", text = "Merci beaucoup !")), regime = null)
        assertThat(coordinator.row.value).isNull()
        runCurrent()
        assertThat(coordinator.row.value?.anchorId).isEqualTo("m2")
        assertThat(drafts.calls).isEqualTo(2)
    }

    @Test
    fun `a new message cancels the draft of the previous anchor`() = runTest {
        val drafts = Drafts { awaitCancellation() }
        val coordinator = coordinator(backgroundScope, drafts)

        coordinator.submit(input(listOf(received("m1"))), regime = null)
        runCurrent()
        coordinator.submit(input(listOf(received("m1"), received("m2"))), regime = null)
        runCurrent()

        assertThat(drafts.cancelled).isEqualTo(1)
        assertThat(drafts.calls).isEqualTo(2)
    }

    @Test
    fun `nothing is drafted or shown when the last message is mine`() = runTest {
        val drafts = Drafts { modelAnswer }
        val coordinator = coordinator(backgroundScope, drafts)

        coordinator.submit(input(listOf(received("m1"), mine("m2"))), regime = null)
        advanceTimeBy(SuggestedRepliesCoordinator.DEADLINE_MILLIS * 2)
        runCurrent()

        assertThat(drafts.calls).isEqualTo(0)
        assertThat(coordinator.row.value).isNull()
    }

    @Test
    fun `leaving the screen cancels the draft and forgets the list`() = runTest {
        val drafts = Drafts { awaitCancellation() }
        val coordinator = coordinator(backgroundScope, drafts)

        coordinator.submit(input(listOf(received("m1"))), regime = null)
        runCurrent()
        coordinator.clear()
        runCurrent()

        assertThat(drafts.cancelled).isEqualTo(1)
        assertThat(coordinator.row.value).isNull()
    }

    @Test
    fun `a change of encryption regime kills the list, which is not drafted again for that anchor`() = runTest {
        val drafts = Drafts { modelAnswer }
        val coordinator = coordinator(backgroundScope, drafts)
        val items = listOf(received("m1"))

        coordinator.submit(input(items), regime = "server")
        runCurrent()
        assertThat(coordinator.row.value).isNotNull()
        coordinator.submit(input(items), regime = "e2ee")
        runCurrent()

        assertThat(coordinator.row.value).isNull()
        assertThat(drafts.calls).isEqualTo(1)
    }

    @Test
    fun `a protected message sealed again kills the list built while it was open`() = runTest {
        val drafts = Drafts { modelAnswer }
        val coordinator = coordinator(backgroundScope, drafts)
        val items = listOf(received("v1", text = "Regarde ça", nature = SuggestedReplyNature.ViewOnce), received("m2"))

        coordinator.submit(input(items, witness = SuggestedReplyWitness(opened = setOf("v1"))), regime = null)
        runCurrent()
        assertThat(coordinator.row.value?.anchorId).isEqualTo("m2")
        coordinator.submit(input(items), regime = null)
        runCurrent()

        assertThat(coordinator.row.value).isNull()
        assertThat(drafts.calls).isEqualTo(1)
    }

    @Test
    fun `turning the setting off hides the revealed row at once, and back on it waits for the next anchor`() = runTest {
        val drafts = Drafts { modelAnswer }
        val coordinator = coordinator(backgroundScope, drafts)
        val first = listOf(received("m1"))

        coordinator.submit(input(first), regime = null)
        runCurrent()
        assertThat(coordinator.row.value?.anchorId).isEqualTo("m1")
        coordinator.submit(input(first).copy(enabled = false), regime = null)
        runCurrent()
        assertThat(coordinator.row.value).isNull()
        coordinator.submit(input(first), regime = null)
        runCurrent()
        assertThat(coordinator.row.value).isNull()
        assertThat(drafts.calls).isEqualTo(1)

        coordinator.submit(input(first + received("m2", "Tu as faim ?")), regime = null)
        runCurrent()

        assertThat(coordinator.row.value?.anchorId).isEqualTo("m2")
        assertThat(drafts.calls).isEqualTo(2)
    }

    @Test
    fun `turning the setting off cancels a draft in flight, and nothing is revealed at the deadline`() = runTest {
        val drafts = Drafts { awaitCancellation() }
        val coordinator = coordinator(backgroundScope, drafts)
        val first = listOf(received("m1"))

        coordinator.submit(input(first), regime = null)
        runCurrent()
        coordinator.submit(input(first).copy(enabled = false), regime = null)
        advanceTimeBy(SuggestedRepliesCoordinator.DEADLINE_MILLIS)
        runCurrent()

        assertThat(drafts.cancelled).isEqualTo(1)
        assertThat(coordinator.row.value).isNull()
    }

    @Test
    fun `an ephemeral anchor takes its list with it when it expires`() = runTest {
        val drafts = Drafts { modelAnswer }
        val coordinator = coordinator(backgroundScope, drafts)
        val items = listOf(received("f1", nature = SuggestedReplyNature.TimedFlame, expiresAt = BASE + 10_000))

        coordinator.submit(input(items, witness = SuggestedReplyWitness(displayed = setOf("f1"))), regime = null)
        runCurrent()
        assertThat(coordinator.row.value?.anchorId).isEqualTo("f1")
        advanceTimeBy(10_000)
        runCurrent()

        assertThat(coordinator.row.value).isNull()
    }

    private companion object {
        const val BASE = 1_800_000_000_000L
    }
}
