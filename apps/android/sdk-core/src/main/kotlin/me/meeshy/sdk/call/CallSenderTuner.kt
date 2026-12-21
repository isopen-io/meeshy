package me.meeshy.sdk.call

import me.meeshy.sdk.model.call.CallAudioBudget
import me.meeshy.sdk.model.call.CallVideoBudget
import org.webrtc.Priority
import org.webrtc.RtpSender
import timber.log.Timber

/**
 * L'actionneur des émetteurs d'un appel, miroir de iOS `WebRTCSenderEncoding` : ce que le profil de données et
 * l'échelle de qualité décident arrive sur les `RtpParameters` de CHAQUE encodage. La vidéo (débit, cadence,
 * réduction de résolution, priorité du réseau, ce que l'encodeur sacrifie d'abord) passe par [VideoSenderEncoding] ;
 * l'audio par [applyAudio] : plafond de débit, plancher de l'encodeur, priorité HAUTE (DSCP EF pour la voix). Chaque
 * écriture repart de paramètres frais ; sans encodage (émetteur pas encore négocié), rien n'est écrit et `false` est rendu.
 *
 * Chaque écriture se JOURNALISE (#24291, iOS « audio bitrate range applied via RtpEncodingParameters ») : chez
 * l'appelé, l'émetteur n'a d'encodage qu'une fois sa réponse posée, et le journal dit si le réglage est parti, s'il
 * attend la description locale, ou si libwebrtc l'a refusé.
 */
internal object CallSenderTuner {

    fun applyVideo(sender: RtpSender, budget: CallVideoBudget): Boolean {
        if (sender.parameters.encodings.isNullOrEmpty()) return deferred("video encoding")
        if (!VideoSenderEncoding.apply(sender, budget)) return refused("video encoding")
        Timber.i("Call sender: video encoding applied (max=%d bps, fps=%d, priority=high)", budget.maxBitrateBps, budget.maxFramerate)
        return true
    }

    fun applyAudio(sender: RtpSender, maxBitrateBps: Int): Boolean {
        val parameters = sender.parameters
        val encodings = parameters.encodings.orEmpty()
        if (encodings.isEmpty()) return deferred("audio bitrate")
        val minBitrateBps = minOf(CallAudioBudget.CODEC_FLOOR_BITRATE_BPS, maxBitrateBps)
        encodings.forEach { encoding ->
            encoding.maxBitrateBps = maxBitrateBps
            encoding.minBitrateBps = minBitrateBps
            encoding.networkPriority = Priority.HIGH
        }
        if (!sender.setParameters(parameters)) return refused("audio bitrate")
        Timber.i("Call sender: audio bitrate applied (max=%d bps, min=%d bps, priority=high)", maxBitrateBps, minBitrateBps)
        return true
    }

    private fun deferred(setting: String): Boolean {
        Timber.d("Call sender: %s deferred, no encoding before the local description", setting)
        return false
    }

    private fun refused(setting: String): Boolean {
        Timber.w("Call sender: %s refused by the sender", setting)
        return false
    }
}
