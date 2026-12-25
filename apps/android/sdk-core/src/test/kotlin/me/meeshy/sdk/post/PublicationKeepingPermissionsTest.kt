package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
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
