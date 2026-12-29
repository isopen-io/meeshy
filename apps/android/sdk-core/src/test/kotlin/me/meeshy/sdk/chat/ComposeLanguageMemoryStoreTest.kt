package me.meeshy.sdk.chat

import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import me.meeshy.sdk.testing.TestDataStores
import me.meeshy.sdk.translation.ComposeLanguageBook
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * La dernière langue écrite dans chaque conversation (#26727) : gardée par conversation, relue après un redémarrage,
 * oubliée avec le compte. Les cas durables tournent sur [TestDataStores], sans fil d'exécution réel.
 */
class ComposeLanguageMemoryStoreTest {

    @get:Rule
    val tmp = TemporaryFolder()

    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false }

    private val dataStores = TestDataStores()

    @After
    fun tearDown() = dataStores.close()

    @Test
    fun inMemory_remembers_one_language_per_conversation_and_the_last_one_written() = runBlocking {
        val store = InMemoryComposeLanguageMemoryStore(mapOf("c1" to "fr"))

        store.save("c1", "en")
        store.save("c2", "es")

        assertThat(store.load("c1")).isEqualTo("en")
        assertThat(store.load("c2")).isEqualTo("es")
        assertThat(store.load("c3")).isNull()
    }

    @Test
    fun inMemory_forgets_everything_with_the_account() = runBlocking {
        val store = InMemoryComposeLanguageMemoryStore(mapOf("c1" to "fr", "c2" to "es"))

        store.clear()

        assertThat(store.load("c1")).isNull()
        assertThat(store.load("c2")).isNull()
    }

    @Test
    fun dataStore_load_returns_null_for_a_conversation_never_written_in() = runTest(dataStores.dispatcher) {
        val store = DataStoreComposeLanguageMemoryStore(dataStores.preferences(tmp.newFile("m1.preferences_pb")), json)

        assertThat(store.load("c1")).isNull()
    }

    @Test
    fun dataStore_remembers_one_language_per_conversation_and_the_last_one_written() = runTest(dataStores.dispatcher) {
        val store = DataStoreComposeLanguageMemoryStore(dataStores.preferences(tmp.newFile("m2.preferences_pb")), json)

        store.save("c1", "fr")
        store.save("c1", "en")
        store.save("c2", "es")

        assertThat(store.load("c1")).isEqualTo("en")
        assertThat(store.load("c2")).isEqualTo("es")
    }

    @Test
    fun dataStore_a_freshly_constructed_store_reads_what_was_remembered() = runTest(dataStores.dispatcher) {
        val backing = dataStores.preferences(tmp.newFile("m3.preferences_pb"))
        DataStoreComposeLanguageMemoryStore(backing, json).save("c1", "en")

        val reopened = DataStoreComposeLanguageMemoryStore(backing, json)

        assertThat(reopened.load("c1")).isEqualTo("en")
    }

    @Test
    fun dataStore_keeps_the_most_recently_written_conversations_under_the_cap() = runTest(dataStores.dispatcher) {
        val backing = dataStores.preferences(tmp.newFile("m5.preferences_pb"))
        val full = (1..ComposeLanguageBook.MAX_CONVERSATIONS).associate { "c$it" to "fr" }
        backing.edit { prefs -> prefs[KEY] = json.encodeToString(LANGUAGES, full) }
        val store = DataStoreComposeLanguageMemoryStore(backing, json)

        store.save("c1", "en")
        store.save("new", "es")

        assertThat(store.load("c1")).isEqualTo("en")
        assertThat(store.load("c2")).isNull()
        assertThat(store.load("new")).isEqualTo("es")
    }

    @Test
    fun dataStore_reads_an_unreadable_value_as_nothing_remembered_and_writes_over_it() = runTest(dataStores.dispatcher) {
        val backing = dataStores.preferences(tmp.newFile("m6.preferences_pb"))
        backing.edit { prefs -> prefs[KEY] = "{ this is not json" }
        val store = DataStoreComposeLanguageMemoryStore(backing, json)

        assertThat(store.load("c1")).isNull()
        store.save("c1", "fr")

        assertThat(store.load("c1")).isEqualTo("fr")
    }

    @Test
    fun dataStore_forgets_everything_with_the_account() = runTest(dataStores.dispatcher) {
        val store = DataStoreComposeLanguageMemoryStore(dataStores.preferences(tmp.newFile("m4.preferences_pb")), json)
        store.save("c1", "fr")
        store.save("c2", "es")

        store.clear()

        assertThat(store.load("c1")).isNull()
        assertThat(store.load("c2")).isNull()
    }

    private companion object {
        val KEY = stringPreferencesKey("compose_language_memory")
        val LANGUAGES = MapSerializer(String.serializer(), String.serializer())
    }
}
