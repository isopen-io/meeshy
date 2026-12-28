package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.translation.TranslationRequest.Failure
import me.meeshy.sdk.translation.TranslationRequest.Stage
import me.meeshy.sdk.translation.TranslationRequest.StageKind
import me.meeshy.sdk.translation.TranslationRequest.StageState
import me.meeshy.sdk.translation.TranslationRequest.State
import org.junit.Test
import java.time.Instant

class TranslationRequestTest {
    private val start = "2026-12-24T10:00:00Z"
    private val startMillis = Instant.parse(start).toEpochMilli()

    private fun request(
        targetLanguage: String = "fr",
        contentVersion: String = "original",
        part: String? = null,
        stages: List<Stage> = listOf(Stage(StageKind.TEXT, StageState.RUNNING)),
        requestedAt: String = start,
        updatedAt: String = start,
    ) = TranslationRequest(
        target = TranslationRequest.Target(TranslationRequest.Kind.MESSAGE, "m1", part),
        sourceLanguage = "es",
        targetLanguage = targetLanguage,
        contentVersion = contentVersion,
        engine = TranslationEngine.MEESHY,
        stages = stages,
        state = State.of(stages),
        requestedAt = requestedAt,
        updatedAt = updatedAt,
    )

    @Test
    fun `une clé par contenu, version et langue, quelle que soit la région`() {
        assertThat(request(targetLanguage = "fr-CA").key).isEqualTo("message|m1||original|fr")
        assertThat(request(contentVersion = "v2").key).isNotEqualTo(request().key)
        assertThat(request(part = "p").key).isNotEqualTo(request().key)
    }

    @Test
    fun `jamais en cours sans nouvelle`() {
        val limit = startMillis + TranslationRequest.MAXIMUM_SILENCE_MS
        assertThat(request().expiredIfSilent(limit)).isEqualTo(request())
        val expired = request().expiredIfSilent(limit + 1)
        assertThat(expired.state).isEqualTo(State.FAILED)
        assertThat(expired.stages).containsExactly(Stage(StageKind.TEXT, StageState.FAILED, failure = Failure.TIMEOUT))
    }

    @Test
    fun `le texte arrivé reste quand seule la voix se tait`() {
        val silent = request(stages = listOf(Stage(StageKind.TEXT, StageState.READY), Stage(StageKind.VOICE, StageState.RUNNING)))
        assertThat(silent.expiredIfSilent(startMillis + 7_200_000).state).isEqualTo(State.PARTIAL)
    }

    @Test
    fun `un état conclu ne redevient en cours que par une demande plus récente`() {
        val done = request(stages = listOf(Stage(StageKind.TEXT, StageState.READY)), updatedAt = "2026-12-24T10:01:00Z")
        assertThat(done.reconciledWith(request(updatedAt = "2026-12-24T10:02:00Z"))).isEqualTo(done)
        val retry = request(requestedAt = "2026-12-24T10:03:00Z", updatedAt = "2026-12-24T10:03:00Z")
        assertThat(done.reconciledWith(retry)).isEqualTo(retry)
        val edited = request(contentVersion = "v2")
        assertThat(done.reconciledWith(edited)).isEqualTo(edited)
        assertThat(done.reconciledWith(null)).isEqualTo(done)
    }

    @Test
    fun `une charge du serveur se relit, un code d'échec inconnu vaut une panne`() {
        val served = Json.decodeFromString<TranslationRequest>(
            """{"target":{"kind":"story-text","id":"s1"},"sourceLanguage":null,"targetLanguage":"fr","contentVersion":"text-1","engine":"meeshy",
            "stages":[{"kind":"text","state":"failed","failure":"nouveau"}],"state":"failed","failure":"nouveau",
            "requestedAt":"2026-12-24T10:00:00.000Z","updatedAt":"2026-12-24T10:00:01.000Z"}""",
        )
        assertThat(served.failure).isEqualTo(Failure.UNAVAILABLE)
        assertThat(served.stages.single().failure).isEqualTo(Failure.UNAVAILABLE)
        assertThat(served.target.kind).isEqualTo(TranslationRequest.Kind.STORY_TEXT)
    }
}
