package me.meeshy.sdk.model.lock

/**
 * Les chats mis à l'abri sur cet appareil, tels que le compte OUVERT les voit (#26785, miroir de `protectedConversationIds` /
 * `kernelConversationIds` d'iOS). Un chat protégé garde son propre code ; rangé dans le Kernel, il s'ouvre derrière le code
 * du Kernel et aucun autre écran ne le nomme.
 */
public data class ConversationShelter(
    val protectedIds: Set<String> = emptySet(),
    val kernelIds: Set<String> = emptySet(),
    /** Parmi [protectedIds], ceux que le Kernel d'un AUTRE compte de l'appareil range : ici, seul leur propre code les ouvre, et il reste. */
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
         * [keptInKernel] : ce que range le compte ouvert ; [keptByOthers] : ce que range au moins un autre. Un chat de groupe
         * est parfois des deux. Un Kernel absent ne garde rien : ce qu'il rangeait serait introuvable, donc redevient protégé.
         * Un rangement sans verrou ne compte pas : le chat serait caché sans code pour le rendre.
         */
        public fun of(
            locked: Set<String>,
            keptInKernel: Set<String>,
            hasKernel: Boolean,
            keptByOthers: Set<String> = emptySet(),
        ): ConversationShelter {
            val inKernel = if (hasKernel) keptInKernel intersect locked else emptySet()
            val protectedIds = locked - inKernel
            return ConversationShelter(protectedIds, kernelIds = inKernel, keptByOthersIds = keptByOthers intersect protectedIds)
        }
    }
}
