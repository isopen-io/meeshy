package me.meeshy.sdk.model.waveform

/** Les hôtes d'un anneau d'avancement audio. */
public enum class AudioRingHost {
    /** Le lecteur d'un message ou d'un commentaire (iOS `AudioPlayerPlayControl`). */
    PLAYER,
    /** L'échantillon de voix d'un profil (iOS `MeeshyWavePlayer`). */
    VOICE_SAMPLE,
    /** Le mini-lecteur sous les barres du haut (iOS `MiniAudioPlayerPlayGlyph`). */
    MINI_PLAYER,
    /** Le bouton lecture du plein écran audio (iOS `AudioFullscreenPage.playButton`). */
    FULLSCREEN,
    /** Le vocal d'une réponse citée (iOS `QuotedAudioPreview`). */
    QUOTED_REPLY,
}

/**
 * Où s'écrit le pourcentage d'un anneau (#21856), hôte par hôte comme iOS : SOUS l'anneau pour le lecteur
 * (`AudioPlayerPlayControl.percentBadge`), à midi SUR le trait pour l'échantillon de voix (`MeeshyWavePlayer.progressRing`),
 * nulle part pour le mini-lecteur, le plein écran et la réponse citée (`showsPercent: false`). [ABOVE] est la pastille
 * d'avant, que gardent les hôtes sans pendant iOS (vidéo, éditeur audio, bouton de la liste).
 */
public enum class AudioRingPercentPlacement {
    ABOVE,
    BELOW,
    ON_STROKE,
    NONE,
    ;

    public companion object {
        public fun of(host: AudioRingHost): AudioRingPercentPlacement = when (host) {
            AudioRingHost.PLAYER -> BELOW
            AudioRingHost.VOICE_SAMPLE -> ON_STROKE
            AudioRingHost.MINI_PLAYER, AudioRingHost.FULLSCREEN, AudioRingHost.QUOTED_REPLY -> NONE
        }
    }
}
