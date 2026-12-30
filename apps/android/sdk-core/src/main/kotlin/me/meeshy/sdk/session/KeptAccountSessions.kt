package me.meeshy.sdk.session

import javax.inject.Inject
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.net.TokenStore

/**
 * Les comptes dont CET appareil garde la session, actif ou endormis, relus au moment où on le demande ; `null` quand le coffre
 * à jetons ne se lit pas, ce qui n'est pas « aucun ».
 */
public fun interface KeptAccountSessions {
    public fun ids(): Set<String>?
}

/**
 * Le coffre à jetons fait foi : un compte enregistré sans jetons, ou que le sélecteur ne rouvre pas
 * ([me.meeshy.sdk.model.auth.SavedAccount.reopensWithoutPassword]), redemande son mot de passe : il ne garde rien. Le compte
 * actif compte même avant d'être enregistré.
 */
public class DeviceKeptAccountSessions @Inject constructor(
    private val tokenStore: TokenStore,
    private val savedAccounts: SavedAccountsStore,
) : KeptAccountSessions {
    override fun ids(): Set<String>? =
        tokenStore.knownAccountsWithTokens(
            savedAccounts.accounts.value.filter { it.reopensWithoutPassword }.map { it.id } + listOfNotNull(tokenStore.userId),
        )
}
