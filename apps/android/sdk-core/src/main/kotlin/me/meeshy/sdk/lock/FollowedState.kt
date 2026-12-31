package me.meeshy.sdk.lock

import kotlinx.coroutines.ExperimentalForInheritanceCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.FlowCollector
import kotlinx.coroutines.flow.StateFlow

/**
 * Un état dérivé : [value] se relit à chaque lecture, donc ne retarde jamais d'une bascule de compte, là où un `stateIn` rendrait
 * encore, le temps d'un tour, l'état du compte précédent.
 */
@OptIn(ExperimentalForInheritanceCoroutinesApi::class)
internal class FollowedState<T>(private val now: () -> T, private val changes: Flow<T>) : StateFlow<T> {
    override val value: T get() = now()
    override val replayCache: List<T> get() = listOf(value)

    override suspend fun collect(collector: FlowCollector<T>): Nothing {
        changes.collect(collector)
        awaitCancellation()
    }
}
