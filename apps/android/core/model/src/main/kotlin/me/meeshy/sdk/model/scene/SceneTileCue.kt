package me.meeshy.sdk.model.scene

/**
 * Ce qu'une tuile de scène dit d'elle-même dans son coin (iOS `PostSceneMosaic.vignette`) : « son coupé » sur la page qui
 * joue une scène sonore gardée muette, le glyphe de lecture sur une scène animée au repos, rien sinon.
 */
enum class SceneTileCue {
    Muted,
    Play,
    None,
    ;

    companion object {
        fun of(playing: Boolean, mutedSound: Boolean, moves: Boolean): SceneTileCue = when {
            playing && mutedSound -> Muted
            !playing && moves -> Play
            else -> None
        }
    }
}
