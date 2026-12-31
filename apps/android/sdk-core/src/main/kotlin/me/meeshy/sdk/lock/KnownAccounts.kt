package me.meeshy.sdk.lock

import javax.inject.Inject
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.net.TokenStore

/** Les comptes enregistrés sur l'appareil, relus à chaque demande ; `null` : on ne sait pas, ce qui n'est pas « aucun ». */
public fun interface KnownAccounts {
    public fun ids(): Set<String>?
}

/** Une liste abîmée, ou un coffre à jetons muet (qui aurait dit quel compte est ouvert), ne nomme pas tous les comptes. */
public class DeviceKnownAccounts @Inject constructor(
    private val tokenStore: TokenStore,
    private val savedAccounts: SavedAccountsStore,
) : KnownAccounts {
    override fun ids(): Set<String>? =
        if (!savedAccounts.isReadable || tokenStore.knownAccountsWithTokens(emptyList()) == null) null
        else savedAccounts.accounts.value.mapTo(mutableSetOf()) { it.id }
}
