package me.meeshy.sdk.model.lock

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationShelterTest {

    @Test
    fun `un chat protege range dans le Kernel n'est plus un chat protege`() {
        val shelter = ConversationShelter.of(locked = setOf("a", "b"), keptInKernel = setOf("b"), hasKernel = true)

        assertThat(shelter).isEqualTo(ConversationShelter(protectedIds = setOf("a"), kernelIds = setOf("b")))
        assertThat(listOf("a", "b", "c").filter(shelter::isPutAway)).containsExactly("a", "b")
    }

    @Test
    fun `sans Kernel ses chats redeviennent proteges`() {
        val shelter = ConversationShelter.of(locked = setOf("a"), keptInKernel = setOf("a"), hasKernel = false)

        assertThat(shelter).isEqualTo(ConversationShelter(protectedIds = setOf("a")))
    }

    @Test
    fun `un rangement sans verrou ne cache rien`() {
        val shelter = ConversationShelter.of(locked = emptySet(), keptInKernel = setOf("a"), hasKernel = true)

        assertThat(shelter).isEqualTo(ConversationShelter())
    }

    @Test
    fun `les autres ecrans nomment tout sauf ce que le Kernel range`() {
        val shelter = ConversationShelter(protectedIds = setOf("a"), kernelIds = setOf("b"))

        assertThat(shelter.nameable(listOf("a", "b", "c")) { it }).containsExactly("a", "c").inOrder()
    }

    @Test
    fun `une ligne qui ne dit pas de quel chat elle vient se tait des que le Kernel en range un`() {
        val anonymous = listOf<String?>(null)

        assertThat(ConversationShelter(kernelIds = setOf("b")).nameable(anonymous) { it }).isEmpty()
        assertThat(ConversationShelter(protectedIds = setOf("a")).nameable(anonymous) { it }).hasSize(1)
    }
}
