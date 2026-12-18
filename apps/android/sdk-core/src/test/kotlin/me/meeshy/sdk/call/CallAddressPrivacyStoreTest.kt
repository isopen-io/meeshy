package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallIceTransport
import me.meeshy.sdk.testing.TestDataStores
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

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
}
