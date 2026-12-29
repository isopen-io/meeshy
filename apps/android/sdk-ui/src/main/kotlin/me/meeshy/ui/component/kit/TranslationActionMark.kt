package me.meeshy.ui.component.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.model.ComposerLanguage
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationRequest

/**
 * **Ce que la marque dit d'une action de la loi, et ce que fait un toucher** (#26426). Miroir de `TranslationMarkReading`
 * (iOS) et de `translationMarkOf` / `translationMarkTap` (`apps/web/src/lib/view/translation-mark-words.ts`).
 */
internal data class TranslationMarkReading(
    val status: MeeshyTranslationMarkStatus,
    val isShowingOriginal: Boolean,
    val tap: Tap,
    /** `null` : la marque dit elle-même « Voir l'original » (« Écouter l'original » sous un vocal se dit ici). */
    val verb: String?,
) {
    sealed interface Tap {
        /** La langue à montrer, ou à demander quand elle manque ; `null` : l'original. */
        data class Show(val language: String?) : Tap
        data object Explore : Tap

        /** Une demande qui court ou qui attend le réseau ne repart pas d'un toucher. */
        data object Nothing : Tap
    }

    companion object {
        /**
         * [spoken] : le nom d'une langue, dans celle de l'interface. [listens] : ce que le geste donne s'écoute, la marque dit
         * « Écouter » au lieu de « Voir » (#26429). `null` : rien à proposer.
         */
        fun of(
            action: TranslationAction,
            words: MeeshyTranslationMarkWords,
            listens: Boolean = false,
            spoken: (String) -> String,
        ): TranslationMarkReading? = when (action) {
            TranslationAction.None -> null
            TranslationAction.ShowOriginal -> TranslationMarkReading(
                MeeshyTranslationMarkStatus.Ready, isShowingOriginal = false, tap = Tap.Show(null), verb = words.listenOriginal.takeIf { listens },
            )
            is TranslationAction.Translate -> of(action, words, if (listens) words::listen else words::see, spoken)
        }

        private fun of(
            action: TranslationAction.Translate,
            words: MeeshyTranslationMarkWords,
            offer: (String) -> String,
            spoken: (String) -> String,
        ): TranslationMarkReading {
            fun reading(status: MeeshyTranslationMarkStatus, tap: Tap, verb: String) =
                TranslationMarkReading(status, isShowingOriginal = true, tap = tap, verb = verb)
            val show = Tap.Show(action.language)
            return when (action.state) {
                TranslationAction.State.READY, TranslationAction.State.REQUEST ->
                    reading(MeeshyTranslationMarkStatus.Ready, show, offer(spoken(action.language)))
                TranslationAction.State.PENDING ->
                    reading(MeeshyTranslationMarkStatus.Pending(action.progress?.toFloat()), Tap.Nothing, running(action.stage, words))
                TranslationAction.State.WAITING -> reading(MeeshyTranslationMarkStatus.Waiting, Tap.Nothing, words.waiting)
                TranslationAction.State.FAILED -> reading(MeeshyTranslationMarkStatus.Failed, show, words.retry)
                TranslationAction.State.UNAVAILABLE ->
                    reading(MeeshyTranslationMarkStatus.Unavailable, Tap.Explore, words.unavailable(spoken(action.language)))
            }
        }

        private fun running(stage: TranslationRequest.StageKind?, words: MeeshyTranslationMarkWords): String = when (stage) {
            TranslationRequest.StageKind.TRANSCRIPTION -> words.transcribing
            TranslationRequest.StageKind.VOICE -> words.voicing
            TranslationRequest.StageKind.TEXT, null -> words.pending
        }
    }
}

/** Ce que la marque montre ; ce qu'elle dit ne change pas, la phrase entière dans les deux cas. Jumeau iOS : `TranslationActionMark.Face`. */
@Immutable
public sealed interface TranslationMarkFace {
    public data object Verb : TranslationMarkFace

    /**
     * Dans une conversation (#26779), le drapeau de la langue que le toucher donne. [originalLanguage] : la langue du message,
     * celle que le retour à l'original donne.
     */
    @Immutable
    public data class Flag(val originalLanguage: String?) : TranslationMarkFace
}

/** Le drapeau à montrer, ou le code court d'une langue qui n'en a pas ; `null` : la langue est inconnue, la marque montre son verbe. */
internal fun TranslationMarkFace.flagFor(action: TranslationAction): String? {
    val given = when (this) {
        TranslationMarkFace.Verb -> null
        is TranslationMarkFace.Flag -> when (action) {
            TranslationAction.None -> null
            TranslationAction.ShowOriginal -> originalLanguage
            is TranslationAction.Translate -> action.language
        }
    }
    return given?.trim()?.takeIf(String::isNotEmpty)?.let { ComposerLanguage.flag(LanguageCodeNormalizer.normalizeForDedup(it)) }
}

/**
 * **L'action de traduction d'un contenu** (#26314) : la marque du kit (K51), dite par son verbe ou, dans une conversation,
 * montrée par le drapeau de la langue que le toucher donne ([face], #26779). Un toucher montre la
 * langue proposée ([onToggle] reçoit son code), rend l'original (`null`), relance un échec ou ouvre la feuille d'une langue
 * indisponible ; l'appui long ouvre la feuille dans tous les états. [statusInk] : l'encre des états sur une couleur ou un
 * média ; `null` : celle du texte, et celle d'un échec. Jumeau iOS : `TranslationActionMark`.
 */
@Composable
public fun TranslationActionMark(
    action: TranslationAction,
    onToggle: (String?) -> Unit,
    modifier: Modifier = Modifier,
    tint: Color? = null,
    statusInk: Color? = null,
    onExplore: (() -> Unit)? = null,
    /** Ce que le geste donne s'écoute : « Écouter en français » (#26429). */
    listens: Boolean = false,
    face: TranslationMarkFace = TranslationMarkFace.Verb,
) {
    val locale = LocalConfiguration.current.locales[0]
    val words = rememberTranslationMarkWords()
    val reading = TranslationMarkReading.of(action, words, listens) { MeeshyTranslationSheetMetrics.spokenLanguage(it, locale) } ?: return
    MeeshyTranslationMark(
        modifier = modifier,
        density = MeeshyTranslationMarkDensity.Action,
        isShowingOriginal = reading.isShowingOriginal,
        tint = tint,
        status = reading.status,
        statusInk = statusInk,
        onToggle = {
            when (val tap = reading.tap) {
                is TranslationMarkReading.Tap.Show -> onToggle(tap.language)
                TranslationMarkReading.Tap.Explore -> onExplore?.invoke()
                TranslationMarkReading.Tap.Nothing -> Unit
            }
        },
        verb = reading.verb,
        onExplore = onExplore,
        flag = face.flagFor(action),
    )
}
