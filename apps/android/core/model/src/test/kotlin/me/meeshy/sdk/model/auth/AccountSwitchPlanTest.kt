package me.meeshy.sdk.model.auth

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #21245 — changer de compte applique d'abord SON environnement, puis reprend sa session sans mot de passe. */
class AccountSwitchPlanTest {

    private val prod = ServerEnvironment.PRODUCTION.origin
    private val staging = ServerEnvironment.STAGING.origin

    private fun account(id: String, origin: String?) =
        SavedAccount(id = id, username = id, displayName = null, avatarUrl = null, lastActiveAtMillis = 1L, serverOrigin = origin)

    @Test
    fun `un compte garde de staging se reprend sans mot de passe depuis la production, apres changement de serveur`() {
        val plan = AccountSwitchPlan.of(account("s", staging), keepsASession = true, runningOrigin = prod)
        assertThat(plan).isEqualTo(AccountSwitchPlan.Resume(origin = staging, changesServer = true))
        assertThat(plan.asksPassword).isFalse()
    }

    @Test
    fun `un compte garde du meme environnement se reprend sans mot de passe`() {
        val plan = AccountSwitchPlan.of(account("p", prod), keepsASession = true, runningOrigin = prod)
        assertThat(plan).isEqualTo(AccountSwitchPlan.Resume(origin = prod, changesServer = false))
    }

    @Test
    fun `un compte sans session demande le mot de passe, sur le serveur de son environnement`() {
        val plan = AccountSwitchPlan.of(account("s", staging), keepsASession = false, runningOrigin = prod)
        assertThat(plan).isEqualTo(AccountSwitchPlan.Password(origin = staging, changesServer = true))
        assertThat(plan.asksPassword).isTrue()
    }

    @Test
    fun `un compte d'origine inconnue ne se reprend jamais sans mot de passe et ne change pas de serveur`() {
        val plan = AccountSwitchPlan.of(account("u", null), keepsASession = true, runningOrigin = prod)
        assertThat(plan).isEqualTo(AccountSwitchPlan.Password(origin = prod, changesServer = false))
    }

    @Test
    fun `l'origine compare sans la barre finale`() {
        val plan = AccountSwitchPlan.of(account("p", prod), keepsASession = true, runningOrigin = "$prod/")
        assertThat((plan as AccountSwitchPlan.Resume).changesServer).isFalse()
    }

    @Test
    fun `une fermeture en attente ne se rejoue que face a son origine`() {
        assertThat(SessionOriginGuard.mayReach(recordedOrigin = staging, currentOrigin = staging)).isTrue()
        assertThat(SessionOriginGuard.mayReach(recordedOrigin = staging, currentOrigin = prod)).isFalse()
        assertThat(SessionOriginGuard.mayReach(recordedOrigin = null, currentOrigin = prod)).isTrue()
    }
}
