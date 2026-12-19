package me.meeshy.sdk.model.localtime

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/**
 * L'HEURE LOCALE D'UN AMI (#18739, TEL-03), côté Android — la lecture Kotlin de `packages/shared/types/local-time.ts`.
 * Même forme qu'« en appel » (#18753), sans accord ni expiration : un fuseau IANA par personne, servi dès Ami.
 * JAMAIS un message de conversation, ni un push : l'en-tête d'un direct, la fiche, le profil, et la SyncPill quand une
 * annonce de changement arrive.
 *
 * Les charges DESCENDANTES sont tolérantes : un champ inconnu est ignoré, une annonce d'un genre inconnu est écartée.
 */
public enum class LocalTimeAnnouncementKind(public val wire: String) {
    CHANGED("changed");

    public companion object {
        public fun of(wire: String?): LocalTimeAnnouncementKind? = entries.firstOrNull { it.wire == wire }
    }
}

/** Le fuseau servi d'UNE personne — tel que la passerelle l'a rangé (sa forme canonique). */
public data class LocalTimeState(val userId: String, val timeZone: String)

/** Une annonce : c'est elle, et elle seule, qui fait défiler la SyncPill. */
public data class LocalTimeAnnouncement(val kind: LocalTimeAnnouncementKind, val atMillis: Long)

/** Ce qu'un événement apporte : le fuseau (ou son retrait) et, parfois, une annonce à faire défiler. */
public sealed interface LocalTimeEvent {
    public val userId: String
    public val announcement: LocalTimeAnnouncement?

    /** `local-time:updated` — REMPLACE ou ajoute l'entrée. */
    public data class Updated(
        val state: LocalTimeState,
        override val announcement: LocalTimeAnnouncement?,
    ) : LocalTimeEvent {
        override val userId: String get() = state.userId
    }

    /** `local-time:cleared` — le fuseau ne m'est plus servi : l'heure disparaît. */
    public data class Cleared(override val userId: String) : LocalTimeEvent {
        override val announcement: LocalTimeAnnouncement? get() = null
    }
}

private const val MAX_ZONE_LENGTH = 64

private fun String?.servedId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

private fun String?.epochMillis(): Long? = this?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

@Serializable
public data class LocalTimeAnnouncementWire(val kind: String? = null, val at: String? = null) {
    public fun served(): LocalTimeAnnouncement? {
        val servedKind = LocalTimeAnnouncementKind.of(kind) ?: return null
        val instant = at.epochMillis() ?: return null
        return LocalTimeAnnouncement(servedKind, instant)
    }
}

@Serializable
public data class LocalTimeStateWire(val userId: String? = null, val timeZone: String? = null) {
    /** L'état borné, ou `null` hors contrat. Un fuseau que CE téléphone ne sait pas lire reste servi : il ne s'affichera pas. */
    public fun served(): LocalTimeState? {
        val id = userId.servedId() ?: return null
        val zone = timeZone.servedId()?.takeIf { it.length <= MAX_ZONE_LENGTH } ?: return null
        return LocalTimeState(id, zone)
    }
}

/** `local-time:updated` — le fuseau servi, et l'annonce quand il vient de changer. */
@Serializable
public data class LocalTimeUpdatedWire(
    val userId: String? = null,
    val state: LocalTimeStateWire? = null,
    val announcement: LocalTimeAnnouncementWire? = null,
) {
    public fun served(): LocalTimeEvent.Updated? {
        val servedState = state?.served() ?: return null
        if (userId != null && userId != servedState.userId) return null
        return LocalTimeEvent.Updated(servedState, announcement?.served())
    }
}

/** `local-time:cleared` — l'heure disparaît. */
@Serializable
public data class LocalTimeClearedWire(val userId: String? = null) {
    public fun served(): LocalTimeEvent.Cleared? = userId.servedId()?.let(LocalTimeEvent::Cleared)
}

/** `GET /relations/local-times` — les fuseaux servis. Un élément illisible est écarté, pas fatal. */
@Serializable
public data class LocalTimeSnapshotWire(val items: List<JsonElement> = emptyList()) {
    public fun served(json: Json): List<LocalTimeState> = items.mapNotNull { item ->
        runCatching { json.decodeFromJsonElement(LocalTimeStateWire.serializer(), item) }.getOrNull()?.served()
    }
}

/** Le corps de `PUT /me/device/time-zone` : UN identifiant IANA, rien d'autre (le schéma serveur est strict). */
@Serializable
public data class LocalTimeReportBody(val timeZone: String)

/** L'accusé d'un rapport : le fuseau tel qu'il est rangé. */
@Serializable
public data class LocalTimeAckWire(val timeZone: String? = null)

/** `GET|PUT /me/device/time-zone/settings` (lecture) — partager mon heure locale avec mes Amis. Absent : oui. */
@Serializable
public data class LocalTimeEmitterSettingsWire(val sharingEnabled: Boolean = true)

/** Le corps de `PUT /me/device/time-zone/settings`, SANS défaut : l'encodeur tait les défauts et `{}` serait refusé. */
@Serializable
public data class LocalTimeEmitterSettingsBody(val sharingEnabled: Boolean)
