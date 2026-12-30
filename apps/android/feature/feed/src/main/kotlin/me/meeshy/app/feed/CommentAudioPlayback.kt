package me.meeshy.app.feed

import me.meeshy.sdk.model.playback.AudioPlaybackState
import me.meeshy.ui.component.audio.AudioPlayerState

/**
 * Le son d'un commentaire se lit sur le moteur partagé, comme l'audio d'un post (iOS `CommentMediaView` →
 * `CoordinatedAudioPlayer`, #21856) : un seul son à la fois, seule la pièce chargée porte sa progression.
 */
internal object CommentAudioPlayback {
    fun playerState(item: CommentMediaPreview, engine: AudioPlaybackState): AudioPlayerState {
        val declared = (item.durationMillis ?: 0).coerceAtLeast(0) / 1000.0
        val atRest = AudioPlayerState(
            durationSeconds = declared,
            presentation = item.audioPresentation,
            title = item.audioPresentation.shownName(item.fileName),
        )
        if (engine.attachmentId != item.id) return atRest
        return atRest.copy(
            isPlaying = engine.isPlaying,
            isLoading = engine.isLoading,
            liveFraction = engine.progress,
            liveElapsedSeconds = engine.currentTimeMs / 1000.0,
            durationSeconds = if (engine.durationMs > 0) engine.durationMs / 1000.0 else declared,
            speed = engine.speed,
        )
    }
}
