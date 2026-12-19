package me.meeshy.app.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerMinimizeLaw
import me.meeshy.sdk.model.composer.ComposerMinimizeOutcome
import me.meeshy.sdk.model.composer.ComposerOneLineGeometry
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeAnchor
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeKind
import me.meeshy.ui.component.kit.MeeshyBadgeSize
import me.meeshy.ui.component.kit.MeeshyBadgeSurface
import me.meeshy.ui.component.kit.meeshyScrollFade
import me.meeshy.ui.component.kit.rememberMeeshyScrollFade
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/**
 * **Le glissé qui réduit la barre** (planche du 2026-12-17, D1, D2) : il part de (+), d'Envoyer ou du sticker, jamais
 * du texte (décision 15). La barre suit le doigt avec la résistance de [ComposerMinimizeLaw] ; relâché avant son seuil,
 * il revient.
 */
@Stable
internal class ComposerReduceDrag {
    var dragDp: Float by mutableFloatStateOf(0f)
        private set

    val offsetDp: Float get() = ComposerMinimizeLaw.offsetFor(dragDp)

    fun drag(deltaDp: Float) {
        dragDp = (dragDp + deltaDp).coerceAtLeast(0f)
    }

    /** Vrai quand le lâcher réduit la barre. */
    fun release(velocityDpPerSecond: Float): Boolean {
        val outcome = ComposerMinimizeLaw.decide(dragDp, velocityDpPerSecond, canMinimize = true)
        dragDp = 0f
        return outcome == ComposerMinimizeOutcome.MINIMIZE
    }
}

/** Ce qu'une porte qui sait réduire reçoit : le glissé, et ce que fait « Réduire » (D4). */
@Immutable
internal data class ComposerReduce(val drag: ComposerReduceDrag, val onReduce: () -> Unit)

@Composable
internal fun Modifier.composerReduceDrag(reduce: ComposerReduce?): Modifier {
    if (reduce == null) return this
    val density = LocalDensity.current.density
    val state = rememberDraggableState { px -> reduce.drag.drag(px / density) }
    return draggable(
        state = state,
        orientation = Orientation.Vertical,
        onDragStopped = { velocity -> if (reduce.drag.release(velocity / density)) reduce.onReduce() },
    )
}

/** L'action nommée « Réduire » d'une porte qui sait réduire (D4, J1). */
@Composable
internal fun reduceAction(reduce: ComposerReduce?): CustomAccessibilityAction? {
    val label = stringResource(R.string.composer_reduce)
    return reduce?.let { CustomAccessibilityAction(label) { it.onReduce(); true } }
}

/**
 * **Une porte à deux gestes** (iOS `ComposerHoldButton`, J1) : le toucher, et l'appui long qui fait autre chose, avec
 * son action TalkBack nommée. Le relâcher d'un appui long ne touche pas AUSSI la porte.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ComposerHoldDoor(
    icon: ImageVector,
    label: String,
    tint: Color,
    onTap: () -> Unit,
    modifier: Modifier = Modifier,
    holdLabel: String? = null,
    onHold: (() -> Unit)? = null,
    reduce: ComposerReduce? = null,
) {
    val haptics = rememberMeeshyHaptics()
    val actions = listOfNotNull(
        onHold?.let { hold -> holdLabel?.let { CustomAccessibilityAction(it) { hold(); true } } },
        reduceAction(reduce),
    )
    Box(
        modifier = modifier
            .size(DOOR_SIZE)
            .clip(CircleShape)
            .composerReduceDrag(reduce)
            .combinedClickable(
                role = Role.Button,
                onClick = { haptics.light(); onTap() },
                onLongClickLabel = holdLabel.takeIf { onHold != null },
                onLongClick = onHold?.let { hold -> { haptics.medium(); hold() } },
            )
            .semantics {
                contentDescription = label
                if (actions.isNotEmpty()) customActions = actions
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = Modifier.size(GLYPH_SIZE))
    }
}

/**
 * **La baguette** (E1, E5) : toucher ouvre le menu des effets ; elle porte la couleur de ce qui est armé et le compte
 * des effets (pastille du kit). Ouverte, elle se dit sélectionnée ; armée, elle DIT combien d'effets partent avec le
 * message (iOS `accessibilityValue(ComposerWandCopy.armed)`) — la teinte seule n'est qu'une couleur, et la pastille,
 * qui la redoublerait en nombre nu, sort de l'arbre d'accessibilité.
 */
@Composable
internal fun ComposerWandButton(count: Int, tint: Color, isOpen: Boolean, onTap: () -> Unit) {
    val label = stringResource(R.string.chat_effects_open)
    val armed = if (count > 0) pluralStringResource(R.plurals.composer_effects_active, count, count) else null
    val haptics = rememberMeeshyHaptics()
    MeeshyBadgeAnchor(
        cutout = Color.Transparent,
        badge = {
            if (count > 0) {
                Box(Modifier.clearAndSetSemantics { }) {
                    MeeshyBadge(
                        MeeshyBadgeContent.Count(count),
                        surface = MeeshyBadgeSurface.Solid,
                        kind = MeeshyBadgeKind.Accent,
                        tint = tint,
                        size = MeeshyBadgeSize.S18,
                    )
                }
            }
        },
    ) {
        Box(
            modifier = Modifier
                .size(DOOR_SIZE)
                .clip(CircleShape)
                .clickable(role = Role.Button) { haptics.light(); onTap() }
                .semantics {
                    contentDescription = label
                    selected = isOpen
                    if (armed != null) stateDescription = armed
                }
                .testTag(COMPOSER_WAND_TAG),
            contentAlignment = Alignment.Center,
        ) {
            Icon(MeeshyIcons.MagicWand, contentDescription = null, tint = tint, modifier = Modifier.size(GLYPH_SIZE))
        }
    }
}

/**
 * **(@)** (décision 17) : sans disque, son glyphe garde l'encre de l'accent à 28 % — le texte passe dessous et se lit
 * au travers — dans une cible de 44. Toucher écrit « @ » s'il le faut et donne le focus (décision 4).
 */
@Composable
internal fun ComposerMentionDoor(accentColor: Color, onTap: () -> Unit) {
    val label = stringResource(R.string.composer_mention_door)
    val haptics = rememberMeeshyHaptics()
    Box(
        modifier = Modifier
            .size(DOOR_SIZE)
            .clip(CircleShape)
            .clickable(role = Role.Button) { haptics.light(); onTap() }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            MeeshyIcons.Mention,
            contentDescription = null,
            tint = accentColor.copy(alpha = MENTION_INK_ALPHA),
            modifier = Modifier.size(GLYPH_SIZE),
        )
    }
}

/** **La coche d'édition** (décision 21) : teintée de l'accent, à droite du champ ; éteinte, elle s'estompe. */
@Composable
internal fun ComposerSaveEditButton(accentColor: Color, enabled: Boolean, onSave: () -> Unit, reduce: ComposerReduce?) {
    val label = stringResource(R.string.composer_save_edit)
    val actions = listOfNotNull(reduceAction(reduce))
    Box(
        modifier = Modifier
            .size(DOOR_SIZE)
            .clip(CircleShape)
            .composerReduceDrag(reduce)
            .clickable(enabled = enabled, role = Role.Button, onClick = onSave)
            .semantics {
                contentDescription = label
                if (actions.isNotEmpty()) customActions = actions
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            MeeshyIcons.CheckCircleFilled,
            contentDescription = null,
            tint = if (enabled) accentColor else accentColor.copy(alpha = DISABLED_ALPHA),
            modifier = Modifier.size(SAVE_GLYPH_SIZE),
        )
    }
}

/**
 * **La rangée d'emojis** (F1, loi 9) : posée dans la bande au-dessus du champ par l'icône emoji, ou par un mot du texte
 * qui appelle un emoji (#24430) — ceux du texte en tête, puis les habituels. Toucher un emoji l'insère au curseur, le (+)
 * fixe à droite ouvre le panneau d'emojis en grand. Chaque cellule tient le plancher tactile d'Android ; la rangée se fond
 * au bord derrière lequel il reste des emojis (l'estompe du kit, K04) et sa marge dépasse le rayon de la plaque (iOS
 * `ComposerFieldBandEmojiRow`).
 */
@Composable
internal fun ComposerEmojiRail(emojis: List<String>, onInsert: (String) -> Unit, onMore: () -> Unit) {
    val moreLabel = stringResource(R.string.composer_emoji_large)
    val rowLabel = stringResource(R.string.composer_text_emojis_row)
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    val shown = remember(emojis) { emojis.distinct() }
    val list = rememberLazyListState()
    val fade = rememberMeeshyScrollFade(list)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.sm, end = MeeshySpacing.sm, top = MeeshySpacing.sm)
            .height(RAIL_CELL)
            .composerInnerGlass(shape)
            .testTag(COMPOSER_EMOJI_RAIL_TAG),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LazyRow(
            state = list,
            modifier = Modifier
                .weight(1f)
                .meeshyScrollFade(fade)
                .semantics { contentDescription = rowLabel },
            verticalAlignment = Alignment.CenterVertically,
            contentPadding = PaddingValues(horizontal = COMPOSER_BAND_EDGE_INSET),
        ) {
            items(shown, key = { it }) { emoji ->
                val insertLabel = stringResource(R.string.composer_text_emojis_insert, emoji)
                Box(
                    modifier = Modifier
                        .size(RAIL_CELL)
                        .clip(CircleShape)
                        .clickable(role = Role.Button) { onInsert(emoji) }
                        .semantics { contentDescription = insertLabel },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(text = emoji, fontSize = RAIL_EMOJI_SIZE)
                }
            }
        }
        Box(
            modifier = Modifier
                .size(RAIL_CELL)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onMore)
                .semantics { contentDescription = moreLabel },
            contentAlignment = Alignment.Center,
        ) {
            Icon(MeeshyIcons.Add, contentDescription = null, tint = composerIconTint(0L), modifier = Modifier.size(GLYPH_SIZE))
        }
    }
}

internal const val COMPOSER_WAND_TAG: String = "composer-wand"
internal const val COMPOSER_EMOJI_RAIL_TAG: String = "composer-emoji-rail"

private val DOOR_SIZE = ComposerOneLineGeometry.FIELD_DOOR_DP.dp
private val RAIL_CELL = MeeshyControlSize.minTouchTarget
private val GLYPH_SIZE = 19.dp
private val RAIL_EMOJI_SIZE = 26.sp
private val SAVE_GLYPH_SIZE = 30.dp
private const val MENTION_INK_ALPHA = 0.28f
private const val DISABLED_ALPHA = 0.4f
