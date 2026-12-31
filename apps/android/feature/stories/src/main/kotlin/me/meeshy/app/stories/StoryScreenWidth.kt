package me.meeshy.app.stories

/**
 * Le petit côté de l'écran, en pixels (#26656) : une scène 9:16 n'est jamais plus large, et il ne change pas quand l'appareil
 * tourne. Le plateau et le lecteur lisent la même mesure, donc élisent la même adresse pour une même image.
 */
fun interface StoryScreenWidth {
    fun px(): Int

    companion object {
        /** Écran inconnu : les images gardent leur adresse d'origine. */
        val Unknown: StoryScreenWidth = StoryScreenWidth { 0 }
    }
}
