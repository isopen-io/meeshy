package me.meeshy.sdk.translation

import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.lang.PrismTranslation
import me.meeshy.sdk.lang.PrismTranslationResolver

/**
 * La loi d'affichage : quelle version d'un contenu on montre (#26311).
 *
 * Miroir de `packages/shared/utils/translation-display.ts`, qui fait foi ; vecteurs communs
 * `fixtures/reading-modes/translation-display.vectors.json`. Étape actuelle du produit :
 * l'ORIGINAL par défaut. Le Prisme élit toujours la traduction ; cette loi dit si l'on a le
 * droit de l'élire, et avec quelles langues. Aucun écran ne tranche lui-même.
 *
 * Priorité : choix sur ce contenu, réglage de la conversation, réglage du compte, règles
 * servies par le serveur, original.
 */
sealed interface TranslationDisplay {
    val reason: Reason

    /** [awaiting] : la langue choisie sur ce contenu, qui n'est pas encore là. */
    data class Original(override val reason: Reason, val awaiting: String? = null) : TranslationDisplay

    data class Translation(override val reason: Reason, val language: String, val text: String) : TranslationDisplay

    enum class Reason(val wire: String) {
        CHOICE("choice"), CONVERSATION("conversation"), ACCOUNT("account"), SERVER("server"), DEFAULT("default")
    }

    enum class Mode { ORIGINAL, TRANSLATED, RULES }

    /** Un réglage tel qu'il a été relu. Une valeur PRÉSENTE mais inconnue vaut « original » et arrête la descente. */
    enum class Setting(val wire: String?) {
        UNSET(null), INHERIT("inherit"), ORIGINAL("original"), TRANSLATED("translated"), UNREADABLE(null);

        companion object {
            fun of(raw: String?): Setting = when (raw) {
                null -> UNSET
                else -> entries.firstOrNull { it.wire == raw } ?: UNREADABLE
            }
        }
    }

    sealed interface Choice {
        data object Original : Choice
        data class Language(val language: String) : Choice
    }

    enum class ContentKind(val wire: String) {
        MESSAGE("message"), VOICE("voice"), CAPTION("caption"), POST("post"), COMMENT("comment"), STORY("story"), TRANSCRIPT("transcript");

        companion object {
            fun of(raw: String?): ContentKind? = entries.firstOrNull { it.wire == raw }
        }
    }

    /** Une paire passée en automatique par défaut par le serveur. `null` = tout contenu, tout moteur. */
    data class DefaultRule(val source: String, val target: String, val kind: ContentKind?, val engine: TranslationEngine?)

    data class Stored(val text: String, val engine: TranslationEngine? = null, val sourceVersion: String? = null) {
        /** Une version connue ET différente de celle du texte : cette traduction n'est plus la sienne. */
        internal fun isCurrentFor(contentVersion: String?): Boolean =
            sourceVersion.isNullOrEmpty() || contentVersion.isNullOrEmpty() || sourceVersion == contentVersion
    }

    data class Input(
        val kind: ContentKind,
        val originalLanguage: String?,
        val translations: Map<String, Stored>,
        val interfaceLanguage: String?,
        val readerLanguages: List<String>,
        val choice: Choice? = null,
        val conversationDisplay: Setting = Setting.UNSET,
        val accountDisplay: Setting = Setting.UNSET,
        val defaultRules: List<DefaultRule> = emptyList(),
        val contentVersion: String? = null,
    ) {
        internal val currentTranslations: Map<String, Stored>
            get() = translations.filterValues { it.isCurrentFor(contentVersion) }
    }

    companion object {
        fun resolve(input: Input): TranslationDisplay {
            when (val choice = input.choice) {
                Choice.Original -> return Original(Reason.CHOICE)
                is Choice.Language -> return resolveChosen(input, LanguageCodeNormalizer.normalizeForDedup(choice.language))
                null -> Unit
            }

            val (mode, reason) = mode(input.conversationDisplay, input.accountDisplay)
            if (mode == Mode.ORIGINAL) return Original(reason)

            val candidates = when (mode) {
                Mode.TRANSLATED -> input.currentTranslations
                else -> input.currentTranslations.filter { (language, stored) ->
                    matches(input.defaultRules, input.originalLanguage, language, input.kind, stored.engine)
                }
            }
            val served = elect(automaticLanguages(input.interfaceLanguage, input.readerLanguages), candidates, input.originalLanguage)
                ?: return Original(if (mode == Mode.TRANSLATED) reason else Reason.DEFAULT)
            return Translation(reason, served.language, served.text)
        }

        /** Le mode AVANT de regarder le contenu. [Mode.RULES] : personne n'a tranché, le serveur décide paire par paire. */
        fun mode(conversation: Setting, account: Setting): Pair<Mode, Reason> = when (conversation) {
            Setting.TRANSLATED -> Mode.TRANSLATED to Reason.CONVERSATION
            Setting.ORIGINAL, Setting.UNREADABLE -> Mode.ORIGINAL to Reason.CONVERSATION
            Setting.UNSET, Setting.INHERIT -> when (account) {
                Setting.TRANSLATED -> Mode.TRANSLATED to Reason.ACCOUNT
                Setting.UNSET -> Mode.RULES to Reason.SERVER
                // « Hériter » n'a pas de sens au niveau du compte : illisible, donc original.
                Setting.ORIGINAL, Setting.UNREADABLE, Setting.INHERIT -> Mode.ORIGINAL to Reason.ACCOUNT
            }
        }

        /** La chaîne du mode automatique : la langue de l'interface d'abord, puis celles du profil. */
        fun automaticLanguages(interfaceLanguage: String?, readerLanguages: List<String>): List<String> =
            (listOf(interfaceLanguage.orEmpty()) + readerLanguages)
                .filter { it.isNotBlank() }
                .map(LanguageCodeNormalizer::normalizeForDedup)
                .distinct()

        fun matches(rules: List<DefaultRule>, source: String?, target: String, kind: ContentKind, engine: TranslationEngine?): Boolean {
            if (source.isNullOrEmpty()) return false
            val from = LanguageCodeNormalizer.normalizeForDedup(source)
            val to = LanguageCodeNormalizer.normalizeForDedup(target)
            val served = engine ?: TranslationEngine.MEESHY
            return rules.any { rule ->
                LanguageCodeNormalizer.normalizeForDedup(rule.source) == from &&
                    LanguageCodeNormalizer.normalizeForDedup(rule.target) == to &&
                    (rule.kind == null || rule.kind == kind) &&
                    (rule.engine == null || rule.engine == served)
            }
        }

        private fun resolveChosen(input: Input, wanted: String): TranslationDisplay {
            val original = input.originalLanguage
            if (!original.isNullOrEmpty() && LanguageCodeNormalizer.normalizeForDedup(original) == wanted) return Original(Reason.CHOICE)
            val chosen = elect(listOf(wanted), input.currentTranslations, original) ?: return Original(Reason.CHOICE, awaiting = wanted)
            return Translation(Reason.CHOICE, chosen.language, chosen.text)
        }

        private fun elect(languages: List<String>, candidates: Map<String, Stored>, originalLanguage: String?): PrismTranslation? =
            PrismTranslationResolver.resolve(
                originalLanguage = originalLanguage,
                translations = candidates.mapValues { it.value.text },
                preferredLanguages = languages,
            )
    }
}

/** La piste jouée est celle de la langue AFFICHÉE ; sans elle, l'audio original (`null`). */
fun TranslationDisplay.trackLanguage(trackLanguages: List<String>): String? {
    if (this !is TranslationDisplay.Translation) return null
    val shown = LanguageCodeNormalizer.normalizeForDedup(language)
    return trackLanguages.firstOrNull { LanguageCodeNormalizer.normalizeForDedup(it) == shown }
}

/**
 * L'action unique posée sous un contenu : « Voir en français », « Voir l'original », ou rien.
 *
 * Rien sur un contenu que le lecteur sait lire, ni quand sa langue est inconnue (la feuille
 * reste au menu), ni quand rien n'est prêt et qu'aucun moteur n'a le droit de traduire. Qui
 * vient de demander l'original garde le chemin du retour.
 *
 * Tant que la version visée n'est pas là, la demande qui la vise dit ce qui se passe (#26426) :
 * elle court ([State.PENDING], avec son étape), elle attend le réseau ([State.WAITING]), elle a
 * échoué et se retente ([State.FAILED]), ou elle n'aboutira pas ([State.UNAVAILABLE]). Elle se
 * dit même quand plus aucun moteur n'a le droit de demander.
 */
sealed interface TranslationAction {
    data object None : TranslationAction
    data object ShowOriginal : TranslationAction

    /** [stage] : l'étape qui court, quand la demande la dit. [progress] : 0..1, quand le moteur la mesure. */
    data class Translate(
        val language: String,
        val state: State,
        val stage: TranslationRequest.StageKind? = null,
        val progress: Double? = null,
    ) : TranslationAction

    enum class State(val wire: String) {
        READY("ready"), REQUEST("request"), PENDING("pending"), WAITING("waiting"), FAILED("failed"), UNAVAILABLE("unavailable")
    }

    companion object {
        /**
         * [requests] : les entrées du registre pour CE contenu, dans sa version courante. Sans elles, la marque
         * ne dit que [State.READY], [State.REQUEST] et [State.PENDING]. [isOnline] : le réseau de l'appareil.
         */
        fun resolve(
            input: TranslationDisplay.Input,
            canRequest: Boolean,
            requests: List<TranslationRequestLedger.Entry> = emptyList(),
            isOnline: Boolean = true,
        ): TranslationAction {
            val display = TranslationDisplay.resolve(input) as? TranslationDisplay.Original ?: return ShowOriginal
            val original = input.originalLanguage?.takeIf { it.isNotEmpty() } ?: return None
            val interfaceLanguage = input.interfaceLanguage?.takeIf { it.isNotEmpty() } ?: return None
            display.awaiting?.takeIf { it.isNotEmpty() }?.let {
                return requestedAction(it, requests, canRequest, isOnline) ?: Translate(it, State.PENDING)
            }

            val source = LanguageCodeNormalizer.normalizeForDedup(original)
            val target = LanguageCodeNormalizer.normalizeForDedup(interfaceLanguage)
            if (source == target) return None

            val reads = TranslationDisplay.automaticLanguages(interfaceLanguage, input.readerLanguages)
            if (source in reads && input.choice != TranslationDisplay.Choice.Original) return None

            val isReady = input.currentTranslations.any { (language, stored) ->
                LanguageCodeNormalizer.normalizeForDedup(language) == target && stored.text.isNotBlank()
            }
            if (isReady) return Translate(target, State.READY)
            requestedAction(target, requests, canRequest, isOnline)?.let { return it }
            return if (canRequest) Translate(target, State.REQUEST) else None
        }

        /**
         * Entre plusieurs demandes vers la même langue : ce qui court, puis ce qui attend le réseau, l'échec à
         * retenter, l'indisponible.
         */
        private val REQUESTED_STATES = listOf(State.PENDING, State.WAITING, State.FAILED, State.UNAVAILABLE)

        /** Ce que les demandes vers [language] font dire à la marque ; `null` : aucune ne court, n'attend ni n'a échoué. */
        private fun requestedAction(
            language: String,
            requests: List<TranslationRequestLedger.Entry>,
            canRequest: Boolean,
            isOnline: Boolean,
        ): Translate? {
            val key = LanguageCodeNormalizer.normalizeForDedup(language)
            val marks = requests
                .filter { LanguageCodeNormalizer.normalizeForDedup(it.request.targetLanguage) == key }
                .mapNotNull { requested(it, language, canRequest, isOnline) }
            return REQUESTED_STATES.firstNotNullOfOrNull { state -> marks.firstOrNull { it.state == state } }
        }

        /**
         * Ce qu'une demande fait dire à la marque ; `null` : conclue sans échec, elle n'ajoute rien et la marque
         * suit le texte. « En attente du réseau » veut les trois : pas partie, à servir par Meeshy, appareil hors
         * ligne. `isUnsent` seul est vrai aussi pendant l'envoi, et pour ce que l'appareil traduit lui-même.
         */
        private fun requested(
            entry: TranslationRequestLedger.Entry,
            language: String,
            canRequest: Boolean,
            isOnline: Boolean,
        ): Translate? {
            val request = entry.request
            return when {
                request.state == TranslationRequest.State.FAILED ->
                    Translate(language, if (canRequest && request.failure?.isFinal != true) State.FAILED else State.UNAVAILABLE)
                request.state.isSettled -> null
                entry.isUnsent && request.engine == TranslationEngine.MEESHY && !isOnline -> Translate(language, State.WAITING)
                else -> request.stages.firstOrNull { it.state == TranslationRequest.StageState.RUNNING }
                    .let { running -> Translate(language, State.PENDING, running?.kind, running?.progress) }
            }
        }
    }
}
