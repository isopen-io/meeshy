package me.meeshy.sdk.model.lock

/**
 * Les chats mis à l'abri sur cet appareil, tels que le compte OUVERT les voit (#26785, miroir de `protectedConversationIds` /
 * `kernelConversationIds` d'iOS). Un chat protégé garde son propre code ; rangé dans le Kernel, il s'ouvre derrière le code
 * du Kernel et aucun autre écran ne le nomme.
 */
public data class ConversationShelter(
    val protectedIds: Set<String> = emptySet(),
    val kernelIds: Set<String> = emptySet(),
    /** Parmi [protectedIds], ceux que le Kernel d'un AUTRE compte de l'appareil range : ici, seul leur propre code les ouvre. */
    val keptByOthersIds: Set<String> = emptySet(),
) {
    /** Hors de la liste ordinaire, archives comprises. */
    public fun isPutAway(conversationId: String): Boolean = conversationId in protectedIds || conversationId in kernelIds

    public fun isInKernel(conversationId: String): Boolean = conversationId in kernelIds

    /** Ce que « Déverrouiller tout » déverrouille : aucun chat rangé, quel que soit le compte qui l'a rangé. */
    public val liftableIds: Set<String> get() = protectedIds - keptByOthersIds

    /** Ce que les autres écrans peuvent nommer : tout, sauf ce qui est rangé dans le Kernel. */
    public fun <T> nameable(items: List<T>, id: (T) -> String?): List<T> =
        if (kernelIds.isEmpty()) items else items.filter { item -> id(item)?.let { it !in kernelIds } ?: false }

    public companion object {
        /**
         * Un Kernel absent ne garde rien : ce qu'il rangeait serait introuvable, donc redevient protégé. Un rangement sans
         * verrou ne compte pas : le chat serait caché sans code pour le rendre. Un chat de [keptByOthers] ne passe pas par
         * le Kernel ouvert ici, qui ne pourrait pas l'ouvrir.
         */
        public fun of(
            locked: Set<String>,
            keptInKernel: Set<String>,
            hasKernel: Boolean,
            keptByOthers: Set<String> = emptySet(),
        ): ConversationShelter {
            val others = keptByOthers intersect locked
            val inKernel = if (hasKernel) (keptInKernel intersect locked) - others else emptySet()
            return ConversationShelter(protectedIds = locked - inKernel, kernelIds = inKernel, keptByOthersIds = others)
        }
    }
}
