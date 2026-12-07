package me.meeshy.app.game.banner

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.app.game.gameString
import me.meeshy.sdk.model.friend.FriendPreviewGame
import me.meeshy.sdk.model.game.GameCopyLaws
import me.meeshy.sdk.model.game.GameText
import me.meeshy.sdk.model.game.GameTextArg
import me.meeshy.sdk.model.game.GameTextKey
import me.meeshy.ui.component.game.FlameView
import me.meeshy.ui.component.game.LevelRing
import me.meeshy.ui.component.game.RankBlason
import me.meeshy.ui.component.kit.MeeshyMeter
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Étiquettes de test du bloc jeu d'une carte de personne : le bloc, son niveau, son rang, sa flamme. */
const val GamePreviewBlockTestTag: String = "game-preview-block"
const val GamePreviewLevelTestTag: String = "game-preview-level"
const val GamePreviewRankTestTag: String = "game-preview-rank"
const val GamePreviewFlameTestTag: String = "game-preview-flame"

/**
 * **Le bloc JEU de la carte d'aperçu d'une personne** (vue Amis v3, K3, #22741) : lu à l'ouverture de la carte (le cache
 * d'abord, puis le serveur), peint seulement si quelque chose est servi et que « Jeu masqué » est éteint.
 */
@Composable
internal fun GamePreviewBlock(userId: String) {
    val viewModel: GamePreviewViewModel = hiltViewModel()
    LaunchedEffect(userId) { viewModel.ensureLoaded(userId) }
    val flow = remember(viewModel, userId) { viewModel.observe(userId) }
    val game by flow.collectAsStateWithLifecycle(initialValue = null)
    game?.let { GamePreviewCard(it) }
}

/**
 * Le bloc, en valeurs : le médaillon du palier et « Niveau N », le blason du rang avec son nom et sa division (« Or III »,
 * « Mythe n° 42 »), la Gloire si elle est servie, la jauge de progression du niveau, la flamme si elle est servie. Les
 * dessins sont ceux du kit ([LevelRing], [RankBlason], [FlameView], [MeeshyMeter]) ; chaque groupe se lit en une phrase.
 */
@Composable
internal fun GamePreviewCard(game: FriendPreviewGame, modifier: Modifier = Modifier) {
    val level = gameString(GameText.of(GameTextKey.BannerLevel, GameTextArg.Count(game.level)))
    val tier = gameString(GameCopyLaws.tierName(game.tier))
    val rank = gameString(game.rankLabel)
    val glory = game.glory?.let { gameString(GameCopyLaws.gloryAmount(GameTextArg.Count(it))) }
    val form = game.flame
    val flame = form?.let { gameString(GameCopyLaws.flameFormName(it)) }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MeeshyRadius.lg))
            .background(MeeshyTheme.tokens.backgroundSecondary)
            .padding(MeeshySpacing.md)
            .testTag(GamePreviewBlockTestTag),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            GamePiece(
                title = level,
                detail = tier,
                modifier = Modifier.weight(1f).testTag(GamePreviewLevelTestTag),
            ) {
                LevelRing(
                    level = game.level,
                    progress = game.levelProgress.toFloat(),
                    tier = game.tier,
                    prestige = game.prestige,
                    modifier = Modifier.height(EMBLEM),
                )
            }
            GamePiece(
                title = rank,
                detail = glory,
                modifier = Modifier.weight(1f).testTag(GamePreviewRankTestTag),
            ) {
                RankBlason(
                    rank = game.rank,
                    division5 = game.division5,
                    mythic = game.mythic,
                    level = game.level,
                    figures = null,
                    modifier = Modifier.height(EMBLEM),
                )
            }
        }
        MeeshyMeter(value = game.levelProgress, total = 1.0, label = level, modifier = Modifier.fillMaxWidth())
        if (form != null && flame != null) {
            Row(
                modifier = Modifier.testTag(GamePreviewFlameTestTag).clearAndSetSemantics { contentDescription = flame },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            ) {
                FlameView(form = form, modifier = Modifier.height(FLAME))
                Text(
                    text = flame,
                    fontSize = MeeshyFontSize.small,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** Un emblème et ses deux lignes, lus d'une traite (« Niveau 12, Bronze »). */
@Composable
private fun GamePiece(title: String, detail: String?, modifier: Modifier = Modifier, emblem: @Composable () -> Unit) {
    val spoken = listOfNotNull(title, detail).joinToString(", ")
    Row(
        modifier = modifier.clearAndSetSemantics { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        emblem()
        Column {
            Text(
                text = title,
                fontSize = MeeshyFontSize.label,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            detail?.let {
                Text(
                    text = it,
                    fontSize = MeeshyFontSize.small,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

private val EMBLEM = 44.dp
private val FLAME = 22.dp
