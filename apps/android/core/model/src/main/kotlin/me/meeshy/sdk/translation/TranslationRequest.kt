package me.meeshy.sdk.translation

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import java.time.Instant

/**
 * Une personne demande un contenu dans une langue (#26311). Transcription, texte et voix
 * traduite sont les ÉTAPES d'une seule demande. Aucun champ ne porte de texte. Contrat :
 * `packages/shared/types/translation-request.ts` ; règles :
 * `packages/shared/utils/translation-request.ts`, qui fait foi.
 */
@Serializable
data class TranslationRequest(
    val target: Target,
    val sourceLanguage: String? = null,
    val targetLanguage: String,
    val contentVersion: String,
    val engine: TranslationEngine,
    val stages: List<Stage>,
    val state: State,
    @Serializable(with = FailureSerializer::class) val failure: Failure? = null,
    /** ISO 8601, tel que le serveur l'écrit. */
    val requestedAt: String,
    val updatedAt: String,
) {
    @Serializable
    data class Target(val kind: Kind, val id: String, /** Une partie que `id` ne suffit pas à nommer. */ val part: String? = null)

    @Serializable
    enum class Kind(val wire: String) {
        @SerialName("message") MESSAGE("message"),
        @SerialName("attachment") ATTACHMENT("attachment"),
        @SerialName("post") POST("post"),
        @SerialName("post-media") POST_MEDIA("post-media"),
        @SerialName("media-caption") MEDIA_CAPTION("media-caption"),
        @SerialName("comment") COMMENT("comment"),
        @SerialName("story-text") STORY_TEXT("story-text"),
    }

    @Serializable
    data class Stage(
        val kind: StageKind,
        val state: StageState,
        /** 0..1 quand le moteur le MESURE ; `null` = indéterminé, jamais estimé. */
        val progress: Double? = null,
        @Serializable(with = FailureSerializer::class) val failure: Failure? = null,
    )

    @Serializable
    enum class StageKind(val wire: String) {
        @SerialName("transcription") TRANSCRIPTION("transcription"),
        @SerialName("text") TEXT("text"),
        @SerialName("voice") VOICE("voice"),
    }

    @Serializable
    enum class StageState(val wire: String) {
        @SerialName("pending") PENDING("pending"),
        @SerialName("running") RUNNING("running"),
        @SerialName("ready") READY("ready"),
        @SerialName("failed") FAILED("failed"),
        @SerialName("skipped") SKIPPED("skipped"),
    }

    @Serializable
    enum class State(val wire: String) {
        @SerialName("pending") PENDING("pending"),
        @SerialName("running") RUNNING("running"),
        @SerialName("partial") PARTIAL("partial"),
        @SerialName("ready") READY("ready"),
        @SerialName("failed") FAILED("failed"),
        @SerialName("cancelled") CANCELLED("cancelled");

        /** Plus rien ne viendra sans une nouvelle demande. */
        val isSettled: Boolean get() = this != PENDING && this != RUNNING

        companion object {
            /**
             * L'état se DÉRIVE des étapes. Partiel : le texte est arrivé, une étape suivante a
             * échoué. Une transcription seule n'est pas une traduction.
             */
            fun of(stages: List<Stage>): State {
                val kept = stages.filter { it.state != StageState.SKIPPED }
                fun stateOf(kind: StageKind) = kept.firstOrNull { it.kind == kind }?.state
                return when {
                    kept.isEmpty() -> READY
                    stateOf(StageKind.TRANSCRIPTION) == StageState.FAILED || stateOf(StageKind.TEXT) == StageState.FAILED -> FAILED
                    kept.all { it.state == StageState.PENDING } -> PENDING
                    kept.any { it.state == StageState.PENDING || it.state == StageState.RUNNING } -> RUNNING
                    kept.all { it.state == StageState.READY } -> READY
                    stateOf(StageKind.TEXT) == StageState.READY -> PARTIAL
                    else -> FAILED
                }
            }
        }
    }

    enum class Failure(val wire: String) {
        UNAVAILABLE("unavailable"), REJECTED("rejected"), UNSUPPORTED_PAIR("unsupported-pair"), TIMEOUT("timeout"),
        OFFLINE("offline"), CONSENT_REQUIRED("consent-required"), NOT_ALLOWED("not-allowed"), CONTENT_GONE("content-gone");

        /**
         * Refaire la même demande n'y changerait rien. Miroir de `isTranslationFailureFinal`
         * (`packages/shared/utils/translation-request.ts`), qui fait foi.
         */
        val isFinal: Boolean get() = this == UNSUPPORTED_PAIR || this == NOT_ALLOWED || this == CONTENT_GONE

        companion object {
            /** Un code plus récent que cette version se lit comme une panne, jamais comme une charge illisible. */
            fun of(raw: String): Failure = entries.firstOrNull { it.wire == raw } ?: UNAVAILABLE
        }
    }

    object FailureSerializer : KSerializer<Failure> {
        override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("TranslationRequest.Failure", PrimitiveKind.STRING)
        override fun deserialize(decoder: Decoder): Failure = Failure.of(decoder.decodeString())
        override fun serialize(encoder: Encoder, value: Failure) = encoder.encodeString(value.wire)
    }

    /** Même contenu, même version, même langue : une seule tâche. */
    val key: String
        get() = listOf(target.kind.wire, target.id, target.part.orEmpty(), contentVersion, LanguageCodeNormalizer.normalizeForDedup(targetLanguage))
            .joinToString("|")

    /**
     * La mémoire locale face à ce que le serveur sert. Un état conclu ne redevient jamais
     * « en cours », sauf demande plus récente ; une autre version du texte l'emporte.
     */
    fun reconciledWith(served: TranslationRequest?): TranslationRequest {
        if (served == null) return this
        if (served.contentVersion != contentVersion) return served
        val isRetry = Instant.parse(served.requestedAt) > Instant.parse(requestedAt)
        if (state.isSettled && !served.state.isSettled && !isRetry) return this
        return if (Instant.parse(served.updatedAt) >= Instant.parse(updatedAt)) served else this
    }

    fun expiredIfSilent(nowMillis: Long): TranslationRequest {
        if (state.isSettled || nowMillis - Instant.parse(updatedAt).toEpochMilli() <= MAXIMUM_SILENCE_MS) return this
        val stages = stages.map { stage ->
            if (stage.state == StageState.PENDING || stage.state == StageState.RUNNING) {
                Stage(stage.kind, StageState.FAILED, failure = Failure.TIMEOUT)
            } else {
                stage
            }
        }
        return copy(stages = stages, state = State.of(stages), failure = Failure.TIMEOUT, updatedAt = Instant.ofEpochMilli(nowMillis).toString())
    }

    companion object {
        /** Le plafond du traducteur : sans nouvelle au-delà, la demande a échoué. */
        const val MAXIMUM_SILENCE_MS: Long = 30L * 60 * 1000
    }
}

/** Ce que la pilule dit d'une demande conclue. */
data class TranslationAnnouncement(val tone: Tone, val opens: Destination, val failure: TranslationRequest.Failure?) {
    enum class Tone(val wire: String) { SUCCESS("success"), WARNING("warning"), ERROR("error") }
    enum class Destination(val wire: String) { CONTENT("content"), SHEET("sheet") }

    companion object {
        /** `null` : muette — traduction automatique, contenu visible ou protégé, ou déjà annoncé. */
        fun of(
            state: TranslationRequest.State,
            failure: TranslationRequest.Failure?,
            isAutomatic: Boolean,
            isVisible: Boolean,
            isProtected: Boolean,
            wasAnnounced: Boolean,
        ): TranslationAnnouncement? = when {
            isAutomatic || isVisible || isProtected || wasAnnounced -> null
            state == TranslationRequest.State.READY -> TranslationAnnouncement(Tone.SUCCESS, Destination.CONTENT, null)
            state == TranslationRequest.State.PARTIAL -> TranslationAnnouncement(Tone.WARNING, Destination.CONTENT, failure)
            state == TranslationRequest.State.FAILED -> TranslationAnnouncement(Tone.ERROR, Destination.SHEET, failure)
            else -> null
        }
    }
}
