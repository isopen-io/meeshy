package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #22821 — l'auteur permet ou refuse la garde du rendu : le geste se voit tout de suite, la passerelle a le dernier mot. */
@OptIn(ExperimentalCoroutinesApi::class)
class PublicationKeepingPermissionsTest {

    @Test
    fun `the choice shows before the network, then what the gateway wrote wins`() = runTest {
        val answer = CompletableDeferred<Boolean?>()
        val permissions = PublicationKeepingPermissions(KeepingPermissionWriting { _, _ -> answer.await() })
        assertThat(permissions.isAllowed("p1", served = false)).isFalse()

        val write = async { permissions.set("p1", allowed = true) }
        runCurrent()
        assertThat(permissions.isAllowed("p1", served = false)).isTrue()

        answer.complete(false)
        assertThat(write.await()).isTrue()
        assertThat(permissions.isAllowed("p1", served = false)).isFalse()
    }

    /** Deux appuis rapides : la première réponse arrive la dernière, le second geste reste celui qui compte. */
    @Test
    fun `an older answer never undoes the latest gesture`() = runTest {
        val answers = listOf(CompletableDeferred<Boolean?>(), CompletableDeferred<Boolean?>())
        val asked = mutableListOf<Boolean>()
        val permissions = PublicationKeepingPermissions(KeepingPermissionWriting { _, allowed -> asked += allowed; answers[asked.lastIndex].await() })

        val first = async { permissions.set("p1", allowed = true) }
        runCurrent()
        val second = async { permissions.set("p1", allowed = false) }
        runCurrent()
        assertThat(permissions.isAllowed("p1", served = true)).isFalse()

        answers[1].complete(false)
        runCurrent()
        answers[0].complete(true)
        assertThat(first.await()).isTrue()
        assertThat(second.await()).isTrue()

        assertThat(asked).containsExactly(true, false).inOrder()
        assertThat(permissions.isAllowed("p1", served = true)).isFalse()
    }

    @Test
    fun `a refused last gesture gives back what the gateway wrote before it, not what was only tapped`() = runTest {
        val answers = listOf(CompletableDeferred<Boolean?>(), CompletableDeferred<Boolean?>())
        var asked = 0
        val permissions = PublicationKeepingPermissions(KeepingPermissionWriting { _, _ -> answers[asked++].await() })
        val first = async { permissions.set("p1", allowed = true) }
        runCurrent()
        val second = async { permissions.set("p1", allowed = false) }
        runCurrent()

        answers[0].complete(null)
        answers[1].complete(null)

        first.await()
        assertThat(second.await()).isFalse()
        assertThat(permissions.written.value).isEmpty()
    }

    /** L'écran recréé pendant l'écriture annule son attente, jamais la réponse : le menu ne ment pas ensuite. */
    @Test
    fun `a screen that goes away mid-write leaves what the gateway answered, never what was only tapped`() = runTest {
        for ((answered, shown) in listOf<Pair<Boolean?, Boolean>>(false to false, null to true, true to true)) {
            val answer = CompletableDeferred<Boolean?>()
            val permissions = PublicationKeepingPermissions(KeepingPermissionWriting { _, _ -> answer.await() })
            val write = launch { permissions.set("p1", allowed = false) }
            runCurrent()

            write.cancel()
            runCurrent()
            answer.complete(answered)
            runCurrent()

            assertThat(permissions.isAllowed("p1", served = true)).isEqualTo(shown)
        }
    }

    @Test
    fun `a refusal puts back what was there and says so`() = runTest {
        var refuses = false
        val permissions = PublicationKeepingPermissions(KeepingPermissionWriting { _, allowed -> allowed.takeUnless { refuses } })
        permissions.set("p1", allowed = true)
        refuses = true

        assertThat(permissions.set("p1", allowed = false)).isFalse()
        assertThat(permissions.isAllowed("p1", served = false)).isTrue()
        assertThat(permissions.set("p2", allowed = true)).isFalse()
        assertThat(permissions.written.value).containsExactly("p1", true)
        assertThat(permissions.isAllowed("p2", served = false)).isFalse()
    }
}
