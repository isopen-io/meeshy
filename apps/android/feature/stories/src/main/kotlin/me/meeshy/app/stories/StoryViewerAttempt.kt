package me.meeshy.app.stories

import kotlinx.coroutines.CancellationException

/** Une lecture du lecteur qui échoue (cache illisible, réseau, projection) vaut « rien en main » ; l'annulation passe. */
internal inline fun <T> attempt(block: () -> T?): T? =
    try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }
