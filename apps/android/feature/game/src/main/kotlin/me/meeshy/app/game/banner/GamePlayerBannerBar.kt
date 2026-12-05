package me.meeshy.app.game.banner

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.app.game.gameString
import me.meeshy.sdk.model.game.GamePlayerBanner
import me.meeshy.sdk.model.game.GamePlayerBanner.Piece
import me.meeshy.sdk.model.game.GamePlayerBannerBackdrop
import me.meeshy.sdk.model.game.GamePlayerBannerCopy
import me.meeshy.sdk.model.game.GamePlayerBannerLayout
import me.meeshy.sdk.model.game.GamePlayerBannerTexts
import me.meeshy.sdk.model.game.GameText
import me.meeshy.sdk.model.media.DecodeBudget
import me.meeshy.sdk.util.resolveServedImageUrl
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.game.ChestView
import me.meeshy.ui.component.game.FlameView
import me.meeshy.ui.component.game.gameSpecularSheen
import me.meeshy.ui.component.game.LeagueGemView
import me.meeshy.ui.component.game.LevelRing
import me.meeshy.ui.component.game.LevelTierPalette
import me.meeshy.ui.component.game.MeeshCoin
import me.meeshy.ui.component.game.RankBlason
import me.meeshy.ui.component.media.MeeshyAsyncImage
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/** L'étiquette du bandeau, et celle de chaque pièce : `game.player_banner.<pièce>` (iOS `accessibilityIdentifier`). */
const val PLAYER_BANNER_TAG: String = "game.player_banner"

fun playerBannerPieceTag(piece: Piece): String = "$PLAYER_BANNER_TAG.${piece.name.lowercase()}"

/** La bannière de profil du joueur, posée en translucide sous les informations (#21585). */
const val PLAYER_BANNER_BACKDROP_TAG: String = "$PLAYER_BANNER_TAG.backdrop"

/** Le gain d'une Offrande ouverte sur place (iOS `game.player_banner.offering_reward`). */
const val PLAYER_BANNER_OFFERING_REWARD_TAG: String = "$PLAYER_BANNER_TAG.offering_reward"

/** La hauteur minimale du bandeau (iOS `PlayerBannerView.minimumHeight`, #11125). */
private val MINIMUM_HEIGHT: Dp = 48.dp

/** La cible d'une pièce hors du milieu, et celle, demi-hauteur, des deux lignes du milieu (iOS `cornerTarget`). */
private val PIECE_TARGET: Dp = 44.dp
private val CORNER_TARGET: Dp = 24.dp

/** La hauteur à laquelle la bannière de profil se décode : celle du bandeau en grande police, pas davantage. */
private const val BACKDROP_HEIGHT_DP: Float = 120f

/** Au-delà de cette taille de police, les pièces passent à la ligne (iOS : Dynamic Type au-delà de XXL). */
internal const val STACKED_FONT_SCALE: Float = 1.3f

/**
 * **Le bandeau du joueur** (#18230, #21581) — MIROIR de `PlayerBannerView` iOS
 * (`packages/MeeshySDK/Sources/MeeshyUI/Game/PlayerBannerView.swift`). Il DESSINE ce que [GamePlayerBannerLayout]
 * dispose et dit ce que [GamePlayerBannerCopy] formule ; il ne lit aucun cache et ne navigue nulle part : chaque pièce
 * est son propre bouton, qui rend la main à l'hôte ([onSelect]), avec sa phrase TalkBack.
 *
 * Une rangée de 48 dp au moins : le rang et sa jauge de Gloire en tête, l'anneau, la jauge des étincelles, puis le
 * milieu sur deux lignes. En grande police, rien ne descend sous 44 dp : les pièces passent à la ligne.
 *
 * [offeringReward] : le gain de l'Offrande que l'hôte vient d'ouvrir sur place (#21717), posé quelques secondes à la
 * place de la pièce — le coffre ouvert et « +40 », dits en UNE phrase que TalkBack annonce.
 *
 * [sheen] : le reflet qui traverse l'anneau quand un niveau est franchi, de 0 à 1 — l'hôte l'anime, et ne le joue pas
 * sous « Supprimer les animations ». [backdrop] : la bannière de profil du joueur, posée en translucide
 * ([GamePlayerBannerBackdrop.OPACITY]) sous les informations ; le petit texte passe alors à l'encre (#21585).
 */
@Composable
fun GamePlayerBannerBar(
    banner: GamePlayerBanner,
    onSelect: (Piece) -> Unit,
    modifier: Modifier = Modifier,
    offeringReward: Int? = null,
    sheen: Float = 0f,
    backdrop: String? = null,
) {
    val tokens = MeeshyTheme.tokens
    val photo = GamePlayerBannerBackdrop.of(backdrop)
    val texts = remember(banner) { GamePlayerBannerCopy.texts(banner) }
    val layout = remember(banner) { GamePlayerBannerLayout.of(banner) }
    val stacked = LocalDensity.current.fontScale > STACKED_FONT_SCALE
    Box(
        modifier
            .fillMaxWidth()
            .heightIn(min = MINIMUM_HEIGHT)
            .background(tokens.backgroundSecondary),
        contentAlignment = Alignment.CenterStart,
    ) {
        photo?.let { Backdrop(it, Modifier.matchParentSize()) }
        val detail = playerBannerDetailColor(tokens.textPrimary, tokens.textMuted, overBackdrop = photo != null)
        val scope = BannerScope(banner, texts, tokens.textPrimary, detail, onSelect, offeringReward, sheen)
        Box(Modifier.padding(horizontal = 12.dp, vertical = if (stacked) 6.dp else 2.dp)) {
            if (stacked) scope.Stacked(layout) else scope.Compact(layout)
        }
    }
}

/**
 * La couleur du petit texte (« encore 70 ») — iOS `PlayerBannerView.detailColor(palette:overBackdrop:)` : le ton
 * discret sur l'aplat seul, l'ENCRE dès qu'une bannière de profil passe dessous.
 */
internal fun playerBannerDetailColor(ink: Color, muted: Color, overBackdrop: Boolean): Color = if (overBackdrop) ink else muted

/** La bannière de profil en translucide : un décor, que TalkBack ne lit pas et que le toucher traverse. */
@Composable
private fun Backdrop(url: String, modifier: Modifier) {
    val served = resolveServedImageUrl(url, LocalMediaBaseUrl.current) ?: return
    Box(modifier.alpha(GamePlayerBannerBackdrop.OPACITY).clearAndSetSemantics { testTag = PLAYER_BANNER_BACKDROP_TAG }) {
        MeeshyAsyncImage(
            url = served,
            contentDescription = null,
            modifier = Modifier.matchParentSize(),
            surface = DecodeBudget.Surface.FullBleed(heightDp = BACKDROP_HEIGHT_DP),
            showsStatusOverlays = false,
        )
    }
}

/** Ce que chaque morceau du bandeau partage : le modèle, ses phrases, l'encre, et la main de l'hôte. */
private class BannerScope(
    val banner: GamePlayerBanner,
    val texts: GamePlayerBannerTexts,
    val ink: Color,
    val muted: Color,
    val onSelect: (Piece) -> Unit,
    val offeringReward: Int?,
    val sheen: Float,
)

@Composable
private fun BannerScope.Compact(layout: GamePlayerBannerLayout) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        banner.rank?.let { rank ->
            Select(Piece.Rank, Modifier.widthIn(min = 56.dp).weight(1f)) { GloryGauge(rank) }
        }
        if (layout.level) Select(Piece.Level) { Ring(side = 40.dp) }
        if (layout.sparks) {
            Select(Piece.Sparks, Modifier.widthIn(min = 56.dp).weight(1f)) { Sparks(layout.sparksAsGauge) }
        } else {
            Spacer(Modifier.weight(1f))
        }
        Middle(layout)
    }
}

@Composable
private fun BannerScope.Middle(layout: GamePlayerBannerLayout) {
    if (layout.middleTop.isEmpty() && layout.middleBottom.isEmpty() && offeringReward == null) return
    Column {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            layout.middleTop.forEach { Select(it, target = CORNER_TARGET) { Emblem(it, side = 18.dp) } }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            layout.middleBottom.forEach { Select(it, target = CORNER_TARGET) { Emblem(it, side = 18.dp) } }
            OfferingReward(target = CORNER_TARGET, side = 18.dp)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BannerScope.Stacked(layout: GamePlayerBannerLayout) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        banner.rank?.let { rank -> Select(Piece.Rank, Modifier.fillMaxWidth()) { GloryGauge(rank) } }
        if (layout.level || layout.sparks) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                if (layout.level) Select(Piece.Level) { Ring(side = 52.dp) }
                if (layout.sparks) Select(Piece.Sparks, Modifier.weight(1f)) { Sparks(layout.sparksAsGauge) }
            }
        }
        if (layout.flowing.isNotEmpty() || offeringReward != null) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                layout.flowing.forEach { Select(it) { Emblem(it, side = 22.dp) } }
                OfferingReward(target = PIECE_TARGET, side = 22.dp)
            }
        }
    }
}

/** UNE pièce, UN bouton (#10846) : sa phrase TalkBack remplace ses dessins, et le toucher rend la main à l'hôte. */
@Composable
private fun BannerScope.Select(
    piece: Piece,
    modifier: Modifier = Modifier,
    target: Dp = PIECE_TARGET,
    content: @Composable RowScope.() -> Unit,
) {
    val label = texts.pieceLabels[piece]?.let { gameString(it) }.orEmpty()
    Row(
        modifier
            .heightIn(min = target)
            .widthIn(min = target)
            .clickable(role = Role.Button) { onSelect(piece) }
            .clearAndSetSemantics {
                testTag = playerBannerPieceTag(piece)
                contentDescription = label
                role = Role.Button
                onClick { onSelect(piece); true }
            },
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

/** Le gain de l'Offrande ouverte sur place : le coffre ouvert et « +40 », une phrase, annoncée par TalkBack. */
@Composable
private fun BannerScope.OfferingReward(target: Dp, side: Dp) {
    val points = offeringReward ?: return
    val label = gameString(GamePlayerBannerCopy.offeringOpenedLabel(points))
    Row(
        Modifier
            .heightIn(min = target)
            .clearAndSetSemantics {
                testTag = PLAYER_BANNER_OFFERING_REWARD_TAG
                contentDescription = label
                liveRegion = LiveRegionMode.Polite
            },
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ChestView(openProgress = 1f, modifier = Modifier.width(side + 4.dp).height(side))
        Label(GamePlayerBannerCopy.offeringReward(points), bold = true)
    }
}

/** Le blason et le nom du rang, sa jauge de Gloire, et ce qui manque au rang suivant. */
@Composable
private fun BannerScope.GloryGauge(rank: GamePlayerBanner.Rank) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            RankBlason(rank = rank.rank, division5 = rank.division, mythic = rank.mythic, figures = null, modifier = Modifier.height(18.dp))
            texts.rank?.let { Label(it, bold = true) }
        }
        Gauge(rank.boundedProgress, MeeshyPalette.Indigo500)
        texts.gloryMissing?.let { Detail(it) }
    }
}

@Composable
private fun BannerScope.Ring(side: Dp) {
    LevelRing(
        level = banner.level,
        progress = banner.boundedProgress.toFloat(),
        tier = banner.tier,
        modifier = Modifier.height(side).gameSpecularSheen(sheen.toDouble()),
        prestige = banner.prestige,
        trackColor = ink.copy(alpha = 0.12f),
        inkColor = ink,
    )
}

/** Les étincelles : leur jauge vers le niveau suivant, ou leur seul total au niveau 1 (#9536). */
@Composable
private fun BannerScope.Sparks(asGauge: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Label(texts.points, bold = true)
        if (asGauge) {
            Gauge(banner.boundedProgress, LevelTierPalette.color(banner.tier.ordinal + 1))
            texts.missing?.let { Detail(it) }
        }
    }
}

/** Le dessin d'une pièce, et son chiffre quand elle en a un. */
@Composable
private fun BannerScope.Emblem(piece: Piece, side: Dp) {
    val iconModifier = Modifier.size(side)
    when (piece) {
        Piece.Flame -> banner.flame?.let { FlameView(form = it.form, modifier = iconModifier, flickers = false) }
        Piece.Meesh, Piece.Treasury -> MeeshCoin(modifier = iconModifier)
        Piece.League -> banner.league?.let { LeagueGemView(league = it.league, modifier = iconModifier) }
        Piece.Mission -> banner.dailyMission?.let { ActDots(it.done, it.total, ink, if (side > 18.dp) 9.dp else 7.dp) }
        Piece.Offering -> ChestView(openProgress = 0f, modifier = Modifier.width(side + 4.dp).height(side))
        Piece.Trophies -> Icon(MeeshyIcons.Trophy, contentDescription = null, tint = ink, modifier = iconModifier)
        Piece.Season, Piece.Rank, Piece.Level, Piece.Sparks -> Unit
    }
    figure(piece)?.let { Label(it, bold = true) }
}

private fun BannerScope.figure(piece: Piece): GameText? = when (piece) {
    Piece.Flame -> texts.flameDays
    Piece.Meesh -> texts.meeshes
    Piece.League -> texts.place
    Piece.Trophies -> texts.trophies
    Piece.Season -> texts.season
    else -> null
}

/** Le Rêve du jour en points : un point plein par acte fait (iOS `ActDots`). */
@Composable
private fun ActDots(done: Int, total: Int, ink: Color, side: Dp) {
    Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        repeat(total.coerceIn(0, 5)) { index ->
            Canvas(Modifier.size(side)) {
                val radius = size.minDimension / 2
                val center = Offset(size.width / 2, size.height / 2)
                if (index < done) drawCircle(ink, radius, center) else drawCircle(ink.copy(alpha = 0.45f), radius - 0.75f, center, style = Stroke(1.5f))
            }
        }
    }
}

@Composable
private fun BannerScope.Gauge(progress: Double, tint: Color) {
    Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(ink.copy(alpha = 0.12f))) {
        Box(Modifier.fillMaxWidth(progress.toFloat().coerceIn(0f, 1f)).height(6.dp).clip(RoundedCornerShape(3.dp)).background(tint))
    }
}

@Composable
private fun BannerScope.Label(text: GameText, bold: Boolean) {
    Text(
        gameString(text),
        style = MaterialTheme.typography.labelMedium,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.Medium,
        color = ink,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
private fun BannerScope.Detail(text: GameText) {
    Text(
        gameString(text),
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.Medium,
        color = muted,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}
