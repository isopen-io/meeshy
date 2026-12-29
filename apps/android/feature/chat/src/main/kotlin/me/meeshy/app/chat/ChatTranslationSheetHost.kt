package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import me.meeshy.ui.component.kit.MeeshyTranslationSheetActions
import me.meeshy.ui.component.kit.MeeshyTranslationSheetHost

/**
 * La feuille de traduction d'un message (#26314), la même que pour tout contenu. Choisir une langue qui est là la montre ;
 * une langue qui manque se demande et la feuille reste ouverte.
 */
@Composable
internal fun ChatTranslationSheetHost(state: ChatUiState, actions: ChatHostActions) {
    val messageId = state.translationSheetMessageId
    val transcriptions = LocalChatTranscriptionRequests.current
    val untranscribed = remember(messageId, state.messages) {
        state.messages.firstOrNull { it.messageId == messageId }?.audios.orEmpty().filter { it.transcriptionText == null && !it.isProtected }
    }
    val sheetActions = remember(messageId, state.translationSheet, actions, transcriptions, untranscribed) {
        val id = messageId.orEmpty()
        MeeshyTranslationSheetActions(
            display = { language ->
                actions.showLanguage(id, language)
                actions.closeTranslationSheet()
            },
            request = { language -> actions.showLanguage(id, language) },
            transcribe = transcriptions?.takeIf { untranscribed.isNotEmpty() }?.let { requests ->
                { untranscribed.forEach { requests.request(id, it) } }
            },
            changeSetting = actions.changeTranslationSetting,
            report = actions.incorrectTranslationReport(id)?.let { report ->
                {
                    report()
                    actions.closeTranslationSheet()
                }
            },
        )
    }
    MeeshyTranslationSheetHost(
        isOpen = messageId != null && state.translationSheet != null,
        law = state.translationSheet,
        actions = sheetActions,
        onDismissRequest = actions.closeTranslationSheet,
    )
}
