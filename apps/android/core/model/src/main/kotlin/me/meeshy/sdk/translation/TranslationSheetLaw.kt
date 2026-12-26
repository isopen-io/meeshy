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
    /** `null` : rien à régler d'ici (hôte sans contexte, session anonyme, interrupteur sans effet). */
    val setting: Setting? = null,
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

    /**
     * Ce que l'hôte remet pour la rangée de réglage (#26428). La portée est dite par l'hôte, jamais déduite du
     * genre de contenu : une légende, un vocal ou une transcription vivent dans une conversation comme sous un
     * post. Les réglages sont remis tels que relus. [hasAccount] : une session anonyme n'a personne pour tenir un
     * réglage.
     */
    sealed interface SettingContext {
        val accountDisplay: TranslationDisplay.Setting
        val hasAccount: Boolean

        data class Conversation(
            val conversationDisplay: TranslationDisplay.Setting,
            override val accountDisplay: TranslationDisplay.Setting,
            override val hasAccount: Boolean,
        ) : SettingContext

        data class Account(
            override val accountDisplay: TranslationDisplay.Setting,
            override val hasAccount: Boolean,
        ) : SettingContext
    }

    /**
     * La rangée de réglage, en tête de la feuille : « Toujours traduire cette conversation » sous un contenu
     * d'une conversation, « Traduire automatiquement en français » sous un post, un commentaire, un réel ou une
     * story.
     *
     * [isOn] : le mode d'avant le contenu est `translated` ; `rules` est éteint. [writes] : ce que l'interrupteur
     * écrit, tel quel (`inherit`, `original` ou `translated`), pour qu'aucun hôte ne le décide. Sous une
     * conversation, `inherit` chaque fois que le compte donne déjà l'état voulu ; sur le compte, toujours un choix
     * explicite.
     */
    sealed interface Setting {
        val isOn: Boolean
        val writes: String

        data class Conversation(override val isOn: Boolean, override val writes: String) : Setting

        /** [language] : celle de l'interface, que la rangée nomme. */
        data class Account(override val isOn: Boolean, val language: String, override val writes: String) : Setting
    }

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
        /** `null` : l'hôte ne porte pas encore la rangée de réglage, et la feuille est celle d'avant. */
        val setting: SettingContext? = null,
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
                setting = settingFor(input),
            )
        }

        /**
         * Pas de rangée sans compte pour tenir le réglage, ni quand l'interrupteur n'aurait aucun effet. Une rangée
         * ALLUMÉE reste toujours, pour qu'on puisse l'éteindre ; être hors ligne ne la retire pas ; celle du compte
         * agit ailleurs que sur ce contenu, et reste.
         */
        private fun settingFor(input: Input): Setting? {
            val context = input.setting?.takeIf { it.hasAccount } ?: return null
            val inherited = translatesByDefault(TranslationDisplay.Setting.UNSET, context.accountDisplay)
            return when (context) {
                is SettingContext.Account -> Setting.Account(
                    isOn = inherited,
                    language = input.interfaceLanguage,
                    writes = if (inherited) ORIGINAL else TRANSLATED,
                )
                is SettingContext.Conversation -> {
                    val isOn = translatesByDefault(context.conversationDisplay, context.accountDisplay)
                    if (!isOn && translatesNothingHere(input.engine)) return null
                    val explicit = if (isOn) ORIGINAL else TRANSLATED
                    Setting.Conversation(isOn = isOn, writes = if (inherited == isOn) explicit else INHERIT)
                }
            }
        }

        private fun translatesByDefault(conversation: TranslationDisplay.Setting, account: TranslationDisplay.Setting): Boolean =
            TranslationDisplay.mode(conversation, account).first == TranslationDisplay.Mode.TRANSLATED

        /** Chiffré de bout en bout, sans appareil capable : rien ne traduira ici, quel que soit le réglage. */
        private fun translatesNothingHere(engine: TranslationEngineDecision): Boolean =
            (engine as? TranslationEngineDecision.None)?.reason == TranslationEngineDecision.Refusal.ENCRYPTED

        private const val INHERIT = "inherit"
        private const val ORIGINAL = "original"
        private const val TRANSLATED = "translated"

        private fun keyOf(language: String): String = LanguageCodeNormalizer.normalizeForDedup(language)
    }
}
