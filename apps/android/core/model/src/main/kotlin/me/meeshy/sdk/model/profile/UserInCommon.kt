package me.meeshy.sdk.model.profile

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import me.meeshy.sdk.model.relation.RelationLevel

/**
 * « EN COMMUN » (#19414, planche `Autre-Commun`) — ce que le lecteur partage avec la personne dont il ouvre la fiche, servi par
 * `GET /users/:id/in-common` (#19200). Miroir de `UserInCommon` du SDK iOS.
 *
 * Chaque partie est OUVERTE (son nombre et sa liste) ou VERROUILLÉE (le cercle qui l'ouvrirait, rien d'autre). Une partie
 * ABSENTE — les amis derrière `IN_COMMON_FRIENDS_ENABLED`, une passerelle plus ancienne — vaut `null` : l'écran s'en passe.
 */
public data class UserInCommon(
    /** La personne dont la fiche est ouverte : la clé du cache. */
    val id: String,
    val communities: InCommonList<InCommonCommunity>? = null,
    val friends: InCommonList<InCommonFriend>? = null,
    val media: InCommonMediaPart? = null,
)

/** Ce que le cercle commun ouvre d'une partie. Un état inconnu se lit verrouillé : fermé par défaut. */
public sealed interface InCommonAccess {
    public data object Open : InCommonAccess

    public data class Locked(val opensAt: RelationLevel) : InCommonAccess
}

/** Une partie servie en liste. Verrouillée, elle ne garde ni nombre ni liste, même si le fil en portait. */
public data class InCommonList<T>(
    val access: InCommonAccess,
    val total: Int?,
    val items: List<T>?,
) {
    /** Ouverte : la liste servie ; verrouillée : rien. */
    val shownItems: List<T> get() = if (access == InCommonAccess.Open) items.orEmpty() else emptyList()

    /** Ouverte : le nombre servi, sinon celui de la liste ; verrouillée : `null`, jamais zéro. */
    val shownTotal: Int? get() = if (access == InCommonAccess.Open) total ?: items?.size ?: 0 else null
}

public data class InCommonCommunity(
    val id: String,
    val name: String,
    val identifier: String? = null,
    val avatar: String? = null,
    val isPrivate: Boolean? = null,
    /** Le nombre de membres (#19379) : absent tant que la passerelle ne le sert pas. */
    val memberCount: Int? = null,
)

/**
 * Un ami que nous avons en commun. [circle] est le cercle que LE LECTEUR lui accorde, jamais celui de la cible. Aucune
 * présence : la fiche d'un autre ne dit pas qui, parmi ses amis, est en ligne.
 */
public data class InCommonFriend(
    val id: String,
    val username: String,
    val displayName: String? = null,
    val avatar: String? = null,
    val circle: RelationLevel? = null,
) {
    val shownName: String get() = displayName?.takeIf { it.isNotBlank() } ?: username
}

/** Les types de médias partagés, dans l'ordre des filtres de la planche. */
public enum class InCommonMediaKind(public val wire: String) {
    IMAGE("image"),
    VIDEO("video"),
    AUDIO("audio"),
    LINK("link"),
    FILE("file"),
    ;

    public companion object {
        /** `null` pour un type que ce client ne connaît pas : il ne se montre pas. */
        public fun of(wire: String?): InCommonMediaKind? = entries.firstOrNull { it.wire == wire }
    }
}

public data class InCommonMedia(
    val id: String,
    val kind: InCommonMediaKind,
    val messageId: String? = null,
    val conversationId: String? = null,
    val originalName: String? = null,
    val fileUrl: String? = null,
    val thumbnailUrl: String? = null,
    /** En millisecondes, comme toute durée de pièce jointe. */
    val durationMs: Double? = null,
)

/** Les médias des conversations partagées, comptés par type. */
public data class InCommonMediaPart(
    val access: InCommonAccess,
    val counts: Map<InCommonMediaKind, Int>,
    val items: List<InCommonMedia>,
) {
    /** Le nombre servi pour chaque type CONNU ; verrouillée : rien. */
    val countsByKind: Map<InCommonMediaKind, Int> get() = if (access == InCommonAccess.Open) counts else emptyMap()

    /** Le total des types connus ; verrouillée : `null`, jamais zéro. */
    val shownTotal: Int? get() = if (access == InCommonAccess.Open) counts.values.sum() else null

    val shownItems: List<InCommonMedia> get() = if (access == InCommonAccess.Open) items else emptyList()
}

/** La charge du fil : `{ parts: { communities?, friends?, media? } }`. Les parties restent brutes : chacune se lit seule. */
@Serializable
public data class InCommonWire(val parts: JsonElement? = null)

/**
 * La lecture TOLÉRANTE de la charge : une partie mal formée tombe seule (elle vaut « absente »), une rangée illisible est
 * écartée sans emporter les autres, un état ou un cercle inconnu se lit fermé. Jamais d'exception vers l'appelant.
 */
public object UserInCommonParser {

    public fun parse(userId: String, wire: InCommonWire?): UserInCommon {
        val parts = wire?.parts as? JsonObject ?: return UserInCommon(id = userId)
        return UserInCommon(
            id = userId,
            communities = list(parts["communities"], ::community),
            friends = list(parts["friends"], ::friend),
            media = media(parts["media"]),
        )
    }

    private fun access(part: JsonObject): InCommonAccess =
        if (text(part, "state") == "open") InCommonAccess.Open else InCommonAccess.Locked(RelationLevel.of(text(part, "circle")))

    private fun <T> list(element: JsonElement?, row: (JsonObject) -> T?): InCommonList<T>? {
        val part = element as? JsonObject ?: return null
        val access = access(part)
        if (access != InCommonAccess.Open) return InCommonList(access, total = null, items = null)
        return InCommonList(access, total = number(part, "total"), items = rows(part["items"], row))
    }

    private fun <T> rows(element: JsonElement?, row: (JsonObject) -> T?): List<T> =
        (element as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(row) }

    private fun community(row: JsonObject): InCommonCommunity? {
        val id = text(row, "id") ?: return null
        val name = text(row, "name") ?: return null
        return InCommonCommunity(
            id = id,
            name = name,
            identifier = text(row, "identifier"),
            avatar = text(row, "avatar"),
            isPrivate = (row["isPrivate"] as? JsonPrimitive)?.contentOrNull?.toBooleanStrictOrNull(),
            memberCount = number(row, "memberCount"),
        )
    }

    private fun friend(row: JsonObject): InCommonFriend? {
        val id = text(row, "id") ?: return null
        val username = text(row, "username") ?: return null
        return InCommonFriend(
            id = id,
            username = username,
            displayName = text(row, "displayName"),
            avatar = text(row, "avatar"),
            circle = text(row, "circle")?.let { RelationLevel.of(it) },
        )
    }

    private fun media(element: JsonElement?): InCommonMediaPart? {
        val part = element as? JsonObject ?: return null
        val access = access(part)
        if (access != InCommonAccess.Open) return InCommonMediaPart(access, emptyMap(), emptyList())
        val counts = (part["counts"] as? JsonObject).orEmpty().entries.mapNotNull { (wire, value) ->
            val kind = InCommonMediaKind.of(wire) ?: return@mapNotNull null
            val count = (value as? JsonPrimitive)?.intOrNull ?: return@mapNotNull null
            kind to count
        }.toMap()
        return InCommonMediaPart(access, counts, rows(part["items"], ::mediaItem))
    }

    private fun mediaItem(row: JsonObject): InCommonMedia? {
        val id = text(row, "id") ?: return null
        val kind = InCommonMediaKind.of(text(row, "kind")) ?: return null
        return InCommonMedia(
            id = id,
            kind = kind,
            messageId = text(row, "messageId"),
            conversationId = text(row, "conversationId"),
            originalName = text(row, "originalName"),
            fileUrl = text(row, "fileUrl"),
            thumbnailUrl = text(row, "thumbnailUrl"),
            durationMs = (row["duration"] as? JsonPrimitive)?.doubleOrNull,
        )
    }

    private fun text(row: JsonObject, key: String): String? =
        (row[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }

    private fun number(row: JsonObject, key: String): Int? = (row[key] as? JsonPrimitive)?.intOrNull
}
