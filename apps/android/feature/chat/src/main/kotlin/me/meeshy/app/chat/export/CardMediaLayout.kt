package me.meeshy.app.chat.export

import kotlin.math.floor
import me.meeshy.sdk.model.MosaicLayoutMode
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.ui.component.media.MosaicArrangement
import me.meeshy.ui.component.media.MosaicLayout

/** Une tuile de média posée dans la carte, en pixels de la carte ; [overflow] : les visuels non montrés (« +n »). */
data class CardMediaTile(val media: CardMedia, val x: Double, val y: Double, val width: Double, val height: Double, val overflow: Int = 0)

/** Le bloc des médias : ses tuiles, relatives au coin du bloc, et sa hauteur. */
data class CardMediaBlock(val tiles: List<CardMediaTile>, val height: Double) {
    companion object {
        val NONE = CardMediaBlock(emptyList(), 0.0)
    }
}

/**
 * **COMMENT LES VISUELS SE PARTAGENT LEUR PLACE** (#9235, miroir de `MessageCardMediaPlan`) : un seul garde son rapport ; la
 * mosaïque en pose deux par rangée, le dernier d'un nombre impair seul sur la sienne ; la vague, la grande et le zigzag
 * prennent les cadres du fil ([MosaicLayout]), une seule géométrie pour le fil et la carte. Quatre tuiles au plus, la
 * dernière comptant ce qu'on ne montre pas.
 */
object CardMediaLayout {
    const val VISUAL_SHARE = 0.42
    const val GAP = 16.0
    const val RADIUS = 28.0
    const val BLOCK_GAP = 40.0

    /** Entre les visuels et le lecteur du son qui les suit. */
    const val SOUND_GAP = 24.0

    /** Dans une colonne à côté de la réponse : la part de largeur qu'elle prend, l'espace qui l'en sépare, sa part de hauteur. */
    private const val BESIDE_WIDTH_SHARE = 0.42
    private const val BESIDE_VISUAL_SHARE = 0.62
    const val BESIDE_GAP = 40.0

    /** Sous cette hauteur un visuel ne se lit plus : le bloc ne descend pas plus bas. */
    const val MIN_HEIGHT = 160.0
    private const val MIN_ASPECT = 0.5
    private const val MAX_ASPECT = 2.0

    /** En colonne, une disposition du fil prend une boîte en portrait : ses tuiles ne s'écrasent pas. */
    private const val COLUMN_POST_RATIO = 1.4

    fun besideWidth(textWidth: Double): Double = cardRound(textWidth * BESIDE_WIDTH_SHARE)

    /** La hauteur que le bloc peut prendre dans [budget], sans dépasser la place [room] que le texte lui laisse. */
    fun cap(budget: Double, beside: Boolean, room: Double = Double.POSITIVE_INFINITY): Double {
        val share = maxOf(MIN_HEIGHT, budget * if (beside) BESIDE_VISUAL_SHARE else VISUAL_SHARE)
        return minOf(share, maxOf(MIN_HEIGHT, room))
    }

    /** Les visuels que la carte montre : celui choisi (sinon le premier) quand elle n'en montre qu'un, sinon tous. */
    fun shown(media: List<CardMedia>, place: CardMediaPlace, arrangement: CardMediaArrangement, featured: String?): List<CardMedia> {
        val alone = place == CardMediaPlace.BACKDROP || arrangement == CardMediaArrangement.SINGLE
        if (!alone || media.size < 2) return media
        return listOf(media.firstOrNull { it.id == featured } ?: media.first())
    }

    fun plan(
        media: List<CardMedia>,
        columnWidth: Double,
        budget: Double,
        arrangement: CardMediaArrangement = CardMediaArrangement.MOSAIC,
        beside: Boolean = false,
        cap: Double = cap(budget, beside),
    ): CardMediaBlock {
        if (media.isEmpty() || columnWidth <= 0) return CardMediaBlock.NONE
        if (media.size == 1) return single(media.first(), columnWidth, cap)
        return when (arrangement) {
            CardMediaArrangement.SINGLE -> single(media.first(), columnWidth, cap)
            CardMediaArrangement.MOSAIC -> mosaic(media, columnWidth, cap)
            CardMediaArrangement.WAVE -> feed(media, MosaicLayoutMode.WAVE, columnWidth, cap, beside)
            CardMediaArrangement.HERO -> feed(media, MosaicLayoutMode.HERO, columnWidth, cap, beside)
            CardMediaArrangement.SINE -> feed(media, MosaicLayoutMode.SINE, columnWidth, cap, beside)
        }
    }

    private fun single(item: CardMedia, columnWidth: Double, cap: Double): CardMediaBlock {
        val aspect = (item.aspect ?: 1.0).coerceIn(MIN_ASPECT, MAX_ASPECT)
        val height = minOf(columnWidth / aspect, cap)
        val width = minOf(columnWidth, height * aspect)
        return CardMediaBlock(listOf(CardMediaTile(item, (columnWidth - width) / 2, 0.0, width, height)), height)
    }

    private fun mosaic(media: List<CardMedia>, columnWidth: Double, cap: Double): CardMediaBlock {
        val shown = media.take(MosaicLayout.MAX_VISIBLE)
        val half = floor((columnWidth - GAP) / 2)
        val rows = (shown.size + 1) / 2
        val cell = minOf(half, floor((cap - GAP * (rows - 1)) / rows))
        val tiles = shown.mapIndexed { index, item ->
            val last = index == shown.lastIndex
            val alone = last && shown.size % 2 == 1
            CardMediaTile(
                item, if (index % 2 == 0) 0.0 else half + GAP, (index / 2) * (cell + GAP), if (alone) columnWidth else half, cell,
                overflow = if (last) media.size - shown.size else 0,
            )
        }
        return CardMediaBlock(tiles, rows * cell + (rows - 1) * GAP)
    }

    private fun feed(media: List<CardMedia>, mode: MosaicLayoutMode, columnWidth: Double, cap: Double, beside: Boolean): CardMediaBlock {
        val arranged = MosaicLayout.arrange(media.size, mode) as? MosaicArrangement.Tiled ?: return mosaic(media, columnWidth, cap)
        val ratio = arranged.aspectRatio.toDouble()
        val height = minOf(cap, cardRound(columnWidth * if (beside) maxOf(ratio, COLUMN_POST_RATIO) else ratio))
        val tiles = arranged.tiles.map { tile ->
            CardMediaTile(
                media[tile.index], cardRound(tile.x * columnWidth), cardRound(tile.y * height), cardRound(tile.width * columnWidth), cardRound(tile.height * height),
                tile.overflow,
            )
        }
        return CardMediaBlock(tiles, height)
    }
}
