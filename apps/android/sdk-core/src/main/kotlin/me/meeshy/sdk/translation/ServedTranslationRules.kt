package me.meeshy.sdk.translation

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.TranslationDisplayDocument
import me.meeshy.sdk.preferences.PreferenceSnapshotStore

/**
 * Les paires ouvertes par le serveur telles que l'appareil les garde, avec la réponse qui en répond : sa propre route
 * ([keepFromRoute]) ou la lecture jointe des préférences ([keepIncluded], #26646). Un seul des deux validateurs vaut à la
 * fois : un 304 de l'une ne dit rien des règles que l'autre a posées.
 */
internal class ServedTranslationRules(private val store: PreferenceSnapshotStore, private val nowMillis: () -> Long) {

    fun observe(): Flow<List<TranslationDisplaySettings.ServedRule>> =
        store.observe(RULES_KEY).distinctUntilChanged().map { raw ->
            raw?.let { runCatching { MeeshyApi.json.decodeFromString(RULES, it) }.getOrNull() }.orEmpty()
        }

    /** Le validateur de la route des règles : sans règles sur l'appareil, un 304 ne dirait rien. */
    suspend fun routeValidator(): String? = held(RULES_ETAG_KEY)

    suspend fun keepFromRoute(document: TranslationDisplayDocument, etag: String?) = keep(document, route = etag, included = null)

    /** `true` quand la réponse des préférences marquée [etag], confirmée par un 304, répond des règles gardées. */
    suspend fun coveredBy(etag: String?): Boolean = etag != null && held(INCLUDED_ETAG_KEY) == etag

    /** Pose les règles jointes à [served] ; `false` quand elles n'y sont pas (passerelle ancienne, bloc en panne) ou ne se lisent pas. */
    suspend fun keepIncluded(served: JsonObject, etag: String?): Boolean {
        val block = (served[INCLUDED] as? JsonObject)?.get(INCLUDE_NAME) ?: return false
        val document = decoded(block) ?: return false
        keep(document, route = null, included = etag)
        return true
    }

    private fun decoded(block: JsonElement): TranslationDisplayDocument? = try {
        MeeshyApi.json.decodeFromJsonElement(TranslationDisplayDocument.serializer(), block)
    } catch (_: SerializationException) {
        null
    }

    private suspend fun keep(document: TranslationDisplayDocument, route: String?, included: String?) {
        val now = nowMillis()
        store.save(RULES_ETAG_KEY, "", now)
        store.save(INCLUDED_ETAG_KEY, "", now)
        store.save(RULES_KEY, MeeshyApi.json.encodeToString(RULES, document.defaultRules), now)
        route?.let { store.save(RULES_ETAG_KEY, it, now) }
        included?.let { store.save(INCLUDED_ETAG_KEY, it, now) }
    }

    private suspend fun held(key: String): String? =
        if (store.observe(RULES_KEY).first() == null) null else store.observe(key).first()?.takeIf { it.isNotBlank() }

    companion object {
        const val RULES_KEY: String = "translation-display:rules"
        const val RULES_ETAG_KEY: String = "translation-display:rules-etag"
        const val INCLUDED_ETAG_KEY: String = "translation-display:included-etag"

        /** Le nom de la lecture jointe à `GET /me/preferences?include=` et la clé où elle arrive. */
        const val INCLUDE_NAME: String = "translation-display"
        const val INCLUDED: String = "included"

        private val RULES = ListSerializer(TranslationDisplaySettings.ServedRule.serializer())
    }
}
