package me.meeshy.sdk.model.conversationlist

/**
 * Tirer la liste plusieurs fois de suite montre une entrée de plus à chaque fois (#26785, miroir iOS) : les archives, les
 * chats protégés, puis ceux du Kernel. Le premier tirage actualise aussi ; les suivants ne font que montrer, sans attendre
 * le réseau. Partir lire plus bas, ou laisser passer du temps, rompt la suite : le tirage d'après recommence au premier.
 * Quand un code est posé, les tirages passent des archives au Kernel et seul ce code montre les chats protégés.
 */
public data class ConversationPullReveal(
    private val pulls: Int = 0,
    private val offered: List<ConversationShelf> = emptyList(),
    /** Les chats protégés montrés par leur code : aucun tirage ne les montre ni ne les retire. */
    private val byCode: Boolean = false,
    private val lastPullMillis: Long? = null,
    private val hasLeftTheTop: Boolean = false,
) {
    /** [refreshes] : ce tirage doit aussi actualiser la liste. */
    public data class Pull(val reveal: ConversationPullReveal, val refreshes: Boolean)

    /** [offered] : les entrées que les tirages montrent ici, dans l'ordre. [open] : celle qu'on lit, qu'aucun tirage ne retire. */
    public fun pulled(nowMillis: Long, offered: List<ConversationShelf>, open: ConversationShelf? = null): Pull {
        val follows = !hasLeftTheTop && lastPullMillis != null && nowMillis - lastPullMillis in 0..PATIENCE_MILLIS
        val openPull = open?.let { offered.indexOf(it) + 1 }?.takeIf { it > 0 }
        val next = if (follows) minOf(pulls, offered.size) + 1 else 1
        val noted = copy(
            offered = offered,
            byCode = byCode || (open == ConversationShelf.PROTECTED && openPull == null),
            lastPullMillis = nowMillis,
            hasLeftTheTop = false,
        )
        if (next > offered.size) return Pull(noted, refreshes = true)
        return Pull(noted.copy(pulls = maxOf(next, openPull ?: 0)), refreshes = next == 1)
    }

    /** Le code des chats protégés vient d'être tapé. */
    public fun protectedCodeTyped(): ConversationPullReveal = copy(byCode = true)

    /** Refermés, ils redemandent leur code. Les autres entrées restent. */
    public fun hidingProtected(): ConversationPullReveal = copy(byCode = false).forgettingProtectedPull()

    /** Un code vient d'être posé : ce que les tirages avaient montré se retire, pas ce que le code a montré. */
    public fun forgettingProtectedPull(): ConversationPullReveal {
        val rank = offered.indexOf(ConversationShelf.PROTECTED)
        if (rank < 0) return this
        return copy(offered = offered - ConversationShelf.PROTECTED, pulls = if (pulls > rank) pulls - 1 else pulls)
    }

    /** [depthDp] : ce qui a défilé depuis le haut de la liste. */
    public fun scrolledTo(depthDp: Float): ConversationPullReveal =
        if (hasLeftTheTop || pulls == 0 || depthDp <= DEPARTURE_DP) this else copy(hasLeftTheTop = true)

    public fun shows(shelf: ConversationShelf): Boolean =
        shelf in offered.take(pulls) || (byCode && shelf == ConversationShelf.PROTECTED)

    public val shown: List<ConversationShelf> get() = ConversationShelf.entries.filter(::shows)

    public companion object {
        /** Au-delà, deux tirages ne se suivent plus. */
        public const val PATIENCE_MILLIS: Long = 30_000

        /** Au-delà, le haut de la liste est quitté. */
        public const val DEPARTURE_DP: Float = 120f

        /** Ce que les tirages montrent ici. */
        public fun offered(asksCode: Boolean, offersKernel: Boolean): List<ConversationShelf> = ConversationShelf.entries.filter {
            when (it) {
                ConversationShelf.ARCHIVES -> true
                ConversationShelf.PROTECTED -> !asksCode
                ConversationShelf.KERNEL -> offersKernel
            }
        }
    }
}
