package me.meeshy.sdk.session

import timber.log.Timber

/** Le mot laissé au journal quand une session n'a pas pu être fermée côté serveur : aucun jeton n'y entre, par construction. */
internal object SessionRevocationLog {
    fun vaultSessionLeftOpen(gatewayAnswered: Boolean) {
        Timber.w("Session non révoquée (%s) : elle s'éteindra seule en 15 min", if (gatewayAnswered) "refusée" else "sans réponse")
    }
}
