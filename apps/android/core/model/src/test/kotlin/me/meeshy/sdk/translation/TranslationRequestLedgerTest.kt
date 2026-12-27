package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.translation.TranslationRequest.Failure
import me.meeshy.sdk.translation.TranslationRequest.Kind
import me.meeshy.sdk.translation.TranslationRequest.State
import me.meeshy.sdk.translation.TranslationRequest.Target
import org.junit.Test
import java.time.Instant

/** Les demandes gardées par l'appareil (#26314) : les mêmes réponses que `TranslationRequestLedgerTests` (iOS). */
class TranslationRequestLedgerTest {

    private val start = Instant.parse("2027-01-15T08:00:00Z").toEpochMilli()
    private val target = Target(Kind.MESSAGE, "m1")
    private val place = TranslationPlace.Message(conversationId = "c1", messageId = "m1")
    private val key = TranslationRequestLedger.keyOf(target, "fr")

    private fun asked(engine: TranslationEngine = TranslationEngine.MEESHY) =
        TranslationRequestLedger().begin(target, "fr", place, engine, mayReachServer = true, nowMillis = start)

    private fun served(state: State, language: String = "fr", afterSeconds: Long = 5) = TranslationRequest(
        target = target, sourceLanguage = "es", targetLanguage = language, contentVersion = "v1", engine = TranslationEngine.MEESHY,
        stages = listOf(
            TranslationRequest.Stage(
                TranslationRequest.StageKind.TEXT,
                if (state == State.READY) TranslationRequest.StageState.READY else TranslationRequest.StageState.RUNNING,
            ),
        ),
        state = state, requestedAt = Instant.ofEpochMilli(start).toString(), updatedAt = Instant.ofEpochMilli(start + afterSeconds * 1_000).toString(),
    )

    @Test
    fun `une demande se voit tout de suite et repart tant que le serveur ne l'a pas`() {
        val ledger = asked()
        assertThat(ledger.requestsFor("m1").map { it.targetLanguage }).containsExactly("fr")
        assertThat(ledger.unsent).hasSize(1)
        val received = ledger.receive(served(State.RUNNING))
        assertThat(received.unsent).isEmpty()
        assertThat(received.entries.getValue(key).place).isEqualTo(place)
    }

    @Test
    fun `la fin s'annonce une fois et un vocal repond de son message`() {
        val ledger = asked().begin(Target(Kind.ATTACHMENT, "a1"), "fr", place, TranslationEngine.MEESHY, mayReachServer = true, nowMillis = start)
        assertThat(ledger.requestsFor("m1")).hasSize(2)
        assertThat(ledger.toAnnounce).isEmpty()
        val done = ledger.receive(served(State.READY))
        assertThat(done.toAnnounce.map { it.key }).containsExactly(key)
        assertThat(done.markAnnounced(key).toAnnounce).isEmpty()
    }

    @Test
    fun `une demande conclue ailleurs entre muette - une demande en cours s'annoncera`() {
        val ledger = TranslationRequestLedger().receive(served(State.READY))
        assertThat(ledger.toAnnounce).isEmpty()
        val other = ledger.receive(served(State.RUNNING, "de")).receive(served(State.READY, "de", afterSeconds = 9))
        assertThat(other.toAnnounce.map { it.request.targetLanguage }).containsExactly("de")
    }

    @Test
    fun `un etat conclu ne redevient pas en cours`() {
        val ledger = asked().receive(served(State.READY, afterSeconds = 9)).receive(served(State.RUNNING, afterSeconds = 20))
        assertThat(ledger.entries.getValue(key).request.state).isEqualTo(State.READY)
    }

    @Test
    fun `sans nouvelle au-dela du plafond la demande echoue et ne repart plus seule`() {
        val ledger = asked()
        assertThat(ledger.expire(start + 60_000).toAnnounce).isEmpty()
        val expired = ledger.expire(start + 24 * 3_600_000)
        assertThat(expired.toAnnounce.map { it.request.failure }).containsExactly(Failure.TIMEOUT)
        assertThat(expired.unsent).isEmpty()
    }

    @Test
    fun `l'appareil conclut lui-meme une seule fois`() {
        val ledger = asked(TranslationEngine.DEVICE)
        assertThat(ledger.unsent).isEmpty()
        val settled = ledger.settle(key, null, start).settle(key, Failure.UNAVAILABLE, start)
        assertThat(settled.entries.getValue(key).request.state).isEqualTo(State.READY)
    }

    @Test
    fun `rangee puis relue a l'identique et bornee aux plus recentes`() {
        val json = Json { ignoreUnknownKeys = true }
        val ledger = asked()
        val stored = json.encodeToString(TranslationRequestLedger.serializer(), ledger)
        assertThat(json.decodeFromString(TranslationRequestLedger.serializer(), stored)).isEqualTo(ledger)
        val full = (0..TranslationRequestLedger.MAXIMUM_ENTRIES).fold(ledger) { current, index ->
            current.begin(
                Target(Kind.POST, "p$index"), "fr", TranslationPlace.Post("p$index"), TranslationEngine.MEESHY,
                mayReachServer = true, nowMillis = start + 1_000L * (index + 1),
            )
        }
        assertThat(full.entries).hasSize(TranslationRequestLedger.MAXIMUM_ENTRIES)
        assertThat(full.entries).doesNotContainKey(key)
    }

    @Test
    fun `un refus du serveur se lit par son code`() {
        assertThat(translationFailureOf("TRANSLATION_GONE")).isEqualTo(Failure.CONTENT_GONE)
        assertThat(translationFailureOf("TRANSLATION_ENCRYPTED")).isEqualTo(Failure.NOT_ALLOWED)
        assertThat(translationFailureOf(null)).isEqualTo(Failure.UNAVAILABLE)
    }
}
