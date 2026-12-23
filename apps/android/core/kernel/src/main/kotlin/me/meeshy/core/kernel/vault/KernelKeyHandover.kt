package me.meeshy.core.kernel.vault

import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.withContext

/** Rend ce que [open] ouvre sur [context]. Si l'appelant s'annule avant de l'avoir reçu, [erase] l'efface. */
internal suspend fun <T : Any> handOver(context: CoroutineContext, erase: (T) -> Unit, open: () -> T): T {
    val opened = AtomicReference<T?>(null)
    var delivered = false
    try {
        return withContext(context) { open().also(opened::set) }.also { delivered = true }
    } finally {
        if (!delivered) opened.get()?.let(erase)
    }
}
