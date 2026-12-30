package me.meeshy.sdk.lock

import dagger.Lazy
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.session.SessionRepository

/** Le compte ouvert sur l'appareil : les codes y sont communs à tous, un chat rangé dans le Kernel est à qui l'a rangé. */
interface OpenAccount {
    /** `null` : personne n'est connecté. */
    val id: String?

    val ids: Flow<String?>
}

/**
 * La session n'est demandée qu'à la première lecture : la porte des verrous se construit avant elle. Relancée hors ligne, l'app
 * peut ne pas avoir encore de profil : le compte se lit alors là où la session le pose, avec ses jetons (#20761).
 */
class SessionOpenAccount @Inject constructor(
    private val session: Lazy<SessionRepository>,
    private val tokens: Lazy<TokenStore>,
) : OpenAccount {
    override val id: String? get() = opened(session.get().currentUserId)

    override val ids: Flow<String?>
        get() = flow { emitAll(session.get().currentUser) }.map { opened(it?.id) }.distinctUntilChanged()

    private fun opened(profileId: String?): String? = profileId ?: tokens.get().userId?.takeIf { it.isNotBlank() }
}

/** Volatile, pour les témoins et les aperçus. */
class InMemoryOpenAccount(initial: String? = null) : OpenAccount {
    private val state = MutableStateFlow(initial)

    override var id: String?
        get() = state.value
        set(value) {
            state.value = value
        }

    override val ids: Flow<String?> get() = state
}
