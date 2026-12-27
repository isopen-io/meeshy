package me.meeshy.ui.component.composer

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.translation.ComposeLanguageDraft

/** La pastille et la question de langue de [draft], posées sur le composeur ; répondre relance [send]. */
@Composable
public fun UniversalComposerSpec.speaking(draft: ComposeLanguageDraft, send: () -> Unit): UniversalComposerSpec {
    val language by draft.state.collectAsStateWithLifecycle()
    return copy(
        languageCode = language.code,
        onPickLanguage = draft::pick,
        languageQuestion = language.question,
        onAnswerLanguage = { code ->
            draft.answer(code)
            send()
        },
        onDismissLanguageQuestion = draft::close,
    )
}
