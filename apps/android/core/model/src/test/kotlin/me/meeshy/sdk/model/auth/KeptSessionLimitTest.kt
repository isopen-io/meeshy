package me.meeshy.sdk.model.auth

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #21245 — sept sessions de production gardées au plus par appareil ; le staging n'est pas compté. */
class KeptSessionLimitTest {

    private val prod = ServerEnvironment.PRODUCTION.origin
    private val staging = ServerEnvironment.STAGING.origin

    private fun account(id: String, at: Long, origin: String? = prod) =
        SavedAccount(id = id, username = id, displayName = null, avatarUrl = null, lastActiveAtMillis = at, serverOrigin = origin)

    private fun sevenKeptProduction() = (1..7).map { account("p$it", at = it.toLong()) }

    @Test
    fun `la huitieme connexion de production ferme la session gardee la moins recemment utilisee`() {
        val accounts = sevenKeptProduction() + account("new", at = 100L)
        assertThat(KeptSessionLimit.evictions(accounts, incomingId = "new", isKept = { true })).containsExactly("p1")
    }

    @Test
    fun `sept sessions de production tiennent sans fermeture`() {
        val accounts = sevenKeptProduction().drop(1) + account("new", at = 100L)
        assertThat(KeptSessionLimit.evictions(accounts, incomingId = "new", isKept = { true })).isEmpty()
    }

    @Test
    fun `le staging n'entre pas dans le compte`() {
        val accounts = sevenKeptProduction().drop(1) + account("s1", at = 0L, origin = staging) + account("new", at = 100L)
        assertThat(KeptSessionLimit.evictions(accounts, incomingId = "new", isKept = { true })).isEmpty()
    }

    @Test
    fun `une connexion de staging ne ferme aucune session de production`() {
        val accounts = sevenKeptProduction() + account("p8", at = 8L) + account("s", at = 100L, origin = staging)
        assertThat(KeptSessionLimit.evictions(accounts, incomingId = "s", isKept = { true })).isEmpty()
    }

    @Test
    fun `un compte sans session gardee n'est pas compte, et le compte qui arrive n'est jamais ferme`() {
        val accounts = sevenKeptProduction() + account("signedOut", at = 0L) + account("new", at = 0L)
        val evicted = KeptSessionLimit.evictions(accounts, incomingId = "new", isKept = { it != "signedOut" })
        assertThat(evicted).containsExactly("p1")
        assertThat(evicted).doesNotContain("new")
    }

    @Test
    fun `un compte d'origine inconnue n'entre pas dans le compte`() {
        val accounts = sevenKeptProduction().drop(1) + account("unknown", at = 0L, origin = null) + account("new", at = 100L)
        assertThat(KeptSessionLimit.evictions(accounts, incomingId = "new", isKept = { true })).isEmpty()
    }
}
