package me.meeshy.app.startup

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.lock.AccountConversationLockStore
import me.meeshy.sdk.lock.InMemoryLockHeirs
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test

/** #20764 — les codes communs se partagent au démarrage, hors du fil principal, et l'attente reprend au compte suivant. */
@OptIn(ExperimentalCoroutinesApi::class)
class SharedLockCodesInitializerTest {

    private val account = InMemoryOpenAccount()
    private val heirs = InMemoryLockHeirs()
    private val vault = InMemorySecureStore().apply { put("lock_c1", "unreadable") }

    private fun initializer(scope: TestScope, known: () -> Set<String>?) = SharedLockCodesInitializer(
        locks = AccountConversationLockStore(vault, MutableStateFlow(true), account, known, heirs),
        account = account,
        io = StandardTestDispatcher(scope.testScheduler),
    )

    @Test
    fun `the main thread hands nothing over`() = runTest {
        account.id = "ada"

        initializer(this) { setOf("ada") }.initialize()

        assertThat(vault.accounts()).isEmpty()
        testScheduler.advanceUntilIdle()
        assertThat(vault.keys()).isEmpty()
        assertThat(vault.keys("ada")).containsExactly("lock_c1")
    }

    @Test
    fun `with no heir they stay where they are, and never go to the first account that opens`() = runTest {
        val job = initializer(this) { emptySet() }.start(this)
        testScheduler.advanceUntilIdle()
        assertThat(vault.keys()).containsExactly("lock_c1")

        account.id = "ada"
        testScheduler.advanceUntilIdle()

        assertThat(vault.keys()).containsExactly("lock_c1")
        assertThat(vault.accounts()).isEmpty()
        job.cancel()
    }

    @Test
    fun `a failure never escapes, and the next account tries again`() = runTest {
        var fails = true
        val job = initializer(this) { if (fails) error("prefs") else setOf("ada") }.start(this)
        testScheduler.advanceUntilIdle()
        assertThat(job.isCompleted).isFalse()

        fails = false
        account.id = "ada"
        testScheduler.advanceUntilIdle()

        assertThat(job.isCompleted).isTrue()
        assertThat(vault.keys()).isEmpty()
    }
}
