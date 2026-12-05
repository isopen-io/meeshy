package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.progression.ProgressionConceptModel
import org.junit.Test

/**
 * Miroir des témoins iOS `PlayerBannerTests` (#18230, #21001) : le bandeau dit chaque pièce dans son ordre, le rang en
 * tête, et ne dit jamais ce qui n'existe pas.
 */
class GamePlayerBannerCopyTest {

    private fun banner(
        level: Int = 12,
        score: Long = 900,
        prestige: Int = 0,
        nextLevel: Int? = level + 1,
        pointsToNext: Long? = 200,
        levelCap: Int? = null,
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
        level = level, tier = LevelTierKey.Eclat, progress = 0.78, prestige = prestige, score = score, nextLevel = nextLevel,
        pointsToNext = pointsToNext, levelCap = levelCap, meeshes = meeshes, rank = rank, league = league, flame = flame,
        trophies = trophies, dailyMission = dailyMission, season = season, treasury = treasury, attention = attention,
    )

    private val conteur = GamePlayerBanner.Rank(
        rank = GloryRank.Conteur, division = 3, glory = 12_000, progress = 0.4, gloryMissing = 466,
        next = GloryStep(rank = GloryRank.Conteur, division = 2, division5 = 2, minGlory = 12_466),
    )

    private val everything = banner(
        meeshes = 12,
        rank = conteur,
        league = GamePlayerBanner.League(LeagueKey.Jade, place = 4),
        flame = GamePlayerBanner.Flame(FlameFormKey.entries.first(), days = 23),
        trophies = 4,
        dailyMission = GamePlayerBanner.DailyMission(done = 1, total = 3),
        season = GamePlayerBanner.Season(1),
        treasury = TreasuryTierKey.Bourse,
        attention = GameAttention(chestReady = true, flameAtRisk = false),
    )

    private fun parts(text: GameText): List<GameText> {
        assertThat(text.key).isEqualTo(GameTextKey.JoinedByBannerSeparator)
        return text.args.map { (it as GameTextArg.Nested).text }
    }

    private val light = GameText.of(GameTextKey.BannerLight, GameTextArg.Count(12))

    @Test
    fun `la phrase entiere dit chaque piece dans l ordre du bandeau, le rang en tete`() {
        val said = parts(GamePlayerBannerCopy.accessibilityLabel(everything))

        assertThat(said).containsExactly(
            ProgressionConceptModel.rankLabel(GloryRank.Conteur, 3),
            light,
            GameCopyLaws.tierName(LevelTierKey.Eclat),
            GameText.of(GameTextKey.BannerToNext, GameTextArg.Count(78), GameTextArg.Count(13)),
            GameCopyLaws.meeshes(12),
            GameText.of(
                GameTextKey.BannerLeague,
                GameTextArg.Nested(GameCopyLaws.leagueName(LeagueKey.Jade)),
                GameTextArg.Nested(GamePlayerBannerCopy.place(4)),
            ),
            GameText.of(GameTextKey.BannerFlame, GameTextArg.Nested(GameCopyLaws.days(23))),
            GameText(GameTextKey.BannerOfferingReady),
            GameText.of(GameTextKey.VisitorTreasury, GameTextArg.Nested(GameCopyLaws.treasuryName(TreasuryTierKey.Bourse))),
        ).inOrder()
    }

    @Test
    fun `un nouveau joueur ne dit que sa lumiere, son palier et sa jauge, jamais aucune Meesh`() {
        val said = parts(GamePlayerBannerCopy.accessibilityLabel(banner()))

        assertThat(said).hasSize(3)
        assertThat(said.first()).isEqualTo(light)
        assertThat(said).doesNotContain(GameCopyLaws.meeshes(0))
        assertThat(said).doesNotContain(GameText.of(GameTextKey.BannerLevel, GameTextArg.Count(12)))
    }

    @Test
    fun `au niveau 1 la phrase ne detaille pas le niveau mais dit les points gagnes`() {
        val said = parts(GamePlayerBannerCopy.accessibilityLabel(banner(level = 1, score = 40)))

        assertThat(said).containsExactly(GameText.of(GameTextKey.BannerPoints, GameTextArg.Count(40)))
    }

    @Test
    fun `au plafond la phrase dit ou le niveau s ouvre et plus rien ne manque`() {
        val capped = banner(level = 499, nextLevel = null, pointsToNext = null, levelCap = 499)

        assertThat(parts(GamePlayerBannerCopy.accessibilityLabel(capped))).contains(ProgressionConceptModel.levelTopShort(499))
        assertThat(GamePlayerBannerCopy.texts(capped).missing).isNull()
    }

    @Test
    fun `les textes courts portent les chiffres, et seulement pour ce qui existe`() {
        val texts = GamePlayerBannerCopy.texts(everything)

        assertThat(texts.points).isEqualTo(GameText.of(GameTextKey.BannerPoints, GameTextArg.Count(900)))
        assertThat(texts.missing).isEqualTo(
            GameText.of(GameTextKey.BannerMissing, GameTextArg.Compact(200), GameTextArg.Count(13)),
        )
        assertThat(texts.meeshes).isEqualTo(GameText.counted(12))
        assertThat(texts.place).isEqualTo(GamePlayerBannerCopy.place(4))
        assertThat(texts.flameDays).isEqualTo(GameText.counted(23))
        assertThat(texts.trophies).isEqualTo(GameText.counted(4))
        assertThat(texts.season).isEqualTo(GameText.of(GameTextKey.BannerSeasonShort, GameTextArg.Count(1)))
        assertThat(texts.rank).isEqualTo(ProgressionConceptModel.rankLabel(GloryRank.Conteur, 3))

        val bare = GamePlayerBannerCopy.texts(banner())
        assertThat(bare.meeshes).isNull()
        assertThat(bare.place).isNull()
        assertThat(bare.flameDays).isNull()
        assertThat(bare.rank).isNull()
        assertThat(bare.gloryMissing).isNull()
    }

    @Test
    fun `ce qui manque au rang suivant nomme ce rang, et au sommet la Gloire totale le remplace`() {
        assertThat(GamePlayerBannerCopy.gloryMissing(conteur)).isEqualTo(
            GameText.of(
                GameTextKey.BannerGloryMissing,
                GameTextArg.Compact(466),
                GameTextArg.Nested(ProgressionConceptModel.rankLabel(GloryRank.Conteur, 2)),
            ),
        )
        val summit = conteur.copy(next = null, gloryMissing = null, glory = 990_000)
        assertThat(GamePlayerBannerCopy.gloryMissing(summit)).isEqualTo(
            GameText.of(GameTextKey.RankGlory, GameTextArg.Compact(990_000)),
        )
    }

    @Test
    fun `le Mythe dit sa place, jamais une division`() {
        val mythe = conteur.copy(rank = GloryRank.Mythe, division = null, mythic = MythicSeatRef(number = 42, edition = 1))

        assertThat(GamePlayerBannerCopy.texts(banner(rank = mythe)).rank).isEqualTo(GameCopyLaws.mythicSeat(42))
    }

    @Test
    fun `chaque piece-bouton a sa phrase, et seulement les pieces qui existent`() {
        val labels = GamePlayerBannerCopy.texts(everything).pieceLabels

        assertThat(labels.keys).containsExactlyElementsIn(everything.pieces)
        assertThat(labels[GamePlayerBanner.Piece.Mission]).isEqualTo(
            GameText.of(GameTextKey.BannerMissionA11y, GameTextArg.Count(1), GameTextArg.Count(3)),
        )
        assertThat(labels[GamePlayerBanner.Piece.Offering]).isEqualTo(GameText(GameTextKey.BannerOfferingOpen))
        assertThat(labels[GamePlayerBanner.Piece.Trophies]).isEqualTo(
            GameText.of(GameTextKey.BannerTrophiesA11y, GameTextArg.Count(4)),
        )
        assertThat(labels[GamePlayerBanner.Piece.Season]).isEqualTo(
            GameText.of(GameTextKey.BannerSeasonA11y, GameTextArg.Count(1)),
        )
        assertThat(labels[GamePlayerBanner.Piece.Sparks]).isEqualTo(GameCopyLaws.points(900))
        assertThat(labels[GamePlayerBanner.Piece.Level]).isEqualTo(
            GameText(
                GameTextKey.JoinedByBannerSeparator,
                listOf(
                    GameTextArg.Nested(light),
                    GameTextArg.Nested(GameCopyLaws.tierName(LevelTierKey.Eclat)),
                    GameTextArg.Nested(GameText.of(GameTextKey.BannerToNext, GameTextArg.Count(78), GameTextArg.Count(13))),
                ),
            ),
        )
        assertThat(GamePlayerBannerCopy.texts(banner()).pieceLabels.keys).containsExactlyElementsIn(banner().pieces)
    }

    @Test
    fun `l Offrande ouverte sur place dit son gain`() {
        assertThat(GamePlayerBannerCopy.offeringOpenedLabel(40)).isEqualTo(
            GameText.of(GameTextKey.BannerOfferingOpenedA11y, GameTextArg.Nested(GameCopyLaws.points(40))),
        )
    }

    @Test
    fun `le gain pose a la place de l Offrande se lit plus son chiffre, comme iOS`() {
        assertThat(GamePlayerBannerCopy.offeringReward(1721)).isEqualTo(
            GameText.of(GameTextKey.ChestRewardPoints, GameTextArg.Count(1721)),
        )
    }

    @Test
    fun `l ordinal suit les regles de chaque langue`() {
        assertThat(GameOrdinal.category(1, "en")).isEqualTo(GameOrdinal.One)
        assertThat(GameOrdinal.category(2, "en")).isEqualTo(GameOrdinal.Two)
        assertThat(GameOrdinal.category(3, "en")).isEqualTo(GameOrdinal.Few)
        assertThat(GameOrdinal.category(4, "en")).isEqualTo(GameOrdinal.Other)
        listOf(11, 12, 13).forEach { assertThat(GameOrdinal.category(it, "en")).isEqualTo(GameOrdinal.Other) }
        assertThat(GameOrdinal.category(21, "en")).isEqualTo(GameOrdinal.One)
        assertThat(GameOrdinal.category(22, "en")).isEqualTo(GameOrdinal.Two)
        assertThat(GameOrdinal.category(1, "fr")).isEqualTo(GameOrdinal.One)
        assertThat(GameOrdinal.category(2, "fr")).isEqualTo(GameOrdinal.Other)
        listOf("es", "pt", "it", "de", "ar").forEach { assertThat(GameOrdinal.category(1, it)).isEqualTo(GameOrdinal.Other) }
    }
}
