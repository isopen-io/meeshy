package me.meeshy.sdk.model.call

/**
 * #24130 — un médium que `call:media-toggled` (ou mon propre geste) fait basculer, et les deux lignes du journal qui le disent.
 * Une valeur de fil inconnue n'est pas un médium : rien ne s'écrit.
 */
enum class CallMediaChannel(val wire: String) {
    AUDIO("audio"),
    VIDEO("video"),
    SCREEN("screen"),
    ;

    fun journalKind(enabled: Boolean): CallCaptureKind = when (this) {
        AUDIO -> if (enabled) CallCaptureKind.AUDIO_ON else CallCaptureKind.AUDIO_OFF
        VIDEO -> if (enabled) CallCaptureKind.VIDEO_ON else CallCaptureKind.VIDEO_OFF
        SCREEN -> if (enabled) CallCaptureKind.SCREEN_SHARE_STARTED else CallCaptureKind.SCREEN_SHARE_STOPPED
    }

    companion object {
        fun fromWire(raw: String?): CallMediaChannel? = entries.firstOrNull { it.wire == raw }
    }
}

/**
 * #24130 — un geste de l'appel n'entre au journal vivant qu'à une TRANSITION réelle, miroir de `mediaChanged`
 * (`services/gateway/src/services/calls/callCaptureJournal.ts`) pour que le journal vivant et le journal persisté disent
 * la même chose. Le partageur ré-annonce son partage à chaque arrivée, un rejoin ré-annonce micro et caméra : ces
 * ré-annonces n'écrivent rien. Chaque personne et chaque famille gardent leur propre état ; le micro part ouvert, le
 * partage et l'enregistrement d'écran éteints, et la caméra n'a pas d'état de départ connu (appel vocal ou vidéo) : son
 * premier geste s'écrit toujours. Une sorte hors famille (capture ponctuelle, bornes de l'enregistrement consenti)
 * s'écrit toujours. Valeur immuable : chaque geste rend un nouveau registre.
 */
data class CallMediaJournalLedger(private val last: Map<String, CallCaptureKind> = emptyMap()) {

    /** Le registre après le geste, et la ligne à écrire (`null` : une ré-annonce, rien ne s'écrit). */
    data class Step(val ledger: CallMediaJournalLedger, val line: CallCaptureKind?)

    private enum class Family(val kinds: Set<CallCaptureKind>, val initial: CallCaptureKind?) {
        RECORDING(setOf(CallCaptureKind.RECORDING, CallCaptureKind.RECORDING_STOPPED), CallCaptureKind.RECORDING_STOPPED),
        SHARE(setOf(CallCaptureKind.SCREEN_SHARE_STARTED, CallCaptureKind.SCREEN_SHARE_STOPPED), CallCaptureKind.SCREEN_SHARE_STOPPED),
        AUDIO(setOf(CallCaptureKind.AUDIO_OFF, CallCaptureKind.AUDIO_ON), CallCaptureKind.AUDIO_ON),
        VIDEO(setOf(CallCaptureKind.VIDEO_OFF, CallCaptureKind.VIDEO_ON), null),
        ;

        companion object {
            fun of(kind: CallCaptureKind): Family? = entries.firstOrNull { kind in it.kinds }
        }
    }

    /** `call:media-toggled` (ou mon geste) : la ligne de la bascule, si c'en est une. */
    fun toggled(who: String, mediaType: String, enabled: Boolean): Step {
        val channel = CallMediaChannel.fromWire(mediaType) ?: return Step(this, null)
        return noting(who, channel.journalKind(enabled))
    }

    /** Une sorte du journal dite par [who] : écrite si elle change l'état de sa famille, ou si elle n'en a pas. */
    fun noting(who: String, kind: CallCaptureKind): Step {
        val family = Family.of(kind) ?: return Step(this, kind)
        if (who.isBlank()) return Step(this, null)
        val key = "$who\u0000${family.name}"
        val before = last[key] ?: family.initial
        if (before == kind) return Step(this, null)
        return Step(copy(last = last + (key to kind)), kind)
    }
}
