package me.meeshy.sdk.translation

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import me.meeshy.sdk.lang.LanguageCodeNormalizer

/** Ce qu'un geste de traduction a donné, à dire à voix haute avec les mots de la marque (#26430). */
sealed interface TranslationNews {
    /** L'original est de nouveau affiché. */
    data object OriginalShown : TranslationNews

    /** La traduction demandée est affichée. */
    data class Shown(val language: String) : TranslationNews

    /** Où en est la demande : en cours, en attente du réseau, échouée, indisponible. */
    data class Status(val action: TranslationAction.Translate) : TranslationNews
}

/**
 * **Ce qu'un geste a donné, dit une fois (#26430)** : la réponse au geste, l'attente du réseau, puis le résultat. Jamais une
 * progression. Miroir de `TranslationOutcome` (`apps/ios/Meeshy/Features/Main/Services/TranslationSpeech.swift`).
 */
data class TranslationOutcome(
    /** La langue demandée. */
    val language: String,
    val isOver: Boolean = false,
    private val told: Set<TranslationAction.State> = emptySet(),
) {
    /** [displayed] : la langue de la traduction affichée ; `null` : l'original. */
    fun hear(action: TranslationAction, displayed: String?): Pair<TranslationOutcome, TranslationNews?> {
        if (isOver) return this to null
        return when (action) {
            TranslationAction.None -> this to null
            TranslationAction.ShowOriginal ->
                if (displayed.isSame(language)) copy(isOver = true) to TranslationNews.Shown(language) else this to null
            is TranslationAction.Translate ->
                if (action.language.isSame(language) && isNews(action.state)) {
                    copy(isOver = action.state in ENDS, told = told + action.state) to TranslationNews.Status(action)
                } else {
                    this to null
                }
        }
    }

    /** « En cours » ne répond qu'au geste ; ensuite, seul ce qui arrive se dit. */
    private fun isNews(state: TranslationAction.State): Boolean = when (state) {
        TranslationAction.State.READY, TranslationAction.State.REQUEST -> false
        TranslationAction.State.PENDING -> told.isEmpty()
        TranslationAction.State.WAITING, TranslationAction.State.FAILED, TranslationAction.State.UNAVAILABLE -> state !in told
    }

    private fun String?.isSame(other: String): Boolean =
        this != null && LanguageCodeNormalizer.normalizeForDedup(this) == LanguageCodeNormalizer.normalizeForDedup(other)

    private companion object {
        val ENDS = setOf(TranslationAction.State.FAILED, TranslationAction.State.UNAVAILABLE)
    }
}

/**
 * **La voix des gestes de traduction d'un écran (#26430).** L'écran lui dit le geste, puis l'état du contenu à chaque
 * changement. Un contenu qui a quitté l'écran revient à la pilule : rien ne se dit deux fois. Une suite de messages est UN
 * contenu : son geste ne se dit qu'une fois. Miroir de `TranslationSpeech` (iOS).
 */
class TranslationSpeech {

    /** [displayed] : la langue de la traduction affichée ; `null` : l'original. */
    data class State(val action: TranslationAction, val displayed: String?)

    private val said = MutableSharedFlow<TranslationNews>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Ce qui se dit, dans l'ordre. Rien n'est gardé pour un écran qui arrive après. */
    val news: Flow<TranslationNews> = said

    private var asked: Map<Set<String>, TranslationOutcome> = emptyMap()

    /** Le dernier geste sur un contenu remplace le précédent. [language] `null` : l'original. [current] : avant le geste. */
    @Synchronized
    fun ask(language: String?, contentIds: Set<String>, current: State?) {
        if (contentIds.isEmpty()) return
        asked = asked.filterKeys { it.none(contentIds::contains) }
        if (language == null) {
            said.tryEmit(TranslationNews.OriginalShown)
            return
        }
        val outcome = TranslationOutcome(language)
        // Cette langue est déjà affichée : rien ne changera, la réponse est là.
        val now = current?.takeIf { it.action == TranslationAction.ShowOriginal }?.let { outcome.hear(it.action, it.displayed) }
        if (now?.second == null) asked = asked + (contentIds to outcome) else said.tryEmit(now.second!!)
    }

    @Synchronized
    fun follow(isOnScreen: (Set<String>) -> Boolean, state: (Set<String>) -> State?) {
        if (asked.isEmpty()) return
        asked = asked.mapNotNull { (contentIds, outcome) ->
            if (!isOnScreen(contentIds)) return@mapNotNull null
            val current = state(contentIds) ?: return@mapNotNull null
            val (next, news) = outcome.hear(current.action, current.displayed)
            news?.let(said::tryEmit)
            if (next.isOver) null else contentIds to next
        }.toMap()
    }

    @Synchronized
    fun forget() {
        asked = emptyMap()
    }
}
