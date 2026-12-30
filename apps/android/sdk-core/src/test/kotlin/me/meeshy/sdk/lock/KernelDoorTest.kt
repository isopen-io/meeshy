package me.meeshy.sdk.lock

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

class KernelDoorTest {

    private val door = KernelDoor()

    @Test
    fun `asking for the Kernel is presented once, and stays awaited until it is served`() {
        door.open(KernelOpening.Chat("c1"))
        assertThat(door.requested.value).isEqualTo(KernelOpening.Chat("c1"))

        door.presented(KernelOpening.Chat("c1"))

        assertThat(door.requested.value).isNull()
        assertThat(door.awaited.value).isEqualTo(KernelOpening.Chat("c1"))
    }

    @Test
    fun `a Kernel closed without opening forgets what it was opened for`() {
        door.open(KernelOpening.Chat("c1"))

        door.forget(KernelOpening.Chat("c1"))

        assertThat(door.requested.value).isNull()
        assertThat(door.awaited.value).isNull()
    }

    @Test
    fun `closing one Kernel leaves a newer request alone`() {
        door.open(KernelOpening.Chat("c1"))
        door.presented(KernelOpening.Chat("c1"))
        door.open(KernelOpening.Chat("c2"))

        door.presented(KernelOpening.Chat("c1"))
        door.forget(KernelOpening.Chat("c1"))

        assertThat(door.requested.value).isEqualTo(KernelOpening.Chat("c2"))
        assertThat(door.awaited.value).isEqualTo(KernelOpening.Chat("c2"))
    }

    @Test
    fun `what is asked never says which chat`() {
        assertThat(KernelOpening.Chat("c1").toString()).doesNotContain("c1")
    }

    @Test
    fun `la session finie, la demande du compte parti ne s'ouvre pas sous le suivant`() = runTest {
        val door = KernelDoor()
        door.open(KernelOpening.Chat("c1"))

        door.clear()

        assertThat(door.requested.value).isNull()
        assertThat(door.awaited.value).isNull()
    }
}
