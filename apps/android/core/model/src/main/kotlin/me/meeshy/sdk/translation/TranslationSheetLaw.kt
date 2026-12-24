package me.meeshy.sdk.translation

import me.meeshy.sdk.lang.LanguageCodeNormalizer

/**
 * Ce que montre la feuille de traduction (K58, #26313), la même pour tout contenu.
 *
 * Miroir de `packages/shared/utils/translation-sheet.ts`, qui fait foi ; vecteurs
 * `fixtures/reading-modes/translation-sheet.vectors.json`. Une langue n'a qu'UNE rangée ; une
 * rangée qui ne peut rien faire n'existe pas.
 */
data class TranslationSheetLaw(
    val original: Row?,
    val available: List<Row>,
    val running: List<Row>,
    /** Les échecs, puis la langue de l'interface, celles du profil : visibles d'emblée. */
    val suggested: List<Row>,
    /** Le reste, sous la recherche. */
    val others: List<Row>,
    val privacy: TranslationPrivacyNote?,
    val refusal: TranslationEngineDecision.Refusal?,
    val canTranscribe: Boolean,
    val canReport: Boolean,
) {
    enum class RowState(val wire: String) {
        ORIGINAL("original"), AVAILABLE("available"), RUNNING("running"), FAILED("failed"), OFFERED("offered")
    }

    data class Row(
        val language: String,
        val state: RowState,
        val isDisplayed: Boolean = false,
        /** 0..1 quand le moteur le mesure ; `null` en cours = indéterminé. */
        val progress: Double? = null,
        val stage: TranslationRequest.StageKind? = null,
        val failure: TranslationRequest.Failure? = null,
        val canRetry: Boolean = false,
    )

    enum class Transcript(val wire: String) { NONE("none"), ABSENT("absent"), RUNNING("running"), READY("ready"), FAILED("failed") }

    /** Ce que la feuille lit d'une demande : jamais son contenu. */
    data class Request(
        val targetLanguage: String,
        val state: TranslationRequest.State,
        val stages: List<TranslationRequest.Stage>,
        val failure: TranslationRequest.Failure?,
    ) {
        constructor(request: TranslationRequest) : this(request.targetLanguage, request.state, request.stages, request.failure)

        internal val canRetry: Boolean get() = failure?.isFinal != true
    }

    data class Input(
        val originalLanguage: String?,
        /** La langue affichée ; `null` = l'original. */
        val displayedLanguage: String?,
        val availableLanguages: List<String>,
        /** Les demandes de CE contenu, dans sa version courante. */
        val requests: List<Request>,
        val interfaceLanguage: String,
        val profileLanguages: List<String>,
        val supportedLanguages: List<String>,
        /** Ce que la loi du moteur rend pour une langue PAS ENCORE disponible. */
        val engine: TranslationEngineDecision,
        val transcript: Transcript = Transcript.NONE,
    )

    companion object {
        fun resolve(input: Input): TranslationSheetLaw {
            val mayRequest = input.engine.mayRequest
            val taken = listOfNotNull(input.originalLanguage).map(::keyOf).toMutableSet()
            // Garde, dans l'ordre, les langues que rien n'a encore prises, et les prend.
            fun claim(languages: List<String>) = languages.filter { language -> keyOf(language).let { it.isNotEmpty() && taken.add(it) } }
            fun requestFor(language: String) = input.requests.firstOrNull { keyOf(it.targetLanguage) == keyOf(language) }

            val available = claim(input.availableLanguages).map { language ->
                val partial = requestFor(language)?.takeIf { it.state == TranslationRequest.State.PARTIAL }
                Row(
                    language = language,
                    state = RowState.AVAILABLE,
                    isDisplayed = input.displayedLanguage != null && keyOf(input.displayedLanguage) == keyOf(language),
                    failure = partial?.failure,
                    canRetry = mayRequest && partial?.canRetry == true,
                )
            }
            val running = claim(input.requests.filterNot { it.state.isSettled }.map { it.targetLanguage }).map { language ->
                val stage = requestFor(language)?.stages?.firstOrNull { it.state == TranslationRequest.StageState.RUNNING }
                Row(language, RowState.RUNNING, progress = stage?.progress, stage = stage?.kind)
            }
            val failed = claim(input.requests.filter { it.state == TranslationRequest.State.FAILED }.map { it.targetLanguage }).map { language ->
                val request = requestFor(language)
                Row(language, RowState.FAILED, failure = request?.failure, canRetry = mayRequest && request?.canRetry == true)
            }
            val supported = input.supportedLanguages.map(::keyOf).toSet()
            fun offered(languages: List<String>) =
                if (mayRequest) claim(languages.filter { keyOf(it) in supported }).map { Row(it, RowState.OFFERED) } else emptyList()
            val suggested = failed + offered(listOf(input.interfaceLanguage) + input.profileLanguages)
            val others = offered(input.supportedLanguages)

            val showsTranslation = available.any { it.isDisplayed }
            return TranslationSheetLaw(
                original = if (input.originalLanguage == null && available.isEmpty()) {
                    null
                } else {
                    Row(input.originalLanguage.orEmpty(), RowState.ORIGINAL, isDisplayed = !showsTranslation)
                },
                available = available,
                running = running,
                suggested = suggested,
                others = others,
                privacy = when (input.engine) {
                    is TranslationEngineDecision.Device -> TranslationPrivacyNote.ON_DEVICE
                    TranslationEngineDecision.Meeshy -> TranslationPrivacyNote.MEESHY_SERVER
                    else -> null
                },
                refusal = (input.engine as? TranslationEngineDecision.None)?.reason,
                canTranscribe = mayRequest && (input.transcript == Transcript.ABSENT || input.transcript == Transcript.FAILED),
                canReport = showsTranslation,
            )
        }

        private fun keyOf(language: String): String = LanguageCodeNormalizer.normalizeForDedup(language)
    }
}
