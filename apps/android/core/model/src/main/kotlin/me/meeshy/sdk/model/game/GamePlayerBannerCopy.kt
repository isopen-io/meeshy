package me.meeshy.sdk.model.game

import me.meeshy.sdk.model.game.progression.ProgressionConceptModel

/**
 * Les phrases courtes que la brique du bandeau pose (#18230, #21001), en descripteurs : l'écran les habille dans la
 * langue de l'interface. Chaque texte vaut `null` quand sa pièce n'existe pas.
 */
public data class GamePlayerBannerTexts(
    /** « 12 180 étincelles ». */
    val points: GameText,
    /** « 200 jusqu'au niveau 13 » ; `null` au plafond. */
    val missing: GameText?,
    /** « 12 » (les Meeshes gardées). */
    val meeshes: GameText?,
    /** « 4e » (la place dans la joute). */
    val place: GameText?,
    /** « 23 » (les jours de la Flamme). */
    val flameDays: GameText?,
    /** « 4 » (les trophées). */
    val trophies: GameText?,
    /** « S1 » (le Voyage). */
    val season: GameText?,
    /** « Conteur III », ou « Mythe n° 42 ». */
    val rank: GameText?,
    /** « 466 jusqu'à Conteur II », ou « 990 k de gloire » au sommet. */
    val gloryMissing: GameText?,
    /** La phrase de lecteur d'écran de CHAQUE pièce-bouton (#10846). */
    val pieceLabels: Map<GamePlayerBanner.Piece, GameText>,
)

/**
 * **Ce que dit le bandeau du joueur** (#18230, #21001) — MIROIR de `PlayerBannerCopy` iOS
 * (`apps/ios/Meeshy/Features/Game/PlayerBannerCopy.swift`) et de `playerBannerLabel` web
 * (`apps/web/src/lib/view/player-banner.ts`). Les clés sont celles du catalogue iOS (`game2.banner.*`), adoptées par le
 * manifeste i18n : le même mot sur les trois plateformes. Ce qui n'existe pas ne se dit pas — jamais « aucune Meesh ».
 */
public object GamePlayerBannerCopy {

    public fun texts(banner: GamePlayerBanner): GamePlayerBannerTexts = GamePlayerBannerTexts(
        points = points(banner.score),
        missing = banner.pointsToNext?.let { missing ->
            GameText.of(
                GameTextKey.BannerMissing,
                GameTextArg.Compact(clamped(missing)),
                GameTextArg.Count(banner.nextLevel ?: (banner.level + 1)),
            )
        },
        meeshes = banner.meeshes?.let { GameText.counted(it) },
        place = banner.league?.let { place(it.place) },
        flameDays = banner.flame?.let { GameText.counted(it.days) },
        trophies = banner.trophies?.let { GameText.counted(it) },
        season = banner.season?.let { GameText.of(GameTextKey.BannerSeasonShort, GameTextArg.Count(it.number)) },
        rank = banner.rank?.let(::rankLabel),
        gloryMissing = banner.rank?.let(::gloryMissing),
        pieceLabels = banner.pieces.associateWith { pieceLabel(it, banner) },
    )

    /** « 4e », « 4th », « 4. » — la forme suit la catégorie ORDINALE de la langue ([GameOrdinal]). */
    public fun place(count: Int): GameText = GameText.of(GameTextKey.BannerPlace, GameTextArg.Count(count))

    /** « 466 jusqu'à Conteur II », ou la Gloire totale quand il n'y a plus de marche. */
    public fun gloryMissing(rank: GamePlayerBanner.Rank): GameText {
        val next = rank.next
        val missing = rank.gloryMissing
        if (next == null || missing == null) return GameText.of(GameTextKey.RankGlory, GameTextArg.Compact(rank.glory))
        return GameText.of(
            GameTextKey.BannerGloryMissing,
            GameTextArg.Compact(missing),
            GameTextArg.Nested(ProgressionConceptModel.rankLabel(next.rank, next.division5 ?: next.division)),
        )
    }

    /** « Offrande ouverte : +40 étincelles » — ce que lit TalkBack du gain d'une Offrande ouverte sur place (#18199). */
    public fun offeringOpenedLabel(points: Int): GameText =
        GameText.of(GameTextKey.BannerOfferingOpenedA11y, GameTextArg.Nested(GameCopyLaws.points(points)))

    /** « +40 » — le gain posé quelques secondes à la place de l'Offrande ouverte sur place (#21717, iOS `offeringReward`). */
    public fun offeringReward(points: Int): GameText = GameText.of(GameTextKey.ChestRewardPoints, GameTextArg.Count(points))

    /** Ce que dit TalkBack de CHAQUE pièce-bouton (#10846) — elle ouvre sa fiche. */
    public fun pieceLabel(piece: GamePlayerBanner.Piece, banner: GamePlayerBanner): GameText = when (piece) {
        GamePlayerBanner.Piece.Level -> joined(listOf(light(banner), GameCopyLaws.tierName(banner.tier), toNext(banner)))
        GamePlayerBanner.Piece.Sparks -> GameCopyLaws.points(clamped(banner.score))
        GamePlayerBanner.Piece.Meesh -> GameCopyLaws.meeshes(banner.meeshes ?: 0)
        GamePlayerBanner.Piece.Rank -> banner.rank?.let { joined(listOf(rankLabel(it), gloryMissing(it))) } ?: nothing
        GamePlayerBanner.Piece.League -> banner.league?.let(::league) ?: nothing
        GamePlayerBanner.Piece.Flame -> banner.flame?.let(::flame) ?: nothing
        GamePlayerBanner.Piece.Trophies -> GameText.of(GameTextKey.BannerTrophiesA11y, GameTextArg.Count(banner.trophies ?: 0))
        GamePlayerBanner.Piece.Mission -> (banner.dailyMission ?: GamePlayerBanner.DailyMission(0, 0)).let {
            GameText.of(GameTextKey.BannerMissionA11y, GameTextArg.Count(it.done), GameTextArg.Count(it.total))
        }
        GamePlayerBanner.Piece.Offering -> GameText(GameTextKey.BannerOfferingOpen)
        GamePlayerBanner.Piece.Treasury -> banner.treasury?.let(::treasury) ?: nothing
        GamePlayerBanner.Piece.Season -> GameText.of(GameTextKey.BannerSeasonA11y, GameTextArg.Count(banner.season?.number ?: 0))
    }

    /**
     * Ce que lit TalkBack, en UNE phrase et dans l'ordre du bandeau — le rang en tête (#19705) : « Conteur III, Ta lumière
     * au niveau 34, Éclat, 78 % vers le 35, 12 Meeshes, joute de Jade · 4e, Flamme 23 jours ». Au niveau 1, ce sont les
     * points gagnés qui parlent (#9536).
     */
    public fun accessibilityLabel(banner: GamePlayerBanner): GameText {
        val levelParts = when {
            banner.showsLevel -> listOf(light(banner), GameCopyLaws.tierName(banner.tier), toNext(banner))
            banner.showsScore -> listOf(points(banner.score))
            else -> emptyList()
        }
        return joined(
            listOfNotNull(banner.rank?.let(::rankLabel)) + levelParts + listOfNotNull(
                banner.meeshes?.let(GameCopyLaws::meeshes),
                banner.league?.let(::league),
                banner.flame?.let(::flame),
                GameText(GameTextKey.BannerOfferingReady).takeIf { banner.attention.chestReady },
                banner.treasury?.let(::treasury),
            ),
        )
    }

    private val nothing = GameText.verbatim("")

    private fun points(score: Long): GameText = GameText.of(GameTextKey.BannerPoints, GameTextArg.Count(clamped(score)))

    private fun light(banner: GamePlayerBanner): GameText = GameText.of(GameTextKey.BannerLight, GameTextArg.Count(banner.level))

    private fun toNext(banner: GamePlayerBanner): GameText = banner.nextLevel
        ?.let { GameText.of(GameTextKey.BannerToNext, GameTextArg.Count(banner.percent), GameTextArg.Count(it)) }
        ?: ProgressionConceptModel.levelTopShort(banner.levelCap)

    private fun rankLabel(rank: GamePlayerBanner.Rank): GameText =
        rank.mythic?.let { GameCopyLaws.mythicSeat(it.number) } ?: ProgressionConceptModel.rankLabel(rank.rank, rank.division)

    private fun league(league: GamePlayerBanner.League): GameText = GameText.of(
        GameTextKey.BannerLeague,
        GameTextArg.Nested(GameCopyLaws.leagueName(league.league)),
        GameTextArg.Nested(place(league.place)),
    )

    private fun flame(flame: GamePlayerBanner.Flame): GameText =
        GameText.of(GameTextKey.BannerFlame, GameTextArg.Nested(GameCopyLaws.days(flame.days)))

    private fun treasury(tier: TreasuryTierKey): GameText =
        GameText.of(GameTextKey.VisitorTreasury, GameTextArg.Nested(GameCopyLaws.treasuryName(tier)))

    private fun joined(parts: List<GameText>): GameText =
        GameText(GameTextKey.JoinedByBannerSeparator, parts.map(GameTextArg::Nested))

    private fun clamped(value: Long): Int = value.coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()
}

/**
 * La catégorie ORDINALE d'un nombre dans une langue — miroir de `GameOrdinal` iOS. L'anglais lit « 1st », « 2nd »,
 * « 3rd » puis « 4th » (et « 11th » à « 13th ») ; le français « 1re » puis « 2e » ; les autres langues du jeu n'ont
 * qu'une forme.
 */
public enum class GameOrdinal(public val suffix: String) {
    One("one"),
    Two("two"),
    Few("few"),
    Other("other"),
    ;

    public companion object {
        public fun category(count: Int, language: String?): GameOrdinal = when (language) {
            "fr" -> if (count == 1) One else Other
            "en" -> english(count)
            else -> Other
        }

        private fun english(count: Int): GameOrdinal {
            if (count % 100 in 11..13) return Other
            return when (count % 10) {
                1 -> One
                2 -> Two
                3 -> Few
                else -> Other
            }
        }
    }
}
