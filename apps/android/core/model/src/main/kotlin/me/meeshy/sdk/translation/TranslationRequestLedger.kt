package me.meeshy.sdk.translation

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/** Où un contenu traduit se lit. */
@Serializable
sealed interface TranslationPlace {
    val contentId: String

    @Serializable
    @SerialName("message")
    data class Message(val conversationId: String, val messageId: String) : TranslationPlace {
        override val contentId: String get() = messageId
    }

    @Serializable
    @SerialName("post")
    data class Post(val postId: String, val commentId: String? = null) : TranslationPlace {
        override val contentId: String get() = commentId ?: postId
    }

    @Serializable
    @SerialName("story")
    data class Story(val storyId: String, val commentId: String? = null) : TranslationPlace {
        override val contentId: String get() = commentId ?: storyId
    }
}

/**
 * **Les demandes de traduction de cet appareil (#26314).** Elles survivent à la feuille, à l'écran et à l'app. Une VALEUR :
 * le centre la range par compte, l'efface à la déconnexion et parle au serveur. Aucun texte n'y entre. Miroir de
 * `packages/shared/utils/translation-request-ledger.ts`, qui fait foi (vecteurs `translation-request-ledger.vectors.json`).
 */
@Serializable
data class TranslationRequestLedger(val entries: Map<String, Entry> = emptyMap()) {

    @Serializable
    data class Entry(
        val request: TranslationRequest,
        /** `null` : la demande vient d'un autre appareil. */
        val place: TranslationPlace? = null,
        val isAnnounced: Boolean = false,
        /** Le serveur ne l'a pas encore, et peut la recevoir : elle repart au prochain retour. */
        val isUnsent: Boolean = false,
    ) {
        val key: String get() = keyOf(request.target, request.targetLanguage)
        val contentId: String get() = place?.contentId ?: request.target.id

        /**
         * Le registre ne range pas la version du texte : une demande d'avant la dernière modification ne dit plus rien de ce
         * qu'on lit (#26426).
         */
        fun speaksOfText(editedAt: String?): Boolean = editedAt == null || Instant.parse(request.requestedAt) >= Instant.parse(editedAt)
    }

    val unsent: List<Entry> get() = entries.values.filter { it.isUnsent && it.request.engine == TranslationEngine.MEESHY }

    /** Le serveur traite une demande dont cet appareil attend la fin : le seul cas où lui redemander la liste apprend quelque chose. */
    val isAwaitingServer: Boolean
        get() = entries.values.any { it.request.engine == TranslationEngine.MEESHY && !it.request.state.isSettled }

    /** Conclues, et pas encore dites à la personne. */
    val toAnnounce: List<Entry>
        get() = entries.values.filter { it.request.state.isSettled && !it.isAnnounced }.sortedBy { it.request.updatedAt }

    fun requestsFor(contentId: String): List<TranslationRequest> =
        entries.values.filter { it.contentId == contentId }.map { it.request }.sortedBy { it.requestedAt }

    /** Les demandes d'UN texte : une légende et le texte de sa publication se lisent au même endroit sans se mélanger. */
    fun requestsFor(target: TranslationRequest.Target): List<TranslationRequest> =
        entries.values.filter { it.request.target == target }.map { it.request }.sortedBy { it.requestedAt }

    fun runningLanguages(contentId: String): List<String> =
        requestsFor(contentId).filterNot { it.state.isSettled }.map { it.targetLanguage }.distinct()

    fun begin(
        target: TranslationRequest.Target,
        language: String,
        place: TranslationPlace?,
        engine: TranslationEngine,
        mayReachServer: Boolean,
        nowMillis: Long,
    ): TranslationRequestLedger {
        val now = iso(nowMillis)
        val stages = listOf(TranslationRequest.Stage(TranslationRequest.StageKind.TEXT, TranslationRequest.StageState.PENDING))
        val request = TranslationRequest(
            target = target, targetLanguage = language, contentVersion = LOCAL_VERSION, engine = engine, stages = stages,
            state = TranslationRequest.State.PENDING, requestedAt = now, updatedAt = now,
        )
        return put(Entry(request, place, isAnnounced = false, isUnsent = mayReachServer))
    }

    /**
     * Ce que le serveur dit d'une demande. Une demande déjà conclue que cet appareil n'a jamais vue a été annoncée
     * ailleurs : elle entre muette.
     */
    fun receive(served: TranslationRequest): TranslationRequestLedger {
        val known = entries[keyOf(served.target, served.targetLanguage)]
            ?: return put(Entry(served, isAnnounced = served.state.isSettled))
        val request = if (known.request.contentVersion == LOCAL_VERSION) served else known.request.reconciledWith(served)
        return put(known.copy(request = request, isUnsent = false))
    }

    /** L'appareil conclut lui-même : `null` = prête. */
    fun settle(key: String, failure: TranslationRequest.Failure?, nowMillis: Long): TranslationRequestLedger {
        val entry = entries[key]?.takeUnless { it.request.state.isSettled } ?: return this
        val stages = entry.request.stages.map { stage ->
            when (stage.state) {
                TranslationRequest.StageState.READY, TranslationRequest.StageState.SKIPPED -> stage
                else -> TranslationRequest.Stage(
                    stage.kind,
                    if (failure == null) TranslationRequest.StageState.READY else TranslationRequest.StageState.FAILED,
                    failure = failure,
                )
            }
        }
        val state = if (failure == null) TranslationRequest.State.READY else TranslationRequest.State.FAILED
        val request = entry.request.copy(stages = stages, state = state, failure = failure, updatedAt = iso(nowMillis))
        return put(entry.copy(request = request, isUnsent = false))
    }

    fun markAnnounced(key: String): TranslationRequestLedger =
        entries[key]?.let { copy(entries = entries + (key to it.copy(isAnnounced = true))) } ?: this

    /** Une demande sans nouvelle depuis trop longtemps a échoué ; l'écran ne tourne pas sans fin. */
    fun expire(nowMillis: Long): TranslationRequestLedger = copy(
        entries = entries.mapValues { (_, entry) ->
            val request = entry.request.expiredIfSilent(nowMillis)
            if (request == entry.request) entry else entry.copy(request = request, isUnsent = false)
        },
    )

    private fun put(entry: Entry): TranslationRequestLedger {
        val next = entries + (entry.key to entry)
        if (next.size <= MAXIMUM_ENTRIES) return copy(entries = next)
        return copy(entries = next.values.sortedByDescending { it.request.updatedAt }.take(MAXIMUM_ENTRIES).associateBy { it.key })
    }

    companion object {
        const val MAXIMUM_ENTRIES: Int = 200

        /** La version d'une demande que le serveur n'a pas encore vue. */
        const val LOCAL_VERSION: String = "local"

        fun keyOf(target: TranslationRequest.Target, language: String): String =
            listOf(target.kind.wire, target.id, target.part.orEmpty(), LanguageCodeNormalizer.normalizeForDedup(language)).joinToString("|")

        /** Trois décimales toujours : deux instants se comparent comme deux chaînes. */
        private fun iso(millis: Long): String = ISO.format(Instant.ofEpochMilli(millis))

        private val ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
    }
}

/** Le refus du serveur, par son code. Miroir de `translationFailureOfServerCode`. */
fun translationFailureOf(serverCode: String?): TranslationRequest.Failure = when (serverCode) {
    "TRANSLATION_GONE" -> TranslationRequest.Failure.CONTENT_GONE
    "TRANSLATION_PROTECTED", "TRANSLATION_ENCRYPTED" -> TranslationRequest.Failure.NOT_ALLOWED
    "TRANSLATION_REQUESTER_CONSENT_REQUIRED" -> TranslationRequest.Failure.CONSENT_REQUIRED
    "TRANSLATION_NOTHING_TO_TRANSLATE", "TRANSLATION_UNSUPPORTED_TARGET", "TRANSLATION_UNSUPPORTED_PAIR" ->
        TranslationRequest.Failure.UNSUPPORTED_PAIR
    else -> TranslationRequest.Failure.UNAVAILABLE
}
