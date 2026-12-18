package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallIceTransport
import me.meeshy.sdk.testing.TestDataStores
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import kotlin.coroutines.CoroutineContext

class CallAddressPrivacyStoreTest {
    @get:Rule
    val tmp = TemporaryFolder()
    private val dataStores = TestDataStores()

    @After
    fun tearDown() = dataStores.close()

    @Test
    fun `l'adresse est exposee par defaut, le relais seul apres le reglage`() = runTest(dataStores.dispatcher) {
        val store = DataStoreCallAddressPrivacyStore(dataStores.preferences(tmp.newFile("a.preferences_pb")), dataStores.scope)

        assertThat(store.transport()).isEqualTo(CallIceTransport.All)
        store.setHidesAddress(true)
        assertThat(store.hidesAddress.value).isTrue()
        assertThat(store.transport()).isEqualTo(CallIceTransport.RelayOnly)
    }

    @Test
    fun `le reglage survit a une nouvelle instance sur le meme fichier`() = runTest(dataStores.dispatcher) {
        val dataStore = dataStores.preferences(tmp.newFile("b.preferences_pb"))
        DataStoreCallAddressPrivacyStore(dataStore, dataStores.scope).setHidesAddress(true)

        assertThat(DataStoreCallAddressPrivacyStore(dataStore, dataStores.scope).transport()).isEqualTo(CallIceTransport.RelayOnly)
    }

    @Test
    fun `deux bascules rapides laissent sur le disque le dernier choix, quel que soit l'ordre des ecritures`() =
        runTest(dataStores.dispatcher) {
            val dataStore = dataStores.preferences(tmp.newFile("c.preferences_pb"))
            val writes = LastFirstDispatcher()
            val store = DataStoreCallAddressPrivacyStore(dataStore, CoroutineScope(writes))

            store.setHidesAddress(true)
            store.setHidesAddress(false)
            writes.drain()

            assertThat(DataStoreCallAddressPrivacyStore(dataStore, dataStores.scope).hidesAddress.value).isFalse()
        }

    @Test
    fun `un fichier illisible rend le reglage par defaut au lieu de faire tomber l'appel`() = runTest(dataStores.dispatcher) {
        val file = tmp.newFile("d.preferences_pb").apply { writeText("not a preferences proto") }
        val store = DataStoreCallAddressPrivacyStore(dataStores.preferences(file), dataStores.scope)

        assertThat(store.transport()).isEqualTo(CallIceTransport.All)
    }

    /** Exécute les écritures en attente de la dernière à la première : l'ordre que `Dispatchers.IO` ne garantit pas. */
    private class LastFirstDispatcher : CoroutineDispatcher() {
        private val queued = ArrayDeque<Runnable>()

        override fun dispatch(context: CoroutineContext, block: Runnable) {
            queued.addFirst(block)
        }

        fun drain() {
            while (queued.isNotEmpty()) queued.removeFirst().run()
        }
    }
}
