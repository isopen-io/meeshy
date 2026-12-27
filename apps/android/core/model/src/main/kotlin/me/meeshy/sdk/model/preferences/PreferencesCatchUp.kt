package me.meeshy.sdk.model.preferences

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.PreferenceCategory
import me.meeshy.sdk.model.routeSegment
import java.security.MessageDigest

/**
 * Le validateur de la dernière lecture ENTIÈREMENT appliquée de `GET /me/preferences` (#26646) : l'ETag servi, le compte
 * qui l'a lu, et l'empreinte de chaque bloc tel que l'appareil le tenait alors.
 */
@Serializable
public data class PreferencesValidator(
    val account: String,
    val etag: String,
    val held: Map<String, String>,
)

/**
 * Une seule lecture conditionnelle pour les sept catégories, sans qu'un « rien n'a changé » puisse cacher un écart.
 *
 * L'ETag couvre l'agrégat entier, alors que le veto des écritures en attente se juge catégorie par catégorie. Un 304 ne
 * vaut donc que si l'appareil tient ENCORE ce que cette réponse y avait posé : le validateur est rejoué seulement quand
 * les empreintes concordent, quel que soit le chemin (écran de réglages, relecture ciblée, déconnexion) qui a bougé un
 * bloc entre-temps, et il n'est jamais gardé après une réponse appliquée en partie.
 */
public object PreferencesCatchUpLaw {
    public val categories: List<String> = PreferenceCategory.entries.map { it.routeSegment }

    private val json = Json { ignoreUnknownKeys = true }

    /** L'empreinte d'un bloc local ; un bloc jamais écrit a la sienne. */
    public fun imprint(block: String?): String =
        MessageDigest.getInstance("SHA-256")
            .digest(block.orEmpty().encodeToByteArray())
            .joinToString("") { "%02x".format(it) }

    public fun ifNoneMatch(kept: PreferencesValidator?, account: String, held: Map<String, String>): String? =
        kept?.takeIf { it.account == account && it.held == held }?.etag

    /**
     * Les blocs servis qui peuvent se poser : ni attendus par une écriture locale ([owed]), ni modifiés ici pendant
     * l'aller-retour (la réponse est alors plus vieille que l'appareil).
     */
    public fun foldable(
        served: JsonObject,
        atDeparture: Map<String, String>,
        now: Map<String, String>,
        owed: Set<String>,
    ): Map<String, JsonElement> = served
        .filterKeys { it in categories }
        .filterKeys { it !in owed && atDeparture[it] == now[it] }

    /** Le validateur à garder : aucun sans ETag, ni quand un bloc servi n'a pas été posé. */
    public fun next(
        account: String,
        etag: String?,
        served: JsonObject,
        folded: Set<String>,
        held: Map<String, String>,
    ): PreferencesValidator? = etag
        ?.takeIf { served.keys.filter { key -> key in categories }.all { key -> key in folded } }
        ?.let { PreferencesValidator(account = account, etag = it, held = held) }

    public fun encode(validator: PreferencesValidator?): String =
        validator?.let { json.encodeToString(PreferencesValidator.serializer(), it) }.orEmpty()

    public fun decode(raw: String?): PreferencesValidator? = raw?.takeIf { it.isNotBlank() }
        ?.let { runCatching { json.decodeFromString(PreferencesValidator.serializer(), it) }.getOrNull() }
}
