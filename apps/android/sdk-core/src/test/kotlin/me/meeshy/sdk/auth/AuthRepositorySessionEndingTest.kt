package me.meeshy.sdk.auth

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.SessionEndingHook
import me.meeshy.sdk.session.SessionEndingHooks
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.sync.SyncSeqTracker
import org.junit.Test

/** #24619 — ce qui se défait sous la session passe AVANT l'effacement des jetons, et ne retient jamais la sortie. */
@OptIn(ExperimentalCoroutinesApi::class)
class AuthRepositorySessionEndingTest {

    private class Hook(override val order: Int = 0, private val body: suspend () -> Unit) : SessionEndingHook {
        override suspend fun beforeCredentialsLeave() = body()
    }

    private val store: TokenStore = InMemoryTokenStore(jwt = "jwt-a", sessionToken = "sess-a")
    private val wipes = AtomicInteger(0)

    private fun repository(vararg hooks: SessionEndingHook) = repository(SessionEndingHooks(hooks.toList()))

    private fun repository(ending: SessionEndingHooks): AuthRepository {
        val api = mockk<AuthApi> { coEvery { logout(any(), any()) } returns ApiResponse(success = true) }
        val teardown = object : SessionTeardown {
            override suspend fun wipe() {
                wipes.incrementAndGet()
            }
        }
        return AuthRepository(api, store, SessionRepository(api, store), teardown, SyncSeqTracker(), sessionEnding = ending)
    }

    @Test
    fun `se deconnecter joue le crochet sous le jeton, puis efface le jeton`() = runTest {
        var seen: String? = null

        repository(Hook { seen = store.jwt }).logout()

        assertThat(seen).isEqualTo("jwt-a")
        assertThat(store.jwt).isNull()
    }

    @Test
    fun `changer de compte joue le crochet sous le jeton du compte qui part`() = runTest {
        var seen: String? = null

        repository(Hook { seen = store.jwt }).suspendActiveSession(keepsSession = true)

        assertThat(seen).isEqualTo("jwt-a")
        assertThat(wipes.get()).isEqualTo(1)
    }

    @Test
    fun `un compte qui ne garde pas sa session ne joue ses crochets qu'une fois`() = runTest {
        val played = AtomicInteger(0)

        repository(Hook { played.incrementAndGet() }).suspendActiveSession(keepsSession = false)

        assertThat(played.get()).isEqualTo(1)
    }

    @Test
    fun `les crochets jouent dans leur ordre, l'un apres l'autre`() = runTest {
        val played = mutableListOf<String>()

        repository(Hook(order = 2) { played += "second" }, Hook(order = 1) { played += "premier" }).logout()

        assertThat(played).containsExactly("premier", "second").inOrder()
    }

    @Test
    fun `un crochet qui echoue n'empeche ni le suivant ni la deconnexion`() = runTest {
        val played = AtomicInteger(0)
        val expired = Hook(order = 1) { withTimeout(10) { awaitCancellation() } }

        repository(Hook { throw IOException("hors ligne") }, expired, Hook(order = 2) { played.incrementAndGet() }).logout()

        assertThat(played.get()).isEqualTo(1)
        assertThat(store.jwt).isNull()
    }

    @Test
    fun `un crochet qui ne se construit pas n'empeche pas les jetons de s'effacer`() = runTest {
        repository(SessionEndingHooks({ error("graphe incomplet") }, SessionEndingHooks.TIMEOUT_MILLIS)).logout()

        assertThat(store.jwt).isNull()
        assertThat(wipes.get()).isEqualTo(1)
    }

    @Test
    fun `un crochet apprend que les jetons sont partis, une fois partis`() = runTest {
        var left: Boolean? = null
        val hook = object : SessionEndingHook {
            override suspend fun beforeCredentialsLeave() = Unit
            override fun afterCredentialsLeft() {
                left = store.jwt == null
            }
        }

        repository(hook).logout()

        assertThat(left).isTrue()
    }

    @Test
    fun `un crochet muet est abandonne au bout du delai, la deconnexion aboutit`() = runTest {
        repository(Hook { awaitCancellation() }).logout()

        assertThat(currentTime).isEqualTo(SessionEndingHooks.TIMEOUT_MILLIS)
        assertThat(store.jwt).isNull()
        assertThat(wipes.get()).isEqualTo(1)
    }

    @Test
    fun `l'ecran parti pendant un crochet, les jetons s'effacent quand meme`() = runTest {
        val started = CompletableDeferred<Unit>()
        val logout = launch {
            repository(
                Hook {
                    started.complete(Unit)
                    awaitCancellation()
                },
            ).logout()
        }
        runCurrent()
        assertThat(started.isCompleted).isTrue()

        logout.cancel()
        advanceTimeBy(SessionEndingHooks.TIMEOUT_MILLIS + 1)
        runCurrent()

        assertThat(store.jwt).isNull()
    }
}
