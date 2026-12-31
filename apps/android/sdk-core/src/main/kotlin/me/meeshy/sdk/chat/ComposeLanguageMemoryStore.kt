package me.meeshy.sdk.chat

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.translation.ComposeLanguageBook

/**
 * La dernière langue écrite dans chaque conversation (#26727), gardée sur l'appareil : elle survit au redémarrage et
 * part avec le compte ([PerAccountCache]). Un code de langue par conversation, jamais un texte. La langue à retenir
 * est décidée par [me.meeshy.sdk.translation.ComposeLanguageMemory], le plafond par [ComposeLanguageBook] ; ce
 * magasin ne garde que des octets.
 */
public interface ComposeLanguageMemoryStore : PerAccountCache {
    /** La langue retenue pour [conversationId], ou `null` si rien n'y a été écrit depuis cet appareil. */
    public suspend fun load(conversationId: String): String?

    public suspend fun save(conversationId: String, language: String)
}

/** [ComposeLanguageMemoryStore] en mémoire — tests et aperçus. */
public class InMemoryComposeLanguageMemoryStore(initial: Map<String, String> = emptyMap()) : ComposeLanguageMemoryStore {
    private val book: MutableStateFlow<ComposeLanguageBook> = MutableStateFlow(ComposeLanguageBook(initial.toMap()))

    override suspend fun load(conversationId: String): String? = book.value.languageOf(conversationId)

    override suspend fun save(conversationId: String, language: String) {
        book.update { it.remembering(conversationId, language) }
    }

    override suspend fun clear() {
        book.update { ComposeLanguageBook() }
    }
}

/**
 * [ComposeLanguageMemoryStore] sur un Preferences [DataStore] : le carnet entier sous une clé, dans son ordre
 * d'écriture. Une valeur illisible se lit comme un carnet vide.
 */
public class DataStoreComposeLanguageMemoryStore(
    private val dataStore: DataStore<Preferences>,
    private val json: Json,
) : ComposeLanguageMemoryStore {

    override suspend fun load(conversationId: String): String? = decode(dataStore.data.first()[KEY]).languageOf(conversationId)

    override suspend fun save(conversationId: String, language: String) {
        dataStore.edit { prefs ->
            prefs[KEY] = json.encodeToString(LANGUAGES, decode(prefs[KEY]).remembering(conversationId, language).languages)
        }
    }

    override suspend fun clear() {
        dataStore.edit { prefs -> prefs.remove(KEY) }
    }

    private fun decode(raw: String?): ComposeLanguageBook =
        raw?.let { runCatching { json.decodeFromString(LANGUAGES, it) }.getOrNull() }?.let(::ComposeLanguageBook) ?: ComposeLanguageBook()

    private companion object {
        val KEY = stringPreferencesKey("compose_language_memory")
        val LANGUAGES = MapSerializer(String.serializer(), String.serializer())
    }
}
