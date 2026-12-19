package me.meeshy.sdk.model.auth

/**
 * Combien de sessions de PRODUCTION un appareil garde ouvertes (#21245, miroir de `KeptSessionLimit` iOS).
 *
 * Les comptes enregistrés sont illimités ; seules les sessions qui se reprennent sans mot de passe sont comptées, et
 * seulement en production — le staging est un banc d'essai, il n'entre pas dans le compte. Au-delà de la limite, la
 * session gardée la moins récemment utilisée se ferme : son compte reste listé, sa reprise demandera le mot de passe.
 */
object KeptSessionLimit {
    const val PRODUCTION: Int = 7

    /** Les comptes dont la session doit se fermer pour que [incomingId], qui vient de se connecter, tienne. Jamais lui. */
    fun evictions(
        accounts: List<SavedAccount>,
        incomingId: String,
        isKept: (String) -> Boolean,
        limit: Int = PRODUCTION,
    ): List<String> {
        val incoming = SavedAccounts.find(accounts, incomingId) ?: return emptyList()
        if (!incoming.isProduction) return emptyList()
        val others = SavedAccounts.sorted(accounts.filter { it.id != incomingId && it.isProduction && isKept(it.id) })
        return others.drop((limit - 1).coerceAtLeast(0)).map { it.id }
    }
}
