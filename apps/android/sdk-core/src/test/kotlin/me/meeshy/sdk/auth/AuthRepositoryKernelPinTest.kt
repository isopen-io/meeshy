package me.meeshy.sdk.auth

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.deposit.KernelDepositMemory
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.net.AccountTokens
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.sync.SyncSeqTracker
import org.junit.Test

/** #25158, § 3 : ce que l'appareil retient pour ajouter au Kernel sans code part avec le compte, et avec lui seul. */
class AuthRepositoryKernelPinTest {
    private val vault = InMemorySecureStore()
    private val pins = KernelDepositPins(vault)
    private val tokens = InMemoryTokenStore(jwt = "jwt-a", sessionToken = "sess-a").apply { userId = "A" }

    private val repository = run {
        val api = mockk<AuthApi>().apply { coEvery { logout(any(), any()) } returns ApiResponse(success = true) }
        val teardown = object : SessionTeardown {
            override suspend fun wipe() = Unit
        }
        listOf("A", "B").forEach { account -> pins.of(account).update { it.copy(setting = KernelDepositMemory(requiresCode = true)) } }
        AuthRepository(api, tokens, SessionRepository(api, tokens), teardown, SyncSeqTracker(), kernelPins = pins)
    }

    private fun remembered(account: String): Boolean = KernelDepositPins(vault).of(account).read().setting.requiresCode

    @Test
    fun `se deconnecter oublie l'epingle du compte, pas celle d'un autre`() = runTest {
        repository.logout()

        assertThat(remembered("A")).isFalse()
        assertThat(remembered("B")).isTrue()
    }

    @Test
    fun `changer de compte garde l'epingle du compte quitte`() = runTest {
        repository.suspendActiveSession(keepsSession = true)

        assertThat(remembered("A")).isTrue()
    }

    @Test
    fun `fermer la session gardee d'un compte endormi oublie son epingle`() = runTest {
        tokens.keepDormant("B", AccountTokens(jwt = "jwt-b", sessionToken = null))

        repository.closeKeptSession("B", reachesItsServer = false)

        assertThat(remembered("B")).isFalse()
        assertThat(remembered("A")).isTrue()
    }

    @Test
    fun `un compte endormi dont la session est deja partie oublie quand meme son epingle`() = runTest {
        repository.closeKeptSession("B", reachesItsServer = false)

        assertThat(remembered("B")).isFalse()
        assertThat(remembered("A")).isTrue()
    }
}
