package me.meeshy.app.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.composer.ComposerIconTint
import me.meeshy.sdk.model.composer.ComposerProtection
import me.meeshy.sdk.model.composer.ComposerToolbarLaw
import me.meeshy.ui.component.protection.FlameEyeGlyph
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMessageStateColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.component.message.meeshyComposerGlass
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.component.kit.meeshyScrollFade
import me.meeshy.ui.component.kit.rememberMeeshyScrollFade

/** La couleur d'état d'une protection (iOS `ComposerProtection.tint`) ; l'éphémère prend son encre en clair. */
@Composable
internal fun composerProtectionColor(protection: ComposerProtection, forIcon: Boolean = false): Color = when (protection) {
    ComposerProtection.EPHEMERAL -> if (forIcon && !MeeshyTheme.isDark) MeeshyTheme.tokens.errorInk else MeeshyTheme.tokens.error
    ComposerProtection.VIEW_ONCE -> MeeshyMessageStateColors.ViewOnce
    ComposerProtection.BLURRED -> MeeshyMessageStateColors.Concealed
}

/** UNE loi de teinte pour toutes les icônes du verre (iOS `ComposerIconTint`). */
@Composable
internal fun composerIconTint(flags: Long): Color = when (val tint = ComposerToolbarLaw.iconTint(flags)) {
    is ComposerIconTint.Protection -> composerProtectionColor(tint.protection, forIcon = true)
    ComposerIconTint.Brand -> MeeshyPalette.Indigo500
    ComposerIconTint.Common -> MeeshyTheme.tokens.textSecondary
}

/**
 * Le verre « dans le verre » des contrôles de la rangée ((+), champ, bande d'emojis) : un lavis
 * clair et le liseré liquide, sans second flou (iOS `adaptiveLiquidGlass` sur la plaque).
 */
@Composable
internal fun Modifier.composerInnerGlass(shape: Shape, tint: Color? = null): Modifier = meeshyComposerGlass(shape, tint)

/**
 * La cible de 44 d'une porte du champ (iOS `glassDoorButton`) : son débord vertical (-7) ne grossit pas la ligne, qui
 * garde la hauteur d'un glyphe de 30.
 */
private fun Modifier.composerDoorTarget(): Modifier = this
    .layout { measurable, constraints ->
        val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
        val trim = 7.dp.roundToPx()
        val height = (placeable.height - 2 * trim).coerceAtLeast(0)
        layout(placeable.width, height) { placeable.place(0, -trim) }
    }
    .size(44.dp)
    .clip(CircleShape)

/**
 * La photo de la fin du champ, deux gestes (iOS `ComposerCameraDoorButton`, A2, #22113) : le toucher ouvre la caméra,
 * l'appui long la photothèque — sans rouvrir la caméra au relâcher — et TalkBack a l'action nommée « Ouvrir toute la
 * photothèque ».
 */
@Composable
internal fun ComposerCameraDoor(tint: Color, onCamera: () -> Unit, onLibrary: (() -> Unit)?) {
    ComposerPhotoDoor(
        tint = tint,
        label = stringResource(R.string.composer_attach_camera),
        onTap = onCamera,
        holdLabel = stringResource(R.string.composer_panel_handle_open_library),
        onHold = onLibrary,
    )
}

/**
 * La même photo pendant une prise vocale (iOS `ComposerCameraDoorButton(symbol: "photo")`, I5, #24433) : la caméra
 * prendrait le micro, l'image vient donc de la photothèque, au toucher comme à l'appui long.
 */
@Composable
internal fun ComposerLibraryDoor(tint: Color, onLibrary: () -> Unit) {
    ComposerPhotoDoor(
        tint = tint,
        label = stringResource(R.string.composer_recording_add_image),
        onTap = onLibrary,
        onHold = onLibrary,
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ComposerPhotoDoor(
    tint: Color,
    label: String,
    onTap: () -> Unit,
    holdLabel: String? = null,
    onHold: (() -> Unit)? = null,
) {
    val haptics = rememberMeeshyHaptics()
    Box(
        modifier = Modifier
            .composerDoorTarget()
            .combinedClickable(
                role = Role.Button,
                onClick = onTap,
                onLongClickLabel = holdLabel.takeIf { onHold != null },
                onLongClick = onHold?.let { open -> { haptics.medium(); open() } },
            )
            .semantics {
                contentDescription = label
                if (onHold != null && holdLabel != null) {
                    customActions = listOf(CustomAccessibilityAction(holdLabel) { onHold(); true })
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(imageVector = MeeshyIcons.Photo, contentDescription = null, tint = tint, modifier = Modifier.size(19.dp))
    }
}

/** Le repère de test du rail de l'éphémère et de chacune de ses pastilles. */
internal const val EPHEMERAL_RAIL_TAG: String = "composer-ephemeral-rail"
internal const val EPHEMERAL_OFF_CHIP_TAG: String = "composer-ephemeral-off"
internal fun ephemeralChoiceChipTag(choice: EphemeralChoice): String = when (choice) {
    EphemeralChoice.AfterRead -> "composer-ephemeral-after-read"
    is EphemeralChoice.Duration -> "composer-ephemeral-${choice.duration.seconds}"
}

/** Le libellé court d'un choix : « Après lecture » ou « 15 s » (iOS `EphemeralChoiceCopy.chipLabel`). */
@Composable
internal fun ephemeralChoiceLabel(choice: EphemeralChoice): String = stringResource(ephemeralChoiceLabelRes(choice))

/** La ressource de [ephemeralChoiceLabel], pour qui la lit hors composition (l'annonce du détail armé). */
internal fun ephemeralChoiceLabelRes(choice: EphemeralChoice): Int = when (choice) {
    EphemeralChoice.AfterRead -> R.string.chat_ephemeral_after_read
    is EphemeralChoice.Duration -> ephemeralDurationLabel(choice.duration)
}

/** Le libellé dit au lecteur d'écran (iOS `EphemeralChoiceCopy.displayLabel`). */
@Composable
internal fun ephemeralChoiceA11y(choice: EphemeralChoice?): String = when (choice) {
    EphemeralChoice.AfterRead -> stringResource(R.string.chat_ephemeral_after_read_a11y)
    is EphemeralChoice.Duration -> stringResource(ephemeralDurationLabel(choice.duration))
    null -> ""
}

/**
 * Le sélecteur de l'éphémère, DANS la plaque — miroir de iOS `ephemeralDurationPicker`
 * (#8303) : « Désactivé », la flamme-œil « Après lecture », puis 15 s et les durées. Un
 * toucher arme (ou désarme) l'éphémère avec ce choix. Ses puces se fondent au bord derrière lequel il reste à défiler,
 * comme les emojis de la bande (retour porteur du 2026-12-18, l'estompe du kit K04) ; le verre et son liseré, eux,
 * restent entiers.
 */
@Composable
internal fun ComposerEphemeralRail(
    selected: EphemeralChoice?,
    accentColor: Color,
    onPick: (EphemeralChoice?) -> Unit,
) {
    val dark = MeeshyTheme.isDark
    val tint = composerProtectionColor(ComposerProtection.EPHEMERAL, forIcon = true)
    val railShape = RoundedCornerShape(MeeshyRadius.lg)
    val scroll = rememberScrollState()
    val fade = rememberMeeshyScrollFade(scroll)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.sm, end = MeeshySpacing.sm, top = MeeshySpacing.sm)
            .clip(railShape)
            .background(if (dark) Color.Black.copy(alpha = 0.3f) else Color.White.copy(alpha = 0.9f))
            .border(0.5.dp, tint.copy(alpha = 0.2f), railShape)
            .testTag(EPHEMERAL_RAIL_TAG)
            .meeshyScrollFade(fade)
            .horizontalScroll(scroll)
            .padding(horizontal = COMPOSER_BAND_EDGE_INSET, vertical = MeeshySpacing.sm),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val off = selected == null
        val offLabel = stringResource(R.string.chat_ephemeral_off)
        Text(
            text = offLabel,
            color = if (off) Color.White else composerIconTint(0L),
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            modifier = Modifier
                .clip(CircleShape)
                .background(
                    when {
                        off -> accentColor
                        dark -> Color.White.copy(alpha = 0.08f)
                        else -> Color.Black.copy(alpha = 0.04f)
                    },
                )
                .clickable(role = Role.Button) { onPick(null) }
                .semantics {
                    contentDescription = offLabel
                    this.selected = off
                }
                .testTag(EPHEMERAL_OFF_CHIP_TAG)
                .padding(horizontal = MeeshySpacing.mdPlus, vertical = MeeshySpacing.xsPlus),
        )
        EphemeralChoice.menu.forEach { choice ->
            val on = choice == selected
            val a11y = ephemeralChoiceA11y(choice)
            val content = if (on) Color.White else tint
            Row(
                modifier = Modifier
                    .clip(CircleShape)
                    .background(if (on) tint else tint.copy(alpha = 0.1f))
                    .border(0.5.dp, tint.copy(alpha = 0.3f), CircleShape)
                    .clickable(role = Role.Button) { onPick(choice) }
                    .semantics(mergeDescendants = true) {
                        contentDescription = a11y
                        this.selected = on
                    }
                    .testTag(ephemeralChoiceChipTag(choice))
                    .padding(horizontal = MeeshySpacing.mdPlus, vertical = MeeshySpacing.xsPlus),
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (choice == EphemeralChoice.AfterRead) {
                    FlameEyeGlyph(size = 13.dp, tint = content)
                } else {
                    Icon(MeeshyIcons.FlameFilled, contentDescription = null, tint = content, modifier = Modifier.size(11.dp))
                }
                Text(
                    text = ephemeralChoiceLabel(choice),
                    color = content,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                )
            }
        }
    }
}
