package me.meeshy.sdk.model.sleep

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/**
 * LE SOMMEIL DÉDUIT (#18740, TEL-04), côté Android — la lecture Kotlin de `packages/shared/types/sleep.ts`. Même forme
 * qu'« en appel » (#18753). C'est l'APPAREIL qui déduit ([SleepInference]) ou la personne qui corrige ; la passerelle
 * juge, range et relaie. JAMAIS un message de conversation, ni un push : l'en-tête d'un direct, la fiche, le profil, et
 * la SyncPill quand un réveil s'annonce.
 *
 * Les charges DESCENDANTES sont tolérantes : un champ inconnu est ignoré, une annonce d'un genre inconnu est écartée et
 * une source inconnue se lit déduite. Un état porte `expiresAt` : passé ce délai, il ne s'affiche plus.
 */
public enum class SleepStateValue(public val wire: String) {
    ASLEEP("asleep"),
    AWAKE("awake");

    public companion object {
        public fun of(wire: String?): SleepStateValue? = entries.firstOrNull { it.wire == wire }
    }
}

/** D'où vient l'état : déduit par l'appareil, ou corrigé à la main. Inconnu : déduit (`.catch('inferred')` du schéma). */
public enum class SleepSource(public val wire: String) {
    INFERRED("inferred"),
    MANUAL("manual");

    public companion object {
        public fun of(wire: String?): SleepSource = entries.firstOrNull { it.wire == wire } ?: INFERRED
    }
}

public enum class SleepAnnouncementKind(public val wire: String) {
    WOKE("woke");

    public companion object {
        public fun of(wire: String?): SleepAnnouncementKind? = entries.firstOrNull { it.wire == wire }
    }
}

/** L'état servi d'UNE personne : dort ou réveillé·e, depuis quand (arrondi aux 5 minutes), et quand il cesse d'être servi. */
public data class SleepState(
    val userId: String,
    val state: SleepStateValue,
    val sinceMillis: Long,
    val source: SleepSource,
    val expiresAtMillis: Long,
) {
    public fun isLiveAt(nowMillis: Long): Boolean = nowMillis < expiresAtMillis
}

/** Une annonce : c'est elle, et elle seule, qui fait défiler la SyncPill. */
public data class SleepAnnouncement(val kind: SleepAnnouncementKind, val atMillis: Long)

public sealed interface SleepEvent {
    public val userId: String
    public val announcement: SleepAnnouncement?

    /** `sleep:updated` — l'état servi REMPLACE celui tenu. */
    public data class Updated(val state: SleepState, override val announcement: SleepAnnouncement?) : SleepEvent {
        override val userId: String get() = state.userId
    }

    /** `sleep:cleared` — l'état ne m'est plus servi : il disparaît. */
    public data class Cleared(override val userId: String) : SleepEvent {
        override val announcement: SleepAnnouncement? get() = null
    }
}

private fun String?.epochMillis(): Long? = this?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

private fun String?.servedId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

@Serializable
public data class SleepAnnouncementWire(val kind: String? = null, val at: String? = null) {
    public fun served(): SleepAnnouncement? {
        val servedKind = SleepAnnouncementKind.of(kind) ?: return null
        val instant = at.epochMillis() ?: return null
        return SleepAnnouncement(servedKind, instant)
    }
}

@Serializable
public data class SleepStateWire(
    val userId: String? = null,
    val state: String? = null,
    val since: String? = null,
    val source: String? = null,
    val expiresAt: String? = null,
) {
    /** L'état borné, ou `null` hors contrat (identité absente, état inconnu, date illisible). */
    public fun served(): SleepState? {
        val id = userId.servedId() ?: return null
        val value = SleepStateValue.of(state) ?: return null
        val start = since.epochMillis() ?: return null
        val expiry = expiresAt.epochMillis() ?: return null
        return SleepState(id, value, start, SleepSource.of(source), expiry)
    }
}

/** `sleep:updated` — l'état servi, et l'annonce du réveil quand je suis en conversation avec la personne. */
@Serializable
public data class SleepUpdatedWire(
    val userId: String? = null,
    val state: SleepStateWire? = null,
    val announcement: SleepAnnouncementWire? = null,
) {
    public fun served(): SleepEvent.Updated? {
        val servedState = state?.served() ?: return null
        if (userId != null && userId != servedState.userId) return null
        return SleepEvent.Updated(servedState, announcement?.served())
    }
}

/** `sleep:cleared` — l'état disparaît. */
@Serializable
public data class SleepClearedWire(val userId: String? = null) {
    public fun served(): SleepEvent.Cleared? = userId.servedId()?.let(SleepEvent::Cleared)
}

/** `GET /relations/sleep` — les états servis. Un élément illisible est écarté, pas fatal. */
@Serializable
public data class SleepSnapshotWire(val items: List<JsonElement> = emptyList()) {
    public fun served(json: Json): List<SleepState> = items.mapNotNull { item ->
        runCatching { json.decodeFromJsonElement(SleepStateWire.serializer(), item) }.getOrNull()?.served()
    }
}

/** Le corps de `POST /me/device/sleep` : un état, son début, sa source — rien d'autre (le schéma serveur est strict). */
@Serializable
public data class SleepReportBody(val state: String, val since: String, val source: String) {
    public companion object {
        public fun of(state: SleepStateValue, sinceMillis: Long, source: SleepSource): SleepReportBody =
            SleepReportBody(state.wire, Instant.ofEpochMilli(sinceMillis).toString(), source.wire)
    }
}

/** L'accusé d'un rapport : `recorded = false` quand rien n'a été rangé. */
@Serializable
public data class SleepReportAckWire(val recorded: Boolean = false)

/** L'accord GLOBAL, tel qu'il est servi. */
public data class SleepConsent(val consentedAt: String?, val consentVersion: String?, val currentVersion: String?) {
    /** Daté ET donné sur la version COURANTE du texte : un texte changé se reconsent. */
    public val isCurrent: Boolean get() = consentedAt != null && currentVersion != null && consentVersion == currentVersion
}

/** `GET|PUT /me/device/sleep/settings` (lecture). */
@Serializable
public data class SleepConsentWire(
    val consentedAt: String? = null,
    val consentVersion: String? = null,
    val currentVersion: String? = null,
) {
    public fun served(): SleepConsent = SleepConsent(consentedAt.servedId(), consentVersion.servedId(), currentVersion.servedId())
}

/** L'accord, SANS défaut : l'encodeur tait les défauts, et le schéma strict refuserait un `consented` absent. */
@Serializable
public data class SleepConsentGrantBody(val consented: Boolean, val version: String) {
    public companion object {
        public fun of(version: String): SleepConsentGrantBody = SleepConsentGrantBody(consented = true, version = version)
    }
}

/** Le retrait : `{ consented: false }`, rien d'autre. */
@Serializable
public data class SleepConsentWithdrawBody(val consented: Boolean) {
    public companion object {
        public fun of(): SleepConsentWithdrawBody = SleepConsentWithdrawBody(consented = false)
    }
}

/** `GET|PUT /relations/:userId/sleep/settings` — ce que JE partage à l'autre. Absent : fermé (aucun défaut). */
@Serializable
public data class SleepPersonSettingsWire(val userId: String? = null, val shared: Boolean = false)

/** Le corps de `PUT /relations/:userId/sleep/settings` (strict : `shared` seul). */
@Serializable
public data class SleepPersonSettingsBody(val shared: Boolean)

/** Les refus de la passerelle que le client distingue ; [dropsReport] : ce rapport ne passera jamais, inutile de le retenter. */
public enum class SleepRefusal(public val code: String, public val dropsReport: Boolean) {
    CONSENT_REQUIRED("SLEEP_CONSENT_REQUIRED", dropsReport = false),
    MINOR("SLEEP_CONSENT_MINOR", dropsReport = false),
    VERSION_STALE("SLEEP_CONSENT_VERSION_STALE", dropsReport = false),
    TOO_OLD("SLEEP_REPORT_TOO_OLD", dropsReport = true),
    IN_FUTURE("SLEEP_REPORT_IN_FUTURE", dropsReport = true),
    BUSY("SLEEP_BUSY", dropsReport = false);

    public companion object {
        public fun of(code: String?): SleepRefusal? = entries.firstOrNull { it.code == code }
    }
}
