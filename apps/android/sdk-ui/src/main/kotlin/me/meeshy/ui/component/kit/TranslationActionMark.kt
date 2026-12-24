package me.meeshy.ui.component.kit

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import me.meeshy.sdk.translation.TranslationAction

/**
 * **L'action de traduction d'un contenu** (#26314) : la marque du kit (K51), dite par son verbe. Un toucher montre la
 * langue proposée ([onToggle] reçoit son code), ou rend l'original (`null`) ; l'appui long ouvre la feuille.
 * Jumeau iOS : `TranslationActionMark`.
 */
@Composable
public fun TranslationActionMark(
    action: TranslationAction,
    onToggle: (String?) -> Unit,
    modifier: Modifier = Modifier,
    tint: Color? = null,
    onExplore: (() -> Unit)? = null,
) {
    when (action) {
        TranslationAction.None -> Unit
        TranslationAction.ShowOriginal -> MeeshyTranslationMark(
            modifier = modifier,
            density = MeeshyTranslationMarkDensity.Action,
            tint = tint,
            onToggle = { onToggle(null) },
            onExplore = onExplore,
        )
        is TranslationAction.Translate -> {
            val words = rememberTranslationMarkWords()
            val locale = LocalConfiguration.current.locales[0]
            val isPending = action.state == TranslationAction.State.PENDING
            MeeshyTranslationMark(
                modifier = modifier,
                density = MeeshyTranslationMarkDensity.Action,
                isShowingOriginal = true,
                tint = tint,
                isPending = isPending,
                onToggle = { onToggle(action.language) },
                verb = if (isPending) words.pending else words.see(MeeshyTranslationSheetMetrics.spokenLanguage(action.language, locale)),
                onExplore = onExplore,
            )
        }
    }
}
