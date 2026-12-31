package me.meeshy.sdk.model.net

import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ReferenceAccess

/**
 * CE QUE LE SERVEUR VIENT DE DIRE DE CHAQUE PUBLICATION (#26655) — rouverte, elle ne se relit pas tant que sa lecture a
 * moins de [REOPENED_MS] et que rien n'a pu la changer sans se dire : la connexion ([span]) tient sans coupure depuis
 * cette lecture, et c'est toujours au même lecteur ([reader] : compte et langues) qu'elle répond. La règle des trois
 * clients (web `publication-detail.ts`, iOS `PublicationReads.swift`).
 *
 * La lecture se note AVANT la requête : une coupure ou un changement reçu pendant l'aller-retour la défait aussi.
 */
public class PublicationReads(
    private val span: () -> Any?,
    private val reader: () -> Any?,
    private val nowMillis: () -> Long,
) {
    /** Une lecture partie du serveur ; [settle] la garde si rien ne l'a défaite entre-temps. */
    public class Reading internal constructor(internal val at: Long, internal val span: Any?, internal val reader: Any?) {
        internal var settled: Boolean = false
    }

    private val readings = object : LinkedHashMap<String, Reading>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Reading>?): Boolean = size > CAPACITY
    }

    @Synchronized
    public fun begin(postId: String): Reading {
        val reading = Reading(nowMillis(), span(), reader())
        readings.remove(postId)
        readings[postId] = reading
        return reading
    }

    @Synchronized
    public fun settle(reading: Reading, served: ApiPost) {
        if (readings[served.id] !== reading) return
        if (isGuarded(served)) readings.remove(served.id) else reading.settled = true
    }

    /** Un évènement a changé [postId] : la prochaine ouverture la relit. */
    @Synchronized
    public fun forget(postId: String) {
        readings.remove(postId)
    }

    @Synchronized
    public fun clear(): Unit = readings.clear()

    @Synchronized
    public fun isFresh(postId: String): Boolean {
        val reading = readings[postId] ?: return false
        return reading.settled && reading.span != null && reading.span == span() && reading.reader == reader() &&
            nowMillis() - reading.at in 0 until REOPENED_MS
    }

    public companion object {
        public const val REOPENED_MS: Long = 5 * 60_000L
        private const val CAPACITY = 64

        /** Protégée, ou qui s'éteint : relue à chaque ouverture. */
        internal fun isGuarded(post: ApiPost): Boolean =
            post.expiresAt != null || post.copiesEphemeralSource ||
                (post.referenceAccess ?: ReferenceAccess.NONE) != ReferenceAccess.NONE ||
                post.repostOf?.let { it.expiresAt != null || it.copiesEphemeralSource } == true
    }
}
