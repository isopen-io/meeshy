package me.meeshy.sdk.model.game

/**
 * **Où chaque pièce du bandeau du joueur se pose** (#18230, #21581) — la disposition que `PlayerBannerView` iOS
 * (`packages/MeeshySDK/Sources/MeeshyUI/Game/PlayerBannerView.swift`, `compactRow`, `middle`, `selectableLayout`) écrit
 * dans sa vue, posée en loi PURE pour que la vue Compose n'ait plus qu'à la dessiner.
 *
 * - En tête, le rang et sa jauge de Gloire (#17394, #19705) ; puis l'anneau du niveau ; puis la jauge des étincelles
 *   (ou leur seul total au niveau 1, #9536).
 * - Au MILIEU, sur deux lignes ([middleTop], [middleBottom]) : les Meeshes et la Flamme en haut ; le Rêve en points,
 *   l'Offrande prête, la ligue et l'Héritage dessous. L'ordre de chaque ligne est celui de [GamePlayerBanner.pieces],
 *   comme le `ForEach` filtré d'iOS.
 * - Au-delà d'une grande police ([flowing]) : tout ce qui n'est ni le rang, ni le niveau, ni les étincelles passe à la
 *   ligne, trophées et saison compris — la rangée compacte n'a pas la place de les montrer.
 *
 * Seulement ce qui existe : une pièce absente de [GamePlayerBanner.pieces] n'apparaît nulle part.
 */
public data class GamePlayerBannerLayout(
    val rank: Boolean,
    val level: Boolean,
    val sparks: Boolean,
    /** Au niveau 1, les étincelles se disent par leur seul total, sans jauge. */
    val sparksAsGauge: Boolean,
    val middleTop: List<GamePlayerBanner.Piece>,
    val middleBottom: List<GamePlayerBanner.Piece>,
    val flowing: List<GamePlayerBanner.Piece>,
) {
    public companion object {
        /** Les pièces du milieu de la rangée compacte (iOS `PlayerBannerView.middlePieces`). */
        public val MIDDLE: Set<GamePlayerBanner.Piece> = setOf(
            GamePlayerBanner.Piece.Flame,
            GamePlayerBanner.Piece.Meesh,
            GamePlayerBanner.Piece.Mission,
            GamePlayerBanner.Piece.Offering,
            GamePlayerBanner.Piece.Treasury,
            GamePlayerBanner.Piece.League,
        )

        private val top = setOf(GamePlayerBanner.Piece.Flame, GamePlayerBanner.Piece.Meesh)
        private val acts = setOf(GamePlayerBanner.Piece.Mission, GamePlayerBanner.Piece.Offering)
        private val keeps = setOf(GamePlayerBanner.Piece.Treasury, GamePlayerBanner.Piece.League)
        private val heads = setOf(GamePlayerBanner.Piece.Rank, GamePlayerBanner.Piece.Level, GamePlayerBanner.Piece.Sparks)

        public fun of(banner: GamePlayerBanner): GamePlayerBannerLayout {
            val pieces = banner.pieces
            return GamePlayerBannerLayout(
                rank = GamePlayerBanner.Piece.Rank in pieces,
                level = GamePlayerBanner.Piece.Level in pieces,
                sparks = GamePlayerBanner.Piece.Sparks in pieces,
                sparksAsGauge = banner.showsLevel,
                middleTop = pieces.filter { it in top },
                middleBottom = pieces.filter { it in acts } + pieces.filter { it in keeps },
                flowing = pieces.filterNot { it in heads },
            )
        }
    }
}
