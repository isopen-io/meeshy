package me.meeshy.sdk.lifecycle

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine

/**
 * Une lecture demandée avant que le compte ne soit connu — l'identité se restaure en arrière-plan, le retour au premier plan
 * ne l'attend pas (#26647). [await] la note, [run] la fait UNE fois dès qu'un compte inscrit est publié ; rien d'attendu,
 * rien de lu : un processus réveillé par un push ne demande rien.
 */
internal class AccountAwaitedRead(private val accounts: Flow<String?>) {
    private val awaited = MutableStateFlow(false)

    fun await() {
        awaited.value = true
    }

    suspend fun run(read: suspend () -> Unit) {
        combine(accounts, awaited) { account, isAwaited -> account != null && isAwaited }
            .collect { due -> if (due && awaited.compareAndSet(expect = true, update = false)) read() }
    }
}
