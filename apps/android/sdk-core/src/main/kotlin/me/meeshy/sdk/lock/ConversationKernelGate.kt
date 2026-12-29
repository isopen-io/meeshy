package me.meeshy.sdk.lock

import kotlinx.coroutines.flow.StateFlow

/** Le Kernel peut-il recevoir un chat maintenant ? */
enum class KernelReadiness {
    READY,

    /** Il n'existe pas encore, ou se ferme : son écran s'ouvre d'abord. */
    NEEDS_KERNEL,

    /** Le serveur ne dit rien : rien ne se range à l'aveugle. */
    UNKNOWN,
}

/** Ce que la liste a besoin de savoir du Kernel, sans le connaître (#26785, miroir de `ConversationKernelMove` d'iOS). */
interface ConversationKernelGate {

    /** Compte inscrit, serveur qui sert le Kernel, application qui sait l'ouvrir. Une panne n'y change rien. */
    val isOffered: StateFlow<Boolean>

    /** Redemande au serveur, en silence, s'il sert le Kernel. */
    suspend fun revalidate()

    suspend fun readiness(): KernelReadiness
}
