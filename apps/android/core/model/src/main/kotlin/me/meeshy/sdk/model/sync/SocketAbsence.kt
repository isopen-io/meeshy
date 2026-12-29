package me.meeshy.sdk.model.sync

/**
 * L'absence de la socket que la liste n'a pas encore rattrapée (#26651, miroir de `ServedThreadWindows.absence()` iOS).
 * Connectée, la socket apporte elle-même les messages : joindre les fenêtres à la liste les renverrait. Après une vraie
 * absence, elles remplacent une lecture par fil changé. Le lancement est une absence ; une coupure courte n'en est pas une.
 */
class SocketAbsence(private val now: () -> Long) {
    private val lock = Any()
    private var isLive = false
    private var awaySince: Long? = LAUNCH

    fun connected() = synchronized(lock) {
        isLive = true
        if (awaySince?.let { now() - it < SHORT_MILLIS } == true) awaySince = null
    }

    fun disconnected() = synchronized(lock) {
        if (isLive && awaySince == null) awaySince = now()
        isLive = false
    }

    fun since(): Long? = synchronized(lock) { awaySince?.takeIf { isLive || now() - it >= SHORT_MILLIS } }

    /** La liste a rattrapé l'absence commencée à [since] ; une coupure survenue depuis reste à rattraper. */
    fun caughtUp(since: Long) = synchronized(lock) {
        if (awaySince == since) awaySince = null
    }

    companion object {
        /** En deçà, la coupure n'a pas laissé dix fils changer. */
        const val SHORT_MILLIS: Long = 60_000

        private const val LAUNCH = 0L
    }
}
