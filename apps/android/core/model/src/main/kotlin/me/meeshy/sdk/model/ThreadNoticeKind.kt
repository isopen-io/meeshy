package me.meeshy.sdk.model

/**
 * Ce que le fil dit de la conversation elle-même (#26333) : la trace d'un regard (#26335), la durée de vie réglée (#26334)
 * ou le fond commun changé (#26356). Ces lignes ont l'allure d'une arrivée, dans tous les affichages ; miroir de
 * `ThreadNotice` (iOS).
 */
enum class ThreadNoticeKind(val isTrace: Boolean = false) {
    PEEK(isTrace = true),
    SCREENSHOT(isTrace = true),
    RECORDING(isTrace = true),
    LIFETIME,
    BACKGROUND,
    ;

    companion object {
        /** `null` pour tout autre message, et pour une métadonnée qui ne se lit pas : la ligne garde alors son `content`. */
        fun of(message: ApiMessage): ThreadNoticeKind? {
            if (!message.isSystemMessage) return null
            return message.conversationTrace?.let { of(it.action) } ?: message.settingNotice?.let(::of)
        }

        private fun of(action: ConversationTraceMetadata.Action): ThreadNoticeKind = when (action) {
            ConversationTraceMetadata.Action.PEEK -> PEEK
            ConversationTraceMetadata.Action.SCREENSHOT -> SCREENSHOT
            ConversationTraceMetadata.Action.RECORDING -> RECORDING
        }

        private fun of(notice: ConversationSettingNotice): ThreadNoticeKind = when (notice) {
            is ConversationSettingNotice.Lifetime -> LIFETIME
            is ConversationSettingNotice.Background -> BACKGROUND
        }
    }
}
