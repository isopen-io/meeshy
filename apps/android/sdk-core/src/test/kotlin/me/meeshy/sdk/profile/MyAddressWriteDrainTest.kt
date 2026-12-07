package me.meeshy.sdk.profile

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.outbox.OutboxSentinelTargets
import org.junit.Test

class MyAddressWriteDrainTest {

    private val create = OutboxSentinelTargets.settingsAction("POST", "users/me/addresses") + ":pending_1"
    private val delete = OutboxSentinelTargets.settingsAction("DELETE", "users/me/addresses/a")
    private val order = OutboxSentinelTargets.settingsAction("PUT", "users/me/addresses/order")
    private val other = OutboxSentinelTargets.settingsAction("PATCH", "users/me/preferences/privacy")

    @Test
    fun `les ecritures d'adresses se reconnaissent, pas les autres reglages`() {
        assertThat(listOf(create, delete, order).all(MyAddressWriteDrain::isAddressWrite)).isTrue()
        assertThat(MyAddressWriteDrain.isAddressWrite(other)).isFalse()
    }

    @Test
    fun `la file signale une fois que sa derniere ecriture d'adresse est partie`() = runTest {
        val pending = flowOf(emptySet(), setOf(create), setOf(create, delete, other), setOf(delete, other), setOf(other), emptySet())

        assertThat(MyAddressWriteDrain.settled(pending).toList()).hasSize(1)
    }

    @Test
    fun `une file qui ne devait aucune adresse ne signale rien`() = runTest {
        val pending = flowOf(emptySet(), setOf(other), emptySet())

        assertThat(MyAddressWriteDrain.settled(pending).toList()).isEmpty()
    }

    @Test
    fun `deux salves d'ecritures hors ligne se soldent chacune`() = runTest {
        val pending = flowOf(setOf(order), emptySet(), setOf(delete), emptySet())

        assertThat(MyAddressWriteDrain.settled(pending).toList()).hasSize(2)
    }
}
