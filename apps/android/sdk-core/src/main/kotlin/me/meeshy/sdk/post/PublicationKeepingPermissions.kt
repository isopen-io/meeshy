package me.meeshy.sdk.post

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Écrit la permission et rend l'état que la passerelle a gardé ; `null` : refusé, ou injoignable. */
fun interface KeepingPermissionWriting {
    suspend fun write(postId: String, allowed: Boolean): Boolean?
}

/**
 * **La permission de garder le rendu d'une publication** (#22821, miroir de `KeepingPermission.shared` d'iOS) : ce que
 * l'auteur vient d'écrire, en attendant que la publication resservie le porte. Le geste est OPTIMISTE ; l'état ÉCRIT par la
 * passerelle fait foi, un refus remet celui d'avant.
 */
@Singleton
class PublicationKeepingPermissions @Inject constructor(private val writer: KeepingPermissionWriting) {

    /** L'écriture vit avec l'application : l'écran qui l'a demandée peut se fermer ou se recréer sans la couper. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

    private val state = MutableStateFlow<Map<String, Boolean>>(emptyMap())
    val written: StateFlow<Map<String, Boolean>> = state.asStateFlow()

    fun isAllowed(postId: String, served: Boolean): Boolean = state.value[postId] ?: served

    /** Les gestes d'une publication : le dernier seul compte, et ils partent l'un après l'autre. */
    private class Gestures {
        val turn = Mutex()
        val last = AtomicInteger(0)

        /** Le dernier état que la passerelle a écrit : ce qu'un refus remet. */
        @Volatile
        var confirmed: Boolean? = null
    }

    private val gestures = ConcurrentHashMap<String, Gestures>()

    /**
     * `false` quand l'écriture a été refusée : l'hôte le dit. Un geste que le suivant a remplacé ne touche plus à l'état
     * affiché et ne dit rien : la réponse la plus ancienne ne gagne jamais. L'hôte annulé n'annule que son attente : la
     * réponse arrive quand même, et l'état affiché reste celui de la passerelle.
     */
    suspend fun set(postId: String, allowed: Boolean): Boolean {
        val mine = gestures.getOrPut(postId) { Gestures() }
        val rank = mine.last.incrementAndGet()
        remember(postId, allowed)
        return scope.async { write(postId, allowed, mine, rank) }.await()
    }

    private suspend fun write(postId: String, allowed: Boolean, mine: Gestures, rank: Int): Boolean = mine.turn.withLock {
        if (mine.last.get() != rank) return@withLock true
        val applied = writer.write(postId, allowed)
        if (applied != null) mine.confirmed = applied
        if (mine.last.get() != rank) return@withLock true
        remember(postId, mine.confirmed)
        applied != null
    }

    private fun remember(postId: String, value: Boolean?) {
        state.update { if (value == null) it - postId else it + (postId to value) }
    }
}
