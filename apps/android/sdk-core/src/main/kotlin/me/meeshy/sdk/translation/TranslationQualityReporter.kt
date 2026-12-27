package me.meeshy.sdk.translation

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.net.api.TranslationQualityReportBody
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind

/** Une traduction lue. [contentId] reste sur l'appareil : le même contenu ne compte qu'une fois. */
data class TranslationReading(val contentId: String, val kind: ContentKind, val originalLanguage: String?, val language: String)

/**
 * **Ce qu'une personne fait d'une traduction, dit sans son contenu (#26319)** : la paire de langues, le moteur et le type de
 * contenu. Un contenu chiffré de bout en bout ou protégé n'arrive jamais ici : ses hôtes n'offrent pas le signalement et ne
 * disent pas ce qu'on en lit. Jumeau de `TranslationQualityReporter.swift` et de `apps/web/src/lib/translation/quality.ts`.
 */
class TranslationQualityReporter(private val scope: CoroutineScope, private val send: suspend (TranslationQualityReportBody) -> Unit) {
    private val told: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val mutableThanks = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Un signalement vient de partir : l'application remercie. */
    val thanks: SharedFlow<Unit> = mutableThanks.asSharedFlow()

    fun reportIncorrect(reading: TranslationReading) {
        tell("incorrect", reading)
        mutableThanks.tryEmit(Unit)
    }

    /**
     * Une version déjà là s'affiche, ou l'original revient ; une version demandée se compte chez le serveur. `null` dans [from]
     * et [to] : l'original.
     */
    fun note(contentId: String, kind: ContentKind, originalLanguage: String?, from: String?, to: String?, isThere: Boolean) {
        if (!isThere || (from ?: originalLanguage) isSame (to ?: originalLanguage)) return
        val shown = to?.takeUnless { it isSame originalLanguage }
        val left = from?.takeUnless { it isSame originalLanguage }
        when {
            shown != null -> tell("shown", TranslationReading(contentId, kind, originalLanguage, shown))
            left != null -> tell("returned", TranslationReading(contentId, kind, originalLanguage, left))
        }
    }

    private fun tell(signal: String, reading: TranslationReading) {
        if (!told.add("$signal:${reading.contentId}:${reading.language}")) return
        val report = TranslationQualityReportBody(
            signal = signal,
            sourceLanguage = reading.originalLanguage?.takeIf(String::isNotBlank),
            targetLanguage = reading.language,
            engine = TranslationEngine.MEESHY.wire,
            kind = reading.kind.wire,
        )
        scope.launch {
            try {
                send(report)
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (_: Exception) {
                Unit
            }
        }
    }

    private infix fun String?.isSame(other: String?): Boolean =
        if (this == null || other == null) this == other else LanguageCodeNormalizer.normalizeForDedup(this) == LanguageCodeNormalizer.normalizeForDedup(other)
}
