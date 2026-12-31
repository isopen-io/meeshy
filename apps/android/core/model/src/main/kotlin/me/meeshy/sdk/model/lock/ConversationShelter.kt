package me.meeshy.sdk.model.lock

/**
 * Les chats mis à l'abri sur cet appareil, tels que le compte OUVERT les voit (#26785, miroir de `protectedConversationIds` /
 * `kernelConversationIds` d'iOS). Un chat protégé garde son propre code ; rangé dans le Kernel, il s'ouvre derrière le code
 * du Kernel et aucun autre écran ne le nomme.
 */
public data class ConversationShelter(
    val protectedIds: Set<String> = emptySet(),
    val kernelIds: Set<String> = emptySet(),
) {
    /** Hors de la liste ordinaire, archives comprises. */
    public fun isPutAway(conversationId: String): Boolean = conversationId in protectedIds || conversationId in kernelIds

    public fun isInKernel(conversationId: String): Boolean = conversationId in kernelIds

    /** Ce que les autres écrans peuvent nommer : tout, sauf ce qui est rangé dans le Kernel. */
    public fun <T> nameable(items: List<T>, id: (T) -> String?): List<T> =
        if (kernelIds.isEmpty()) items else items.filter { item -> id(item)?.let { it !in kernelIds } ?: false }

    public companion object {
        /**
         * Un Kernel absent ne garde rien : ce qu'il rangeait serait introuvable, donc redevient protégé. Un rangement sans
         * verrou ne compte pas : le chat serait caché sans code pour le rendre.
         */
        public fun of(locked: Set<String>, keptInKernel: Set<String>, hasKernel: Boolean): ConversationShelter {
            val inKernel = if (hasKernel) keptInKernel intersect locked else emptySet()
            return ConversationShelter(protectedIds = locked - inKernel, kernelIds = inKernel)
        }
    }
}
