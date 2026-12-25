package me.meeshy.ui.component.composer

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import java.text.Normalizer
import java.util.Locale
import me.meeshy.sdk.translation.ComposeLanguagePrompt
import me.meeshy.sdk.translation.ComposeLanguagePrompt.Wording
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetHost
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyTranslationSheetMetrics
import me.meeshy.ui.theme.MeeshySpacing

/** Les mots de la question, dans la langue de l'interface. */
public object ComposeLanguageWords {
    /** « Garder le français », mais « Garder l'anglais ». */
    public fun elides(name: String): Boolean {
        val folded = Normalizer.normalize(name, Normalizer.Form.NFD).replace(MARKS, "").lowercase()
        return folded.startsWith("hebreu") || folded.firstOrNull() in VOWELS
    }

    private val MARKS = Regex("\\p{M}+")
    private val VOWELS = setOf('a', 'e', 'i', 'o', 'u')
}

/**
 * **« Ce message semble être en anglais. »** (#26317) : deux réponses, et l'envoi suit aussitôt ; fermer rend la main au
 * texte, rien ne part. Dans sa propre fenêtre, donc la même au-dessus d'une conversation, d'un commentaire ou d'une story.
 * Jumeau iOS : `ComposeLanguageQuestionSheet`.
 */
@Composable
public fun ComposeLanguageQuestionSheet(prompt: ComposeLanguagePrompt?, onAnswer: (String) -> Unit, onDismiss: () -> Unit) {
    if (prompt == null) return
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        var raised by remember { mutableStateOf(false) }
        LaunchedEffect(Unit) { raised = true }
        MeeshyAnchoredSheetHost(
            open = prompt.takeIf { raised },
            onDismissRequest = onDismiss,
            title = questionTitle(prompt),
            closeLabel = stringResource(R.string.compose_language_dismiss),
            scrim = true,
            maxWidth = MeeshyTranslationSheetMetrics.MAXIMUM_WIDTH_DP.dp,
        ) { ComposeLanguageChoices(it, onAnswer) }
    }
}

@Composable
public fun ComposeLanguageChoices(prompt: ComposeLanguagePrompt, onAnswer: (String) -> Unit, modifier: Modifier = Modifier) {
    val locale = LocalConfiguration.current.locales[0]
    val detected = spoken(prompt.detected, locale)
    val declared = spoken(prompt.declared, locale)
    val send = if (prompt.wording == Wording.PUBLICATION) R.string.compose_language_publish else R.string.compose_language_send
    val keep = if (ComposeLanguageWords.elides(declared)) R.string.compose_language_keep_elided else R.string.compose_language_keep
    Column(
        modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        MeeshyButton(stringResource(send, detected), onClick = { onAnswer(prompt.detected) }, width = MeeshyButtonWidth.Fill)
        MeeshyButton(
            stringResource(keep, declared),
            onClick = { onAnswer(prompt.declared) },
            kind = MeeshyButtonKind.Tinted,
            width = MeeshyButtonWidth.Fill,
        )
    }
}

@Composable
private fun questionTitle(prompt: ComposeLanguagePrompt): String {
    val ask = if (prompt.wording == Wording.MESSAGE) R.string.compose_language_ask_message else R.string.compose_language_ask_text
    return stringResource(ask, spoken(prompt.detected, LocalConfiguration.current.locales[0]))
}

private fun spoken(code: String, locale: Locale): String = MeeshyTranslationSheetMetrics.spokenLanguage(code, locale)
