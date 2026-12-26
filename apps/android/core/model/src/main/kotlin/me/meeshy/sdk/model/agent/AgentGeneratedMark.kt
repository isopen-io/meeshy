package me.meeshy.sdk.model.agent

import me.meeshy.sdk.model.MessageSourceKind

/**
 * « Généré par IA » (#24282, décision du porteur du 2026-12-17) : posée au-dessus de tout message écrit par une
 * intelligence artificielle, les anciens compris, dans les trois modes de lecture. Elle dit QUOI, jamais qui.
 */
object AgentGeneratedMark {
    fun applies(source: MessageSourceKind, isDeleted: Boolean): Boolean = source == MessageSourceKind.Agent && !isDeleted
}
