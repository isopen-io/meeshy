package me.meeshy.app.contacts.circles

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.relation.UnifiedMapDensity
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeKind
import me.meeshy.ui.component.kit.MeeshyBadgeSize
import me.meeshy.ui.component.kit.MeeshyGlassButtonFace
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.theme.MeeshyTheme

public const val MAP_COMPACT_ACTION_BADGE_TAG: String = "map.action.badge"

private const val DISABLED_ALPHA = 0.4f
private const val BADGE_NUDGE_DP = 5

/**
 * UNE ACTION DE FICHE, DENSE (#24074), iso `UnifiedMapCompactAction` (iOS) : le disque de verre du kit à 36 dp, son mot
 * dessous en 11 sp, une pastille éventuelle sur le disque ([badge] : « 1 » quand il ne reste qu'un Bring). Toute la colonne
 * est la cible (48 dp au moins, 56 de haut) ; le disque seul répond à l'appui. La [note] écrit sous le mot ce qui arrive à
 * l'instant (ça sonne, un refus) et s'annonce ; la [value] ne se dit qu'à la voix.
 *
 * Sans [onClick], le geste est porté par le [modifier] de l'hôte (le maintien du Talkie) : l'action ne prend pas l'appui
 * pour elle, et reste un bouton pour TalkBack. Des valeurs et un rappel : elle ne sait pas ce que le geste fait.
 */
@Composable
@Suppress("LongParameterList")
public fun MapCompactAction(
    title: String,
    icon: ImageVector,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    badge: String? = null,
    tint: Color? = null,
    label: String? = null,
    value: String? = null,
    hint: String? = null,
    note: String? = null,
    enabled: Boolean = true,
    isLive: Boolean = false,
) {
    val source = remember { MutableInteractionSource() }
    val isPressed by source.collectIsPressedAsState()
    val named = label ?: title
    val said = listOfNotNull(value, note).joinToString(", ")
    Column(
        modifier
            .widthIn(min = UnifiedMapDensity.TARGET_DP.dp)
            .heightIn(min = UnifiedMapDensity.ACTION_MIN_HEIGHT_DP.dp)
            .fillMaxWidth()
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .then(
                if (onClick == null) {
                    Modifier
                } else {
                    Modifier.clickable(
                        interactionSource = source,
                        indication = null,
                        enabled = enabled,
                        onClickLabel = hint,
                        role = Role.Button,
                        onClick = onClick,
                    )
                },
            )
            .semantics(mergeDescendants = true) {
                role = Role.Button
                contentDescription = named
                if (said.isNotEmpty()) stateDescription = said
                if (note != null) liveRegion = LiveRegionMode.Polite
            },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box {
            MeeshyGlassButtonFace(
                icon = icon,
                kind = if (isLive) MeeshyGlassButtonKind.Active else MeeshyGlassButtonKind.Normal,
                size = MeeshyGlassButtonSize.S36,
                glyphTint = tint.takeIf { !isLive },
                enabled = enabled,
                pressed = isPressed || isLive,
            )
            if (!badge.isNullOrEmpty()) {
                MeeshyBadge(
                    content = MeeshyBadgeContent.Label(badge),
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = BADGE_NUDGE_DP.dp, y = (-BADGE_NUDGE_DP).dp)
                        .clearAndSetSemantics { testTag = MAP_COMPACT_ACTION_BADGE_TAG },
                    kind = MeeshyBadgeKind.Accent,
                    size = MeeshyBadgeSize.S18,
                )
            }
        }
        Spacer(Modifier.height(UnifiedMapDensity.ACTION_LABEL_GAP_DP.dp))
        Text(
            text = title,
            color = MeeshyTheme.tokens.textPrimary,
            fontSize = UnifiedMapDensity.ACTION_LABEL_SP.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (note != null) {
            Text(
                text = note,
                color = MeeshyTheme.tokens.textSecondary,
                fontSize = UnifiedMapDensity.ACTION_LABEL_SP.sp,
                textAlign = TextAlign.Center,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Les actions d'une fiche, côte à côte et de même largeur : la rangée tient en une ligne, quel que soit leur nombre. */
@Composable
internal fun MapCompactActionRow(actions: List<@Composable () -> Unit>, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(UnifiedMapDensity.CARD_SPACING_DP.dp),
        verticalAlignment = Alignment.Top,
    ) {
        actions.forEach { action -> Box(Modifier.weight(1f), contentAlignment = Alignment.TopCenter) { action() } }
    }
}
