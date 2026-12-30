package me.meeshy.sdk.model.media

import kotlin.math.floor
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.ContentOrigin

/**
 * Comment un audio se montre (#21179, planche « Quatre audios ») : sa forme de piste suit [AudioTrackShape] (#21701) ;
 * une copie de talkie et un message après un appel manqué disent en plus ce qu'ils sont en tête.
 * Une nature absente ou inconnue garde le rendu vocal : l'historique ne change pas d'apparence.
 */
enum class AudioPresentation {
    VOICE,
    FILE,
    TALKIE,
    VOICEMAIL,
    ;

    /**
     * Le talkie, la messagerie et le fichier disent ce qu'ils sont en tête ; le fichier y ajoute son nom (iOS
     * `AudioKindPresentation.Heading.file`, #21856). Le vocal reste nu.
     */
    val hasHeader: Boolean get() = this != VOICE

    /**
     * La note talkie n'affiche que son décompte, son pourcentage et sa durée totale (directive porteur du 2026-12-05,
     * #21856) : ni transcription ni « Transcrire ».
     */
    val showsTranscription: Boolean get() = this != TALKIE

    /** Même directive : la note talkie ne porte aucune puce, pas même la vitesse. */
    val showsSpeed: Boolean get() = this != TALKIE

    /** Le nom que le lecteur écrit : celui d'un fichier, `null` pour toute autre nature, dont le nom ne dit rien. */
    fun shownName(name: String?): String? = name?.trim()?.takeIf { it.isNotEmpty() && this == FILE }

    companion object {
        fun of(audioKind: String?): AudioPresentation = when (AudioKind.fromWire(audioKind)) {
            AudioKind.FILE -> FILE
            AudioKind.TALKIE -> TALKIE
            AudioKind.VOICEMAIL -> VOICEMAIL
            AudioKind.VOICE, null -> VOICE
        }
    }
}

/** Ce que déclarent les enregistreurs de l'app (#21179) : une capture, avec sa nature. */
object AudioCaptureProvenance {
    val VOICE: UploadProvenance = UploadProvenance(ContentOrigin.CAPTURED, AudioKind.VOICE)
    val TALKIE: UploadProvenance = UploadProvenance(ContentOrigin.CAPTURED, AudioKind.TALKIE)
    val VOICEMAIL: UploadProvenance = UploadProvenance(ContentOrigin.CAPTURED, AudioKind.VOICEMAIL)

    /** Le message laissé après l'appel [callId] resté sans réponse (#21180) : une capture qui nomme son appel. */
    fun voicemail(callId: String): UploadProvenance = VOICEMAIL.copy(voicemailCallId = callId)
}

/** Un audio sans nature dite : capturé dans l'app, c'est un vocal ; choisi, collé ou partagé, c'est un fichier. */
fun UploadProvenance.withAudioKindFor(mimeType: String?): UploadProvenance {
    if (audioKind != null || mimeType?.lowercase()?.startsWith("audio/") != true) return this
    return copy(audioKind = if (origin == ContentOrigin.CAPTURED) AudioKind.VOICE else AudioKind.FILE)
}

/** La durée d'un fichier audio : « 4:05 », et « 1:52:08 » au-delà d'une heure ; `null` pour une durée invalide. */
fun formatLongMediaDuration(seconds: Double?): String? {
    if (seconds == null || seconds.isNaN() || seconds.isInfinite() || seconds < 0) return null
    val total = floor(seconds).toLong()
    if (total < SECONDS_PER_HOUR) return formatMediaDuration(seconds)
    val minutes = (total % SECONDS_PER_HOUR) / 60
    val rest = total % 60
    return "${total / SECONDS_PER_HOUR}:${minutes.toString().padStart(2, '0')}:${rest.toString().padStart(2, '0')}"
}

private const val SECONDS_PER_HOUR = 3600L

/**
 * Les horloges de la note talkie (#21856, #21934) : la durée totale, toujours écrite, et le DÉCOMPTE du temps de
 * lecture restant, signé « - », qui ne s'écrit qu'une fois la lecture partie (iOS
 * `AudioWaveformChipLaw.progressOnlyCountdown`) : au repos il répéterait la durée totale. Une durée inconnue n'en
 * affiche aucune.
 */
data class AudioTalkieClocks(val remaining: String?, val total: String) {
    companion object {
        fun of(durationSeconds: Double, elapsedSeconds: Double): AudioTalkieClocks? {
            if (durationSeconds.isNaN() || durationSeconds.isInfinite() || durationSeconds <= 0.0) return null
            val elapsed = if (elapsedSeconds.isNaN() || elapsedSeconds < 0.0) 0.0 else elapsedSeconds
            val total = formatLongMediaDuration(durationSeconds) ?: return null
            if (elapsed <= 0.0) return AudioTalkieClocks(remaining = null, total = total)
            val remaining = (durationSeconds - elapsed).coerceAtLeast(0.0)
            return AudioTalkieClocks(remaining = "-" + (formatLongMediaDuration(remaining) ?: return null), total = total)
        }
    }
}
