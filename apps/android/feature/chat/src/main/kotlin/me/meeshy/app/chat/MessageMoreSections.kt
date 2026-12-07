package me.meeshy.app.chat

import androidx.annotation.StringRes
import me.meeshy.feature.chat.R

/** Une section non vide de « Plus… » et ses actions, dans l'ordre du menu. */
internal data class MessageMoreSection(val kind: Kind, val actions: List<MessageAction>) {
    enum class Kind(@StringRes val title: Int) {
        ACTIONS(R.string.message_more_section_actions),
        INFO(R.string.message_more_section_info),
        MODERATION(R.string.message_more_section_moderation),
    }
}

/**
 * « Plus… » range le menu complet en trois sections, comme `MessageMoreSheet` (iOS `MessageActionResolver.moreSections`,
 * #22593) : ce qu'on FAIT, ce qu'on EXPLORE (langue, transcription, réactions, vues, sentiment, historique), puis la
 * modération. Elle range la liste déjà jugée par [MessageActionMenu] : rien n'y est fabriqué, rien n'est perdu.
 */
internal object MessageMoreSections {
    private val INFO: Set<MessageAction> = setOf(
        MessageAction.ShowOriginal,
        MessageAction.ShowTranslation,
        MessageAction.ExploreLanguages,
        MessageAction.Translate,
        MessageAction.PollResults,
        MessageAction.Transcription,
        MessageAction.Reactions,
        MessageAction.Views,
        MessageAction.Sentiment,
        MessageAction.History,
        MessageAction.Map,
    )

    private val MODERATION: Set<MessageAction> = setOf(MessageAction.Report)

    fun of(offered: List<MessageAction>): List<MessageMoreSection> = MessageMoreSection.Kind.entries
        .map { kind -> MessageMoreSection(kind, offered.filter { kindOf(it) == kind }) }
        .filter { it.actions.isNotEmpty() }

    private fun kindOf(action: MessageAction): MessageMoreSection.Kind = when (action) {
        in MODERATION -> MessageMoreSection.Kind.MODERATION
        in INFO -> MessageMoreSection.Kind.INFO
        else -> MessageMoreSection.Kind.ACTIONS
    }
}
