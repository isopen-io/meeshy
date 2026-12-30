package me.meeshy.sdk.lock

import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.session.PerAccountCache

/**
 * Un chat protégé rangé dans le Kernel, ouvert de là, ou rendu à la liste (#26785, miroir de `ConversationLockManager`
 * d'iOS). Le Kernel vient de demander son code : le chat s'ouvre sans le sien, pour UNE ouverture. La session finie, plus
 * rien de ce qu'il a ouvert ne l'est.
 */
@Singleton
class KernelConversations @Inject constructor(
    private val locks: ConversationLockStore,
    private val session: ConversationUnlockSessionStore,
) : PerAccountCache {
    private val passes: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /** Un code déjà accepté ne l'ouvre plus : seul le Kernel l'ouvre désormais. */
    fun moveIn(conversationId: String): Boolean {
        if (!locks.moveToKernel(conversationId)) return false
        revoke(conversationId)
        return true
    }

    /** Il redevient protégé : son code se redemande. */
    fun takeOut(conversationId: String) {
        revoke(conversationId)
        locks.removeFromKernel(conversationId)
    }

    /** Le Kernel du compte ouvert n'existe plus. */
    fun release() {
        locks.shelter.kernelIds.forEach(::revoke)
        locks.releaseKernelConversations()
    }

    /** `false` : ce chat n'est pas rangé dans le Kernel, rien ne s'ouvre sans son code. */
    fun admit(conversationId: String): Boolean {
        if (!locks.shelterFor(listOf(conversationId)).isInKernel(conversationId)) return false
        passes += conversationId
        session.unlock(conversationId)
        return true
    }

    /** Le chat est refermé : ce que le Kernel avait ouvert ne vaut plus. Un code tapé, lui, vaut pour la session. */
    fun closed(conversationId: String) {
        if (conversationId in passes) revoke(conversationId)
    }

    override suspend fun clear() = passes.toList().forEach(::revoke)

    private fun revoke(conversationId: String) {
        passes -= conversationId
        session.revoke(conversationId)
    }
}
