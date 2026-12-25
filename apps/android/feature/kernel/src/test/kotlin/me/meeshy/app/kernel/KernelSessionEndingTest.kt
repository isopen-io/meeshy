package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelOpenVaults
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.SessionEndingHooks
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.sync.SyncSeqTracker
import org.junit.After
import org.junit.Test

/** #23870, #24619 — quitter le compte referme chaque Kernel et le révoque sous son jeton, AVANT que ce jeton ne parte. */
class KernelSessionEndingTest {

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val store: TokenStore = InMemoryTokenStore(jwt = "jwt-a", sessionToken = "sess-a")
    private val openVaults = KernelOpenVaults()

    @After
    fun tearDown() {
        appScope.cancel()
    }

    /** Retient, pour chaque révocation, le jeton du compte encore présent à cet instant ; [onLock] la fait traîner ou échouer. */
    private inner class LockingGateway(private val onLock: suspend () -> Unit = {}) : KernelServiceProviding by HostGateway() {
        val lockedUnder = CopyOnWriteArrayList<String?>()

        override suspend fun lock(session: String) {
            onLock()
            lockedUnder += store.jwt
        }
    }

    private suspend fun openVault(gateway: KernelServiceProviding): KernelVault {
        val vault = KernelVault(gateway, HostOpaque(), appScope, openVaults = openVaults)
        assertThat(vault.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        return vault
    }

    private fun auth(parts: KeepParts): AuthRepository {
        val api = mockk<AuthApi> { coEvery { logout(any(), any()) } returns ApiResponse(success = true) }
        val teardown = object : SessionTeardown {
            override suspend fun wipe() = Unit
        }
        val hooks = SessionEndingHooks(listOf(KernelSessionEnding(parts.background, openVaults)))
        return AuthRepository(api, store, SessionRepository(api, store), teardown, SyncSeqTracker(), sessionEnding = hooks)
    }

    private fun assertClosed(vault: KernelVault) =
        KernelCategory.entries.forEach { assertThat(vault.isReadable(it)).isFalse() }

    @Test
    fun `signing out revokes every open Kernel under the token, then clears the token`() = runBlocking<Unit> {
        val gateway = LockingGateway()
        val screen = openVault(gateway)
        val sheet = openVault(gateway)

        auth(KeepParts(gateway, appScope)).logout()

        assertThat(gateway.lockedUnder).containsExactly("jwt-a", "jwt-a")
        assertThat(store.jwt).isNull()
        assertClosed(screen)
        assertClosed(sheet)
    }

    @Test
    fun `switching account revokes the open Kernel under the token of the account that leaves`() = runBlocking<Unit> {
        val gateway = LockingGateway()
        val vault = openVault(gateway)

        auth(KeepParts(gateway, appScope)).suspendActiveSession(keepsSession = true)

        assertThat(gateway.lockedUnder).containsExactly("jwt-a")
        assertClosed(vault)
    }

    @Test
    fun `a revocation already in flight from a closed screen is awaited too`() = runBlocking<Unit> {
        val network = CompletableDeferred<Unit>()
        val gateway = LockingGateway { network.await() }
        openVault(gateway).leave()

        val logout = launch { auth(KeepParts(gateway, appScope)).logout() }
        yield()
        assertThat(store.jwt).isEqualTo("jwt-a")

        network.complete(Unit)
        logout.join()

        assertThat(gateway.lockedUnder).containsExactly("jwt-a")
    }

    @Test
    fun `once the token has left, the next account can open its Kernel`() = runBlocking<Unit> {
        val gateway = LockingGateway()
        openVault(gateway)

        auth(KeepParts(gateway, appScope)).logout()

        openVault(LockingGateway())
    }

    @Test
    fun `offline, the keys are erased and signing out still ends`() = runBlocking<Unit> {
        val gateway = LockingGateway { throw IOException("hors ligne") }
        val vault = openVault(gateway)

        auth(KeepParts(gateway, appScope)).logout()

        assertClosed(vault)
        assertThat(store.jwt).isNull()
    }

    @Test
    fun `a server that never answers does not hold the sign-out back`() = runBlocking<Unit> {
        val gateway = LockingGateway { awaitCancellation() }
        val vault = openVault(gateway)

        withTimeout(SessionEndingHooks.TIMEOUT_MILLIS + 5_000) { auth(KeepParts(gateway, appScope)).logout() }

        assertClosed(vault)
        assertThat(store.jwt).isNull()
    }

    @Test
    fun `a keep running without a screen stops without a word and leaves the Kernel`() = runBlocking<Unit> {
        val gateway = KeepGateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)
        val keep = parts.background.keep(listOf(keptMedia("a.jpg")), from = 0, vault = vault, owner = "me") {}

        auth(parts).logout()
        keep.join()

        assertThat(gateway.inner.revoked).containsExactly("s1")
        assertThat(parts.announcer.anything).isFalse()
        assertClosed(vault)
    }
}
