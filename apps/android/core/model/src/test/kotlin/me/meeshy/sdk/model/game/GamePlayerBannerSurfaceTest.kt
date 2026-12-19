package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Ce qui habille le bandeau du joueur (#21585) — miroir de `PlayerBannerSlot.present` et de
 * `PlayerBannerView.backdropOpacity` iOS : le reflet ne passe qu'au franchissement d'un niveau, et la bannière de
 * profil ne se pose que si le joueur en a une.
 */
class GamePlayerBannerSurfaceTest {

    private val banner = GamePlayerBanner(
        level = 12, tier = LevelTierKey.entries.first(), progress = 0.4, score = 900, nextLevel = 13, pointsToNext = 200,
    )

    @Test
    fun `le reflet passe quand le bandeau montre un niveau plus haut que celui qu il montrait`() {
        assertThat(GamePlayerBannerSheen.plays(previous = banner, next = banner.copy(level = 13))).isTrue()
    }

    @Test
    fun `le meme niveau, ou un niveau plus bas, ne fait passer aucun reflet`() {
        assertThat(GamePlayerBannerSheen.plays(previous = banner, next = banner.copy(progress = 0.9))).isFalse()
        assertThat(GamePlayerBannerSheen.plays(previous = banner, next = banner.copy(level = 11))).isFalse()
    }

    @Test
    fun `un bandeau qui arrive ou qui s en va ne fait passer aucun reflet`() {
        assertThat(GamePlayerBannerSheen.plays(previous = null, next = banner.copy(level = 40))).isFalse()
        assertThat(GamePlayerBannerSheen.plays(previous = banner, next = null)).isFalse()
    }

    @Test
    fun `le reflet traverse l anneau une seule fois, en neuf dixiemes de seconde, comme sur iOS`() {
        assertThat(GamePlayerBannerSheen.DURATION_MS).isEqualTo(900)
    }

    @Test
    fun `la banniere de profil se pose en translucide, a trente pour cent`() {
        assertThat(GamePlayerBannerBackdrop.OPACITY).isEqualTo(0.3f)
    }

    @Test
    fun `sans banniere de profil, rien ne passe sous les informations`() {
        assertThat(GamePlayerBannerBackdrop.of(null)).isNull()
        assertThat(GamePlayerBannerBackdrop.of("")).isNull()
        assertThat(GamePlayerBannerBackdrop.of("   ")).isNull()
        assertThat(GamePlayerBannerBackdrop.of("/u/banner.jpg")).isEqualTo("/u/banner.jpg")
    }
}
