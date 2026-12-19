package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.GamePlayerBanner.Piece
import org.junit.Test

/**
 * La disposition du bandeau du joueur, miroir de `PlayerBannerView` iOS (`compactRow`, `middle`, `selectableLayout`) :
 * le rang en tête, puis le niveau et les étincelles, et au milieu deux lignes dans l'ordre des pièces (#21581).
 */
class GamePlayerBannerLayoutTest {

    private fun banner(
        level: Int = 12,
        score: Long = 900,
        meeshes: Int? = null,
        rank: GamePlayerBanner.Rank? = null,
        league: GamePlayerBanner.League? = null,
        flame: GamePlayerBanner.Flame? = null,
        trophies: Int? = null,
        dailyMission: GamePlayerBanner.DailyMission? = null,
        season: GamePlayerBanner.Season? = null,
        treasury: TreasuryTierKey? = null,
        attention: GameAttention = GameAttention.None,
    ) = GamePlayerBanner(
        level = level, tier = LevelTierKey.entries.first(), progress = 0.4, score = score, nextLevel = level + 1,
        pointsToNext = 200, meeshes = meeshes, rank = rank, league = league, flame = flame, trophies = trophies,
        dailyMission = dailyMission, season = season, treasury = treasury, attention = attention,
    )

    private val full = banner(
        meeshes = 3,
        rank = GamePlayerBanner.Rank(rank = GloryRank.entries[1], division = 2),
        league = GamePlayerBanner.League(league = LeagueKey.entries.first(), place = 4),
        flame = GamePlayerBanner.Flame(form = FlameFormKey.Braise, days = 5),
        trophies = 2,
        dailyMission = GamePlayerBanner.DailyMission(done = 1, total = 3),
        season = GamePlayerBanner.Season(number = 1),
        treasury = TreasuryTierKey.Coffre,
        attention = GameAttention(chestReady = true, flameAtRisk = false),
    )

    @Test
    fun `le rang en tete, puis le niveau et la jauge des etincelles`() {
        val layout = GamePlayerBannerLayout.of(full)

        assertThat(layout.rank).isTrue()
        assertThat(layout.level).isTrue()
        assertThat(layout.sparks).isTrue()
        assertThat(layout.sparksAsGauge).isTrue()
    }

    @Test
    fun `le milieu dit les Meeshes et la Flamme en haut, le Reve, l Offrande, la ligue et l Heritage dessous`() {
        val layout = GamePlayerBannerLayout.of(full)

        assertThat(layout.middleTop).containsExactly(Piece.Meesh, Piece.Flame).inOrder()
        assertThat(layout.middleBottom).containsExactly(Piece.Mission, Piece.Offering, Piece.League, Piece.Treasury).inOrder()
    }

    @Test
    fun `trophees et saison ne tiennent pas dans la rangee compacte mais passent a la ligne en grande police`() {
        val layout = GamePlayerBannerLayout.of(full)

        assertThat(layout.middleTop + layout.middleBottom).containsNoneOf(Piece.Trophies, Piece.Season)
        assertThat(layout.flowing).containsExactly(
            Piece.Meesh, Piece.League, Piece.Flame, Piece.Trophies, Piece.Mission, Piece.Offering, Piece.Treasury, Piece.Season,
        ).inOrder()
        assertThat(layout.flowing).containsNoneOf(Piece.Rank, Piece.Level, Piece.Sparks)
    }

    @Test
    fun `chaque piece du milieu est une piece qui existe`() {
        val layout = GamePlayerBannerLayout.of(full)

        assertThat(full.pieces).containsAtLeastElementsIn(layout.middleTop + layout.middleBottom)
        assertThat((layout.middleTop + layout.middleBottom).toSet()).isEqualTo(full.pieces.filter { it in GamePlayerBannerLayout.MIDDLE }.toSet())
    }

    @Test
    fun `au niveau 1 les etincelles se disent par leur seul total, sans anneau ni rang`() {
        val layout = GamePlayerBannerLayout.of(banner(level = 1, score = 40))

        assertThat(layout.rank).isFalse()
        assertThat(layout.level).isFalse()
        assertThat(layout.sparks).isTrue()
        assertThat(layout.sparksAsGauge).isFalse()
        assertThat(layout.middleTop).isEmpty()
        assertThat(layout.middleBottom).isEmpty()
        assertThat(layout.flowing).isEmpty()
    }

    @Test
    fun `sans Offrande prete le milieu ne la montre pas`() {
        val layout = GamePlayerBannerLayout.of(banner(dailyMission = GamePlayerBanner.DailyMission(done = 2, total = 3)))

        assertThat(layout.middleBottom).containsExactly(Piece.Mission)
    }
}
