package me.meeshy.app.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageEffectOption
import me.meeshy.sdk.model.composer.ComposerConfiguration
import me.meeshy.sdk.model.composer.ComposerWandMenu
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **Ce que la baguette pose dans la bande unique** ([ComposerFieldBand], occupant « options d'outil ») : les durées de
 * l'éphémère quand il est armé, puis le menu de la page ouverte. Les deux vont ensemble : la bande les entre et les sort
 * d'un seul geste.
 */
@Composable
internal fun ComposerWandBand(
    page: ComposerWandMenu.Page,
    effects: MessageEffects,
    configuration: ComposerConfiguration,
    accentColor: Color,
    onPickEphemeral: (EphemeralChoice?) -> Unit,
    onRow: (ComposerWandMenu.Row) -> Unit,
) {
    Column {
        if (ComposerWandMenu.showsOptionsBar(menuOpen = true, effects = effects)) {
            ComposerEphemeralRail(selected = EphemeralChoice.of(effects), accentColor = accentColor, onPick = onPickEphemeral)
        }
        ComposerWandMenuPanel(
            rows = ComposerWandMenu.rows(page, effects, wandOffer(configuration)),
            maxHeight = composerBandCeiling(),
            accentColor = accentColor,
            onRow = onRow,
        )
    }
}

/**
 * **Le menu de la baguette**, posé dans la bande au-dessus du champ (iOS `ComposerWandMenuPanel`, E1, E2). Il ne décide
 * rien : il rend [ComposerWandMenu.rows] et rend chaque toucher à la barre. Chaque rangée porte son icône ; une case se
 * coche (TalkBack la dit cochée), un sous-menu dit combien d'effets il arme. Il ne dépasse jamais [maxHeight]
 * (`ComposerPanelHeightLaw.bandCeiling`) et défile au-delà : clavier levé sur un petit téléphone, la rangée de saisie
 * reste à l'écran.
 */
@Composable
internal fun ComposerWandMenuPanel(
    rows: List<ComposerWandMenu.Row>,
    accentColor: Color,
    onRow: (ComposerWandMenu.Row) -> Unit,
    maxHeight: Dp,
) {
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.sm, end = MeeshySpacing.sm, top = MeeshySpacing.sm)
            .heightIn(max = maxHeight)
            .clip(shape)
            .composerInnerGlass(shape)
            .testTag(COMPOSER_WAND_MENU_TAG)
            .verticalScroll(rememberScrollState())
            .padding(vertical = MeeshySpacing.xs),
    ) {
        rows.forEach { row -> WandRow(row, accentColor, onRow) }
    }
}

@Composable
private fun WandRow(row: ComposerWandMenu.Row, accentColor: Color, onRow: (ComposerWandMenu.Row) -> Unit) {
    val muted = MeeshyTheme.tokens.textMuted
    if (row is ComposerWandMenu.Row.Header) {
        Text(
            text = stringResource(wandPageTitle(row.page)),
            color = muted,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier
                .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs)
                .semantics { heading() },
        )
        return
    }
    val error = MeeshyTheme.tokens.errorInk
    val ink = if (row == ComposerWandMenu.Row.ClearAll) error else accentColor
    val gesture = when (row) {
        is ComposerWandMenu.Row.Toggle -> Modifier.toggleable(value = row.checked, role = Role.Checkbox) { onRow(row) }
        else -> Modifier.clickable(role = Role.Button) { onRow(row) }
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = ROW_MIN_HEIGHT)
            .then(gesture)
            .padding(horizontal = MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Box(modifier = Modifier.width(ICON_COLUMN), contentAlignment = Alignment.Center) { WandRowIcon(row, ink) }
        Text(
            text = wandRowLabel(row),
            color = if (row == ComposerWandMenu.Row.ClearAll) error else MeeshyTheme.tokens.textPrimary,
            fontSize = 15.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        WandRowTrailing(row, accentColor, muted)
    }
}

@Composable
private fun WandRowIcon(row: ComposerWandMenu.Row, ink: Color) {
    when (row) {
        is ComposerWandMenu.Row.Toggle ->
            if (row.option == MessageEffectOption.VIEW_ONCE) {
                ViewOnceGlyph(filled = row.checked, color = ink)
            } else {
                Icon(effectIcon(row.option, row.checked), contentDescription = null, tint = ink, modifier = Modifier.size(20.dp))
            }
        is ComposerWandMenu.Row.Submenu -> Icon(submenuIcon(row.page), contentDescription = null, tint = ink, modifier = Modifier.size(20.dp))
        ComposerWandMenu.Row.Back -> Icon(MeeshyIcons.ChevronBackward, contentDescription = null, tint = ink, modifier = Modifier.size(20.dp))
        ComposerWandMenu.Row.ClearAll -> Icon(MeeshyIcons.CloseCircle, contentDescription = null, tint = ink, modifier = Modifier.size(20.dp))
        is ComposerWandMenu.Row.Header -> Unit
    }
}

@Composable
private fun WandRowTrailing(row: ComposerWandMenu.Row, accentColor: Color, muted: Color) {
    when (row) {
        is ComposerWandMenu.Row.Toggle -> if (row.checked) {
            Icon(MeeshyIcons.Check, contentDescription = null, tint = accentColor, modifier = Modifier.size(18.dp))
        }
        is ComposerWandMenu.Row.Submenu -> Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        ) {
            if (row.armed > 0) {
                Text(text = row.armed.toString(), color = accentColor, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
            Icon(MeeshyIcons.ChevronForward, contentDescription = null, tint = muted, modifier = Modifier.size(18.dp))
        }
        else -> Unit
    }
}

@Composable
private fun wandRowLabel(row: ComposerWandMenu.Row): String = when (row) {
    is ComposerWandMenu.Row.Header -> stringResource(wandPageTitle(row.page))
    is ComposerWandMenu.Row.Toggle -> stringResource(panelEffectLabel(row.option))
    is ComposerWandMenu.Row.Submenu -> stringResource(wandPageTitle(row.page))
    ComposerWandMenu.Row.Back -> stringResource(R.string.chat_back)
    ComposerWandMenu.Row.ClearAll -> stringResource(R.string.chat_effects_panel_clear_all)
}

private fun wandPageTitle(page: ComposerWandMenu.Page): Int = when (page) {
    ComposerWandMenu.Page.ROOT -> R.string.composer_wand_protection
    ComposerWandMenu.Page.APPEARANCE -> R.string.composer_wand_appearance
    ComposerWandMenu.Page.CONTINUOUS -> R.string.composer_wand_continuous
}

private fun submenuIcon(page: ComposerWandMenu.Page): ImageVector = when (page) {
    ComposerWandMenu.Page.CONTINUOUS -> MeeshyIcons.AllInclusive
    else -> MeeshyIcons.Sparkles
}

internal fun panelEffectLabel(option: MessageEffectOption): Int = when (option) {
    MessageEffectOption.SHAKE -> R.string.chat_effects_panel_shake
    MessageEffectOption.ZOOM -> R.string.chat_effects_panel_zoom
    MessageEffectOption.EXPLODE -> R.string.chat_effects_panel_explode
    MessageEffectOption.CONFETTI -> R.string.chat_effects_panel_confetti
    MessageEffectOption.FIREWORKS -> R.string.chat_effects_panel_fireworks
    MessageEffectOption.WAOO -> R.string.chat_effects_panel_waoo
    MessageEffectOption.GLOW -> R.string.chat_effects_panel_glow
    MessageEffectOption.PULSE -> R.string.chat_effects_panel_pulse
    MessageEffectOption.RAINBOW -> R.string.chat_effects_panel_rainbow
    MessageEffectOption.SPARKLE -> R.string.chat_effects_panel_sparkle
    MessageEffectOption.EPHEMERAL -> R.string.composer_wand_ephemeral
    MessageEffectOption.BLURRED -> R.string.chat_effect_blurred
    MessageEffectOption.VIEW_ONCE -> R.string.chat_effect_view_once
}

internal fun effectIcon(option: MessageEffectOption, checked: Boolean): ImageVector = when (option) {
    MessageEffectOption.EPHEMERAL -> if (checked) MeeshyIcons.FlameFilled else MeeshyIcons.Flame
    MessageEffectOption.BLURRED -> if (checked) MeeshyIcons.EyeOffFilled else MeeshyIcons.EyeOff
    MessageEffectOption.SHAKE -> MeeshyIcons.Vibration
    MessageEffectOption.ZOOM -> MeeshyIcons.ZoomOutMap
    MessageEffectOption.EXPLODE -> MeeshyIcons.Grain
    MessageEffectOption.CONFETTI -> MeeshyIcons.Celebration
    MessageEffectOption.FIREWORKS -> MeeshyIcons.Sparkles
    MessageEffectOption.GLOW -> MeeshyIcons.WbSunny
    MessageEffectOption.PULSE -> MeeshyIcons.HeartFilled
    MessageEffectOption.RAINBOW -> MeeshyIcons.Gradient
    MessageEffectOption.SPARKLE -> MeeshyIcons.Bolt
    else -> MeeshyIcons.StarFilled
}

/** Le « 1 » cerclé de la vue unique (SF `1.circle` / `1.circle.fill`) : décoratif, la rangée dit déjà « Vue unique ». */
@Composable
internal fun ViewOnceGlyph(filled: Boolean, color: Color) {
    Box(
        modifier = Modifier
            .size(16.dp)
            .then(if (filled) Modifier.background(color, CircleShape) else Modifier.border(1.4.dp, color, CircleShape))
            .clearAndSetSemantics { },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = "1",
            color = if (filled) Color.White else color,
            fontSize = 10.sp,
            lineHeight = 10.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

internal fun ephemeralDurationLabel(duration: EphemeralDuration): Int = when (duration) {
    EphemeralDuration.FIFTEEN_SECONDS -> R.string.chat_effect_duration_15s
    EphemeralDuration.THIRTY_SECONDS -> R.string.chat_effect_duration_30s
    EphemeralDuration.ONE_MINUTE -> R.string.chat_effect_duration_1m
    EphemeralDuration.FIVE_MINUTES -> R.string.chat_effect_duration_5m
    EphemeralDuration.ONE_HOUR -> R.string.chat_effect_duration_1h
    EphemeralDuration.TWENTY_FOUR_HOURS -> R.string.chat_effect_duration_24h
}

internal const val COMPOSER_WAND_MENU_TAG: String = "composer-wand-menu"

private val ROW_MIN_HEIGHT = MeeshyControlSize.minTouchTarget
private val ICON_COLUMN = 24.dp
