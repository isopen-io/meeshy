package me.meeshy.sdk.session

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * #22012 — le démontage de session ne se construit qu'à la première purge : au démarrage à froid, son graphe
 * (toutes les caches par compte) n'est plus assemblé sur le fil principal de `Application.onCreate`.
 */
class DeferredSessionTeardownTest {

    private class RecordingTeardown : SessionTeardown {
        val calls = mutableListOf<String>()

        override suspend fun wipe() {
            calls += "wipe"
        }

        override suspend fun wipeAfterServerInvalidation() {
            calls += "server"
        }

        override suspend fun wipeIfStillSignedOut(stillSignedOut: () -> Boolean): Boolean {
            calls += "signedOut"
            return stillSignedOut()
        }
    }

    private class CountingResolver(private val target: SessionTeardown) {
        var resolutions = 0
        fun resolve(): SessionTeardown {
            resolutions++
            return target
        }
    }

    @Test
    fun `la construction ne resout pas le demontage`() {
        val resolver = CountingResolver(RecordingTeardown())

        DeferredSessionTeardown(resolver::resolve)

        assertThat(resolver.resolutions).isEqualTo(0)
    }

    @Test
    fun `la premiere purge resout le demontage, les suivantes le reutilisent`() = runTest {
        val target = RecordingTeardown()
        val resolver = CountingResolver(target)
        val deferred = DeferredSessionTeardown(resolver::resolve)

        deferred.wipe()
        deferred.wipe()

        assertThat(resolver.resolutions).isEqualTo(1)
        assertThat(target.calls).containsExactly("wipe", "wipe").inOrder()
    }

    @Test
    fun `chaque purge part vers la purge correspondante du demontage`() = runTest {
        val target = RecordingTeardown()
        val deferred = DeferredSessionTeardown(CountingResolver(target)::resolve)

        deferred.wipeAfterServerInvalidation()
        val purged = deferred.wipeIfStillSignedOut { true }
        val skipped = deferred.wipeIfStillSignedOut { false }

        assertThat(target.calls).containsExactly("server", "signedOut", "signedOut").inOrder()
        assertThat(purged).isEqualTo(true)
        assertThat(skipped).isEqualTo(false)
    }
}
