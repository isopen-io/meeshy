package me.meeshy.sdk.model.fullscreen

/**
 * Le déplacement dans une vidéo plein écran : la piste se glisse (fraction visée → position), le lecteur rend sa position
 * (position → fraction dessinée), le double toucher latéral saute de dix secondes ([MediaStageSeek]).
 */
public object VideoScrub {
    /** La tolérance d'un seek pendant le glissement : l'image suit le doigt sans décompresser chaque GOP. */
    public const val SEEK_TOLERANCE_MS: Long = 250L

    public fun positionMs(fraction: Double, durationMs: Long): Long {
        if (durationMs <= 0 || fraction.isNaN()) return 0L
        return (fraction.coerceIn(0.0, 1.0) * durationMs).toLong()
    }

    public fun fraction(positionMs: Long, durationMs: Long): Float {
        if (durationMs <= 0) return 0f
        return (positionMs.toFloat() / durationMs).coerceIn(0f, 1f)
    }

    public fun jumpTargetMs(jump: MediaStageSeek.Jump?): Long? = jump?.let { (it.to * 1000).toLong() }
}
