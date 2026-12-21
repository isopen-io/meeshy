package me.meeshy.sdk.call

import me.meeshy.sdk.model.call.CallAudioBudget
import me.meeshy.sdk.model.call.CallVideoBudget
import me.meeshy.sdk.model.call.screenshare.VideoDegradation
import org.webrtc.Priority
import org.webrtc.RtpParameters
import org.webrtc.RtpParameters.DegradationPreference
import org.webrtc.RtpSender
import timber.log.Timber

/**
 * L'actionneur des émetteurs d'un appel, miroir de iOS `WebRTCSenderEncoding` : ce que le profil de données et
 * l'échelle de qualité décident arrive sur les `RtpParameters` de CHAQUE encodage. La vidéo (débit, cadence,
 * réduction de résolution, priorité du réseau, ce que l'encodeur sacrifie d'abord) par [applyVideo] ;
 * l'audio par [applyAudio] : plafond de débit, plancher de l'encodeur, priorité HAUTE (DSCP EF pour la voix). Chaque
 * écriture repart de paramètres frais ; sans encodage (émetteur pas encore négocié), rien n'est écrit et `false` est rendu.
 *
 * Chaque écriture se JOURNALISE (#24291, iOS « audio bitrate range applied via RtpEncodingParameters ») : chez
 * l'appelé, l'émetteur n'a d'encodage qu'une fois sa réponse posée, et le journal dit si le réglage est parti, s'il
 * attend la description locale, ou si libwebrtc l'a refusé.
 */
internal object CallSenderTuner {

    fun applyVideo(sender: RtpSender, budget: CallVideoBudget): Boolean {
        val written = write(sender, "video encoding") { parameters, encodings ->
            parameters.degradationPreference = budget.degradation.toRtc()
            encodings.forEach { encoding ->
                encoding.maxBitrateBps = budget.maxBitrateBps
                encoding.maxFramerate = budget.maxFramerate
                encoding.scaleResolutionDownBy = maxOf(1.0, budget.scaleResolutionDownBy)
                encoding.networkPriority = Priority.HIGH
            }
        }
        if (!written) return false
        Timber.i("Call sender: video encoding applied (max=%d bps, fps=%d, priority=high)", budget.maxBitrateBps, budget.maxFramerate)
        return true
    }

    fun applyAudio(sender: RtpSender, maxBitrateBps: Int): Boolean {
        val minBitrateBps = minOf(CallAudioBudget.CODEC_FLOOR_BITRATE_BPS, maxBitrateBps)
        val written = write(sender, "audio bitrate") { _, encodings ->
            encodings.forEach { encoding ->
                encoding.maxBitrateBps = maxBitrateBps
                encoding.minBitrateBps = minBitrateBps
                encoding.networkPriority = Priority.HIGH
            }
        }
        if (!written) return false
        Timber.i("Call sender: audio bitrate applied (max=%d bps, min=%d bps, priority=high)", maxBitrateBps, minBitrateBps)
        return true
    }

    /** Une seule lecture des paramètres frais, puis l'écriture ; sans encodage on attend, refusée on le dit. */
    private inline fun write(
        sender: RtpSender,
        setting: String,
        change: (RtpParameters, List<RtpParameters.Encoding>) -> Unit,
    ): Boolean {
        val parameters = sender.parameters
        val encodings = parameters.encodings.orEmpty()
        if (encodings.isEmpty()) return deferred(setting)
        change(parameters, encodings)
        return sender.setParameters(parameters) || refused(setting)
    }

    private fun deferred(setting: String): Boolean {
        Timber.d("Call sender: %s deferred, no encoding before the local description", setting)
        return false
    }

    private fun refused(setting: String): Boolean {
        Timber.w("Call sender: %s refused by the sender", setting)
        return false
    }

    private fun VideoDegradation.toRtc(): DegradationPreference = when (this) {
        VideoDegradation.Disabled -> DegradationPreference.DISABLED
        VideoDegradation.MaintainFramerate -> DegradationPreference.MAINTAIN_FRAMERATE
        VideoDegradation.MaintainResolution -> DegradationPreference.MAINTAIN_RESOLUTION
        VideoDegradation.Balanced -> DegradationPreference.BALANCED
    }
}
