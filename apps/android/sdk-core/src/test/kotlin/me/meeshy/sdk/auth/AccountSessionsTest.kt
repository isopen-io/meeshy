package me.meeshy.sdk.auth

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.AuthSession
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.auth.AccountSwitchPlan
import me.meeshy.sdk.model.auth.SessionOrigin
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.ServerEnvironment
import me.meeshy.sdk.net.AccountTokens
import me.meeshy.sdk.net.InMemoryServerEnvironmentStore
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.sync.SyncSeqTracker
import org.junit.Test

/**
 * #21245 — un compte enregistré retient son environnement : on passe de la production au staging puis à un autre compte
 * de production sans aucune saisie ; sept sessions de production gardées au plus, le staging n'étant pas compté.
 */
class AccountSessionsTest {

    private val prod = ServerEnvironment.PRODUCTION.origin
    private val staging = ServerEnvironment.STAGING.origin

    private class Device(
        val tokens: InMemoryTokenStore = InMemoryTokenStore(),
        val accounts: InMemorySavedAccountsStore = InMemorySavedAccountsStore(),
        val environment: InMemoryServerEnvironmentStore = InMemoryServerEnvironmentStore(),
        val api: AuthApi = mockk<AuthApi>().also { coEvery { it.logout(any(), any()) } returns ApiResponse(success = true) },
        val unwakeable: Set<String> = emptySet(),
    ) {
        /** Le coffre de l'appareil ; un compte de [unwakeable] voit son réveil échouer (coffre illisible, course). */
        val vault: TokenStore = object : TokenStore by tokens {
            override fun activate(userId: String): Boolean = userId !in unwakeable && tokens.activate(userId)
        }
    }

    private object NoTeardown : SessionTeardown {
        override suspend fun wipe() = Unit
    }

    private object Silent : ServerLogoutLog {
        override fun info(message: String) = Unit
        override fun warn(message: String) = Unit
        override fun error(message: String) = Unit
    }

    /** Le processus qui démarre sur l'environnement persisté, comme `NetworkModule.providesMeeshyConfig`. */
    private fun TestScope.process(device: Device): AccountSessions = running(device).second

    private fun TestScope.running(device: Device): Pair<AuthRepository, AccountSessions> {
        val config = if (device.environment.selectedEnvironment == ServerEnvironment.STAGING) MeeshyConfig.STAGING else MeeshyConfig()
        val logout = ServerLogout(device.api, object : ServerLogoutScheduler {
            override fun schedule(jwt: String?, sessionToken: String?) = Unit
        }, Silent, backgroundScope)
        val auth = AuthRepository(
            device.api, device.vault, SessionRepository(device.api, device.vault), NoTeardown, SyncSeqTracker(),
            serverLogout = logout,
        )
        return auth to AccountSessions(auth, device.accounts, device.environment, config) { 1_000L }
    }

    private fun account(id: String, origin: String?, at: Long = 1L, keeps: Boolean = true) =
        SavedAccount(id = id, username = id, displayName = null, avatarUrl = null, lastActiveAtMillis = at, keepsSession = keeps, serverOrigin = origin)

    private fun Device.keep(account: SavedAccount) {
        accounts.upsert(account)
        tokens.keepDormant(account.id, AccountTokens("jwt-${account.id}", "s-${account.id}"))
    }

    private fun Device.open(id: String) {
        tokens.userId = id
        tokens.jwt = "jwt-$id"
        tokens.sessionToken = "s-$id"
    }

    @Test
    fun `production puis staging puis un autre compte de production, sans aucun mot de passe`() = runTest {
        val device = Device()
        device.accounts.upsert(account("p1", prod, at = 3L))
        device.open("p1")
        device.keep(account("s", staging, at = 2L))
        device.keep(account("p2", prod, at = 1L))

        val fromProduction = process(device)
        assertThat(fromProduction.plan(device.accounts.accounts.value.first { it.id == "s" }))
            .isEqualTo(AccountSwitchPlan.Resume(origin = staging, changesServer = true))
        assertThat(fromProduction.resume(device.accounts.accounts.value.first { it.id == "s" })).isEqualTo(AccountResume.RESUMED)

        assertThat(device.environment.selectedEnvironment).isEqualTo(ServerEnvironment.STAGING)
        assertThat(device.tokens.userId).isEqualTo("s")
        assertThat(device.tokens.jwt).isEqualTo("jwt-s")
        assertThat(device.tokens.tokensOf("p1")).isEqualTo(AccountTokens("jwt-p1", "s-p1"))

        val fromStaging = process(device)
        assertThat(fromStaging.resume(device.accounts.accounts.value.first { it.id == "p2" })).isEqualTo(AccountResume.RESUMED)

        assertThat(device.environment.selectedEnvironment).isEqualTo(ServerEnvironment.PRODUCTION)
        assertThat(device.tokens.jwt).isEqualTo("jwt-p2")
        assertThat(device.tokens.tokensOf("s")).isEqualTo(AccountTokens("jwt-s", "s-s"))
        coVerify(exactly = 0) { device.api.logout(any(), any()) }
    }

    @Test
    fun `un compte sans session gardee ne change rien et demande son mot de passe`() = runTest {
        val device = Device()
        device.accounts.upsert(account("p1", prod))
        device.open("p1")
        val stagingSignedOut = account("s", staging)
        device.accounts.upsert(stagingSignedOut)

        val sessions = process(device)

        assertThat(sessions.plan(stagingSignedOut).asksPassword).isTrue()
        assertThat(sessions.resume(stagingSignedOut)).isEqualTo(AccountResume.UNCHANGED)
        assertThat(device.environment.selectedEnvironment).isEqualTo(ServerEnvironment.PRODUCTION)
        assertThat(device.tokens.userId).isEqualTo("p1")
    }

    @Test
    fun `la huitieme connexion de production ferme la session gardee la moins recente, le compte reste enregistre`() = runTest {
        val device = Device()
        (1..7).forEach { device.keep(account("p$it", prod, at = it.toLong())) }
        device.open("new")

        process(device).recordOpened(MeeshyUser(id = "new", username = "new"), keepsSession = true, restored = false)
        runCurrent()

        assertThat(device.tokens.tokensOf("p1")).isNull()
        assertThat(device.tokens.tokensOf("p2")).isNotNull()
        assertThat(device.accounts.accounts.value.map { it.id }).contains("p1")
        assertThat(device.accounts.accounts.value.first { it.id == "new" }.serverOrigin).isEqualTo(prod)
        coVerify(exactly = 1) { device.api.logout("Bearer jwt-p1", "s-p1") }
    }

    @Test
    fun `le staging n'est pas compte et une connexion de staging ne ferme rien`() = runTest {
        val device = Device()
        (1..7).forEach { device.keep(account("p$it", prod, at = it.toLong())) }
        device.keep(account("s1", staging, at = 0L))
        device.environment.select(ServerEnvironment.STAGING)
        device.open("s2")

        process(device).recordOpened(MeeshyUser(id = "s2", username = "s2"), keepsSession = true, restored = false)
        runCurrent()

        assertThat(device.accounts.accounts.value.first { it.id == "s2" }.serverOrigin).isEqualTo(staging)
        assertThat((1..7).all { device.tokens.tokensOf("p$it") != null }).isTrue()
        assertThat(device.tokens.tokensOf("s1")).isNotNull()
        coVerify(exactly = 0) { device.api.logout(any(), any()) }
    }

    @Test
    fun `une session reprise ne ferme rien`() = runTest {
        val device = Device()
        (1..8).forEach { device.keep(account("p$it", prod, at = it.toLong())) }
        device.open("p9")

        process(device).recordOpened(MeeshyUser(id = "p9", username = "p9"), keepsSession = null, restored = true)
        runCurrent()

        assertThat((1..8).all { device.tokens.tokensOf("p$it") != null }).isTrue()
    }

    @Test
    fun `un compte d'origine inconnue n'est pas repris, aucun jeton ne part et rien ne change`() = runTest {
        val device = Device()
        device.accounts.upsert(account("p1", prod))
        device.open("p1")
        val unknown = account("u", origin = null)
        device.keep(unknown)

        val sessions = process(device)

        assertThat(sessions.plan(unknown).asksPassword).isTrue()
        assertThat(sessions.resume(unknown)).isEqualTo(AccountResume.UNCHANGED)
        runCurrent()
        assertThat(device.tokens.userId).isEqualTo("p1")
        assertThat(device.environment.selectedEnvironment).isEqualTo(ServerEnvironment.PRODUCTION)
        assertThat(device.tokens.tokensOf("u")).isEqualTo(AccountTokens("jwt-u", "s-u"))
        coVerify(exactly = 0) { device.api.logout(any(), any()) }
        coVerify(exactly = 0) { device.api.refresh(any()) }
    }

    @Test
    fun `une session ouverte hors du formulaire, inscription ou lien magique, enregistre son compte et compte dans les sept`() = runTest {
        val device = Device()
        (1..7).forEach { device.keep(account("p$it", prod, at = it.toLong())) }
        val (auth, sessions) = running(device)
        auth.adoptSession(AuthSession(MeeshyUser(id = "inscrit", username = "inscrit"), "jwt-inscrit", "s-inscrit"), SessionOrigin.REGISTRATION)

        sessions.recordActiveOpened()
        runCurrent()

        val inscrit = device.accounts.accounts.value.first { it.id == "inscrit" }
        assertThat(inscrit.serverOrigin).isEqualTo(prod)
        assertThat(inscrit.keepsSession).isTrue()
        assertThat(device.tokens.tokensOf("p1")).isNull()
        coVerify(exactly = 1) { device.api.logout("Bearer jwt-p1", "s-p1") }
    }

    @Test
    fun `une session d'invite n'enregistre aucun compte`() = runTest {
        val device = Device()
        device.tokens.sessionToken = "s-invite"

        process(device).recordActiveOpened()

        assertThat(device.accounts.accounts.value).isEmpty()
    }

    @Test
    fun `une reprise qui echoue rend la main au compte quitte, dans son environnement`() = runTest {
        val device = Device(unwakeable = setOf("s"))
        device.accounts.upsert(account("p1", prod, at = 3L))
        device.open("p1")
        device.keep(account("s", staging, at = 2L))

        val outcome = process(device).resume(device.accounts.accounts.value.first { it.id == "s" })

        assertThat(outcome).isEqualTo(AccountResume.RETURNED)
        assertThat(outcome.relaunches).isTrue()
        assertThat(device.tokens.userId).isEqualTo("p1")
        assertThat(device.tokens.jwt).isEqualTo("jwt-p1")
        assertThat(device.tokens.tokensOf("s")).isEqualTo(AccountTokens("jwt-s", "s-s"))
        assertThat(device.environment.selectedEnvironment).isEqualTo(ServerEnvironment.PRODUCTION)
    }

    @Test
    fun `une reprise qui echoue sans compte a reveiller presente la connexion`() = runTest {
        val device = Device(unwakeable = setOf("s"))
        device.accounts.upsert(account("p1", prod, at = 3L, keeps = false))
        device.open("p1")
        device.keep(account("s", staging, at = 2L))

        val outcome = process(device).resume(device.accounts.accounts.value.first { it.id == "s" })
        runCurrent()

        assertThat(outcome).isEqualTo(AccountResume.SIGNED_OUT)
        assertThat(outcome.relaunches).isFalse()
        assertThat(device.tokens.isAuthenticated).isFalse()
        assertThat(device.environment.selectedEnvironment).isEqualTo(ServerEnvironment.PRODUCTION)
    }
}
