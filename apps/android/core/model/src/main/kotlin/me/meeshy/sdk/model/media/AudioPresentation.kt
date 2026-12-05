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

    /** Le talkie et la messagerie disent ce qu'ils sont en tête ; le fichier porte son titre dans sa capsule (#21701). */
    val hasHeader: Boolean get() = this == TALKIE || this == VOICEMAIL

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
