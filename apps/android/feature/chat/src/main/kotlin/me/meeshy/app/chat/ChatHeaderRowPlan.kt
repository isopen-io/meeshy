package me.meeshy.app.chat

/**
 * Où se pose le sablier dans la rangée repliée (#26334), et ce qui reste à la zone libre : à côté du retour s'il y tient,
 * dessous sinon. Il ne prend sa place qu'à la zone libre, jamais aux actions ni à l'avatar.
 */
internal data class ChatHeaderRowPlan(val lifetimeBeside: Boolean, val freeWidth: Int) {

    companion object {
        fun of(width: Int, gap: Int, back: Int, actions: Int, avatar: Int, lifetime: Int?): ChatHeaderRowPlan {
            val free = (width - back - actions - avatar - 3 * gap).coerceAtLeast(0)
            val taken = lifetime?.let { it + gap }?.takeIf { it <= free }
            return ChatHeaderRowPlan(lifetimeBeside = taken != null, freeWidth = free - (taken ?: 0))
        }
    }
}
