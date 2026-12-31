package me.meeshy.sdk.lock

import dagger.Lazy
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.session.SessionRepository

/** Le compte ouvert sur l'appareil : c'est à lui que sont les codes de chats qu'on lit et qu'on pose (#20764). */
interface OpenAccount {
    /** `null` : personne n'est connecté, ou un invité, qui n'a pas de compte. */
    val id: String?

    val ids: Flow<String?>
}

/**
 * La session n'est demandée qu'à la première lecture : la porte des verrous se construit avant elle. Relancée hors ligne, l'app
 * peut ne pas avoir encore de profil : le compte se lit alors là où la session le pose, avec ses jetons (#20761). Un invité n'a
 * qu'un jeton de session : sans jeton de compte, ce qui reste écrit d'un compte passé n'ouvre pas ses codes.
 */
class SessionOpenAccount @Inject constructor(
    private val session: Lazy<SessionRepository>,
    private val tokens: Lazy<TokenStore>,
) : OpenAccount {
    override val id: String? get() = opened(session.get().currentUser.value)

    override val ids: Flow<String?>
        get() = flow { emitAll(session.get().currentUser) }.map(::opened).distinctUntilChanged()

    private fun opened(profile: MeeshyUser?): String? = when {
        profile == null -> tokens.get().takeIf { it.jwt != null }?.userId?.takeIf(String::isNotBlank)
        profile.isAnonymous == true -> null
        else -> profile.id
    }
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
