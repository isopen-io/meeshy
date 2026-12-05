package me.meeshy.ui.component.video

import androidx.compose.runtime.Stable
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters

/**
 * La prise que [ReelVideoSurface] tend à son hôte sur son lecteur vivant : de quoi dessiner une
 * barre de lecture et chercher dans le média, sans exposer le lecteur (ni media3) aux modules
 * fonctionnalité. Toutes les lectures se font sur le fil principal, celui du lecteur.
 */
@Stable
public class ReelPlayerHandle internal constructor(private val player: Player) {

    public val isPlaying: Boolean get() = player.isPlaying

    public fun positionMs(): Long = player.currentPosition

    /** `0` tant que la durée est inconnue (flux en cours de préparation). */
    public fun durationMs(): Long = player.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: 0L

    /** Largeur AFFICHÉE de l'image (pixels non carrés corrigés) ; `0` tant que la vidéo n'est pas lue. */
    public fun displayWidth(): Int = (player.videoSize.width * player.videoSize.pixelWidthHeightRatio).toInt()

    /** Hauteur de l'image ; `0` tant que la vidéo n'est pas lue. */
    public fun displayHeight(): Int = player.videoSize.height

    public fun seekTo(positionMs: Long) {
        player.seekTo(positionMs)
    }

    /** Reprépare le média après un échec de lecture ; la position est gardée. */
    public fun retry() {
        player.prepare()
    }

    /**
     * Un seek TOLÉRANT, pour parcourir une vidéo en pause au rythme du doigt : un seek exact à chaque mouvement gèlerait
     * sur la décompression du GOP. [endTolerantSeek] rend au lecteur son seek exact.
     */
    public fun seekTolerant(positionMs: Long, toleranceMs: Long) {
        (player as? ExoPlayer)?.setSeekParameters(SeekParameters(toleranceMs, toleranceMs))
        player.seekTo(positionMs)
    }

    public fun endTolerantSeek() {
        (player as? ExoPlayer)?.setSeekParameters(SeekParameters.DEFAULT)
    }

    /** Appelle [onChange] à chaque bascule lecture/pause ; la valeur retournée se désabonne. */
    public fun observePlaying(onChange: (Boolean) -> Unit): () -> Unit {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) = onChange(isPlaying)
        }
        player.addListener(listener)
        return { player.removeListener(listener) }
    }

    /**
     * Dit si le lecteur ATTEND des données (mise en mémoire tampon, premier chargement) : `true` d'abord pendant la
     * préparation, puis à chaque famine ; `false` dès qu'il peut jouer. Annoncé tout de suite à l'abonnement, puis à
     * chaque changement. La valeur retournée se désabonne.
     */
    public fun observeBuffering(onChange: (Boolean) -> Unit): () -> Unit {
        var last: Boolean? = null
        fun report() {
            val buffering = player.playbackState == Player.STATE_BUFFERING
            if (buffering != last) {
                last = buffering
                onChange(buffering)
            }
        }
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) = report()
        }
        player.addListener(listener)
        report()
        return { player.removeListener(listener) }
    }

    /**
     * Dit si le média porte une PISTE AUDIO, dès que le lecteur a lu ses pistes (immédiatement s'il les connaît
     * déjà) ; rien n'est annoncé avant : un fichier non sondé n'est ni sonore ni muet. La valeur retournée se
     * désabonne.
     */
    public fun observeAudioTrack(onChange: (Boolean) -> Unit): () -> Unit {
        fun report(tracks: Tracks) {
            if (tracks.groups.isNotEmpty()) onChange(tracks.groups.any { it.type == C.TRACK_TYPE_AUDIO })
        }
        val listener = object : Player.Listener {
            override fun onTracksChanged(tracks: Tracks) = report(tracks)
        }
        player.addListener(listener)
        report(player.currentTracks)
        return { player.removeListener(listener) }
    }
}
