package me.meeshy.sdk.post

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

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

    private val state = MutableStateFlow<Map<String, Boolean>>(emptyMap())
    val written: StateFlow<Map<String, Boolean>> = state.asStateFlow()

    fun isAllowed(postId: String, served: Boolean): Boolean = state.value[postId] ?: served

    /** `false` quand l'écriture a été refusée : l'hôte le dit. */
    suspend fun set(postId: String, allowed: Boolean): Boolean {
        val before = state.value[postId]
        remember(postId, allowed)
        val applied = writer.write(postId, allowed)
        remember(postId, applied ?: before)
        return applied != null
    }

    private fun remember(postId: String, value: Boolean?) {
        state.update { if (value == null) it - postId else it + (postId to value) }
    }
}
