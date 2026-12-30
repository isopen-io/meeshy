package me.meeshy.sdk.lock

import dagger.Lazy
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.session.SessionRepository

/** Le compte ouvert sur l'appareil : les codes y sont communs à tous, un chat rangé dans le Kernel est à qui l'a rangé. */
interface OpenAccount {
    /** `null` : personne n'est connecté, ou la session n'est pas encore relue. */
    val id: String?

    val ids: Flow<String?>
}

/** La session n'est demandée qu'à la première lecture : la porte des verrous se construit avant elle. */
class SessionOpenAccount @Inject constructor(private val session: Lazy<SessionRepository>) : OpenAccount {
    override val id: String? get() = session.get().currentUserId

    override val ids: Flow<String?>
        get() = flow { emitAll(session.get().currentUser) }.map { it?.id }.distinctUntilChanged()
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
