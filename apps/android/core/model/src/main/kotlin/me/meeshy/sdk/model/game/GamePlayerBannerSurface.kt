package me.meeshy.sdk.model.game

/**
 * **Le reflet du bandeau du joueur** (#21585) — MIROIR de `PlayerBannerSlot.present` iOS
 * (`apps/ios/Meeshy/Features/Game/PlayerBannerHost.swift`) : il traverse l'anneau UNE fois quand le bandeau montre un
 * niveau plus haut que celui qu'il montrait. Un bandeau qui arrive ou qui s'en va n'en fait passer aucun. Sous
 * « Supprimer les animations », l'hôte ne le joue pas.
 */
public object GamePlayerBannerSheen {
    /** La traversée (iOS `easeInOut(duration: 0.9)`). */
    public const val DURATION_MS: Int = 900

    public fun plays(previous: GamePlayerBanner?, next: GamePlayerBanner?): Boolean =
        previous != null && next != null && next.level > previous.level
}

/**
 * **La bannière de profil sous le bandeau** (#9536, #21585) — MIROIR de `PlayerBannerView.backdropLayer` iOS : l'image
 * de profil du joueur, posée en translucide sous les informations. Le petit texte passe alors à l'encre : une image,
 * même translucide, lui prend le contraste que l'aplat lui garantissait (iOS `detailColor(palette:overBackdrop:)`).
 */
public object GamePlayerBannerBackdrop {
    /** iOS `PlayerBannerView.backdropOpacity`. */
    public const val OPACITY: Float = 0.3f

    /** L'adresse à poser, ou `null` : un joueur sans bannière de profil garde l'aplat seul. */
    public fun of(url: String?): String? = url?.takeIf { it.isNotBlank() }
}
