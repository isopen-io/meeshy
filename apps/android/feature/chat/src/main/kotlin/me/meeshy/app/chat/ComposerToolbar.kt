package me.meeshy.app.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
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
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageEffectsEditor
import me.meeshy.sdk.model.composer.ComposerCapability
import me.meeshy.sdk.model.composer.ComposerConfiguration
import me.meeshy.sdk.model.composer.ComposerCounterState
import me.meeshy.sdk.model.composer.ComposerIconTint
import me.meeshy.sdk.model.composer.ComposerProtection
import me.meeshy.sdk.model.composer.ComposerToolbarDoors
import me.meeshy.sdk.model.composer.ComposerToolbarLaw
import me.meeshy.sdk.model.composer.ComposerTrailingDoor
import me.meeshy.ui.component.protection.FlameEyeGlyph
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMessageStateColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.component.message.meeshyComposerGlass
import me.meeshy.ui.theme.MeeshyTheme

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
 * La barre d'outils du haut de la plaque (iOS `ComposerToolbarStrip`) : à gauche les bascules
 * qui défilent (éphémère, flou, vue unique, effets), puis la pastille de langue épinglée, puis
 * à droite la caméra puis le chevron de repli ⌄, qui ne défilent jamais. La photothèque n'a plus de porte à elle
 * (#22113, loi 1) : [onLibrary] s'ouvre par l'appui long sur la caméra, et par une action nommée pour TalkBack.
 */
@Composable
internal fun ComposerToolbar(
    effects: MessageEffects,
    languageCode: String,
    showEphemeralRail: Boolean,
    onEphemeral: () -> Unit,
    onVeil: (ComposerProtection) -> Unit,
    onEffects: () -> Unit,
    onPickLanguage: (String) -> Unit,
    onLibrary: (() -> Unit)?,
    onCamera: (() -> Unit)?,
    accentColor: Color,
    onFold: (() -> Unit)? = null,
    configuration: ComposerConfiguration = ComposerConfiguration.CONVERSATION,
    onSticker: (() -> Unit)? = null,
    counter: ComposerCounterState = ComposerCounterState.Hidden,
) {
    val iconTint = composerIconTint(effects.flags)
    val flags = effects.flags
    val scroll = rememberScrollState()
    val fadeWidth = 44.dp
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.sm, end = MeeshySpacing.sm, top = MeeshySpacing.xsPlus, bottom = MeeshySpacing.xxs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
    ) {
        Row(
            modifier = Modifier.weight(1f).testTag(COMPOSER_TOOLBAR_LEADING_TAG),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
        ) {
            Row(
                modifier = Modifier
                    .weight(1f, fill = false)
                    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                    .drawWithContent {
                        drawContent()
                        if (scroll.canScrollForward) {
                            val fade = fadeWidth.toPx().coerceAtMost(size.width)
                            drawRect(
                                brush = Brush.horizontalGradient(
                                    listOf(Color.Black, Color.Transparent),
                                    startX = size.width - fade,
                                    endX = size.width,
                                ),
                                blendMode = BlendMode.DstIn,
                            )
                        }
                    }
                    .horizontalScroll(scroll),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
            ) {
                if (configuration.offers(ComposerCapability.EPHEMERAL)) {
                    val ephemeralChoice = EphemeralChoice.of(effects)
                    val ephemeralOn = MessageEffectFlags.has(flags, MessageEffectFlags.EPHEMERAL)
                    val ephemeralTint = composerProtectionColor(ComposerProtection.EPHEMERAL, forIcon = true)
                    val ephemeralDescription = if (ephemeralOn) {
                        stringResource(R.string.chat_ephemeral_active, ephemeralChoiceA11y(ephemeralChoice))
                    } else {
                        stringResource(R.string.chat_ephemeral_activate)
                    }
                    ComposerToolToggle(
                        icon = if (ephemeralOn || showEphemeralRail) MeeshyIcons.FlameFilled else MeeshyIcons.Flame,
                        glyph = if (ephemeralChoice == EphemeralChoice.AfterRead) {
                            { _ -> FlameEyeGlyph(size = 16.dp, tint = ephemeralTint) }
                        } else {
                            null
                        },
                        active = ephemeralOn,
                        label = (ephemeralChoice as? EphemeralChoice.Duration)
                            ?.let { stringResource(ephemeralDurationLabel(it.duration)) },
                        tint = iconTint,
                        activeTint = ephemeralTint,
                        description = ephemeralDescription,
                        onClick = onEphemeral,
                    )
                }
                if (configuration.offers(ComposerCapability.BLUR)) {
                    val blurOn = MessageEffectFlags.has(flags, MessageEffectFlags.BLURRED)
                    ComposerToolToggle(
                        icon = if (blurOn) MeeshyIcons.EyeOffFilled else MeeshyIcons.EyeOff,
                        active = blurOn,
                        label = if (blurOn) stringResource(R.string.chat_effect_blurred) else null,
                        tint = iconTint,
                        activeTint = composerProtectionColor(ComposerProtection.BLURRED),
                        description = stringResource(R.string.chat_effect_blurred),
                        onClick = { onVeil(ComposerProtection.BLURRED) },
                    )
                }
                if (configuration.offers(ComposerCapability.VIEW_ONCE)) {
                    val onceOn = MessageEffectFlags.has(flags, MessageEffectFlags.VIEW_ONCE)
                    ComposerToolToggle(
                        glyph = { color -> ViewOnceGlyph(filled = onceOn, color = color) },
                        active = onceOn,
                        label = if (onceOn) stringResource(R.string.chat_effect_view_once) else null,
                        tint = iconTint,
                        activeTint = composerProtectionColor(ComposerProtection.VIEW_ONCE),
                        description = stringResource(R.string.chat_effect_view_once),
                        onClick = { onVeil(ComposerProtection.VIEW_ONCE) },
                    )
                }
                if (configuration.offers(ComposerCapability.EFFECTS)) {
                    val count = MessageEffectsEditor.activeCount(effects.copy(flags = flags and MessageEffectFlags.LIFECYCLE_MASK.inv()))
                    ComposerToolToggle(
                        icon = MeeshyIcons.MagicWand,
                        active = count > 0,
                        label = if (count > 0) count.toString() else null,
                        tint = iconTint,
                        activeTint = iconTint,
                        description = stringResource(R.string.chat_effects_open),
                        onClick = onEffects,
                    )
                }
                // Le sticker après les bascules (iOS `UniversalComposerBar+Toolbar`, #9082) : rendu seulement si l'hôte sait
                // ouvrir la feuille (loi 4).
                if (configuration.offers(ComposerCapability.STICKER) && onSticker != null) {
                    ComposerGlassDoor(MeeshyIcons.Sticker, stringResource(R.string.composer_attach_sticker), iconTint, onSticker)
                }
            }
            if (configuration.offers(ComposerCapability.LANGUAGE)) {
                ComposerLanguagePill(
                    languageCode = languageCode,
                    tint = iconTint,
                    accentColor = accentColor,
                    onPick = onPickLanguage,
                    collapsed = scroll.maxValue > 0,
                )
            }
        }
        ComposerCharacterCounter(counter)
        val doors = ComposerToolbarDoors.trailing(
            offersCamera = onCamera != null,
            offersFold = onFold != null,
        )
        doors.forEach { door ->
            when (door) {
                ComposerTrailingDoor.CAMERA -> onCamera?.let { ComposerCameraDoor(iconTint, it, onLibrary) }
                ComposerTrailingDoor.FOLD -> Unit
            }
        }
        // Le ⌄ ferme la rangée, tout à l'angle droit (iOS `foldButton`, #8642) : il apparaît et
        // s'efface (clavier levé, prise vocale) en fondu + échelle 0,8 ancrée en haut à droite.
        AnimatedVisibility(
            visible = ComposerTrailingDoor.FOLD in doors,
            enter = fadeIn() + scaleIn(initialScale = 0.8f, transformOrigin = TransformOrigin(1f, 0f)),
            exit = fadeOut() + scaleOut(targetScale = 0.8f, transformOrigin = TransformOrigin(1f, 0f)),
        ) {
            val fold = remember { mutableStateOf(onFold) }
            if (onFold != null) fold.value = onFold
            ComposerFoldDoor(tint = iconTint, onClick = { fold.value?.invoke() })
        }
    }
}

/**
 * Le chevron de repli : glyphe gras dans un cercle de verre de 30, cible de 44 dont le débord
 * vertical (-7) ne grossit pas la rangée (iOS `foldButton`).
 */
@Composable
private fun ComposerFoldDoor(tint: Color, onClick: () -> Unit) {
    val label = stringResource(R.string.composer_fold)
    Box(
        modifier = Modifier
            .composerDoorTarget()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(30.dp)
                .composerInnerGlass(CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(imageVector = MeeshyIcons.ChevronDown, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
        }
    }
}

/** Le « 1 » cerclé de la vue unique (SF `1.circle` / `1.circle.fill`). */
@Composable
private fun ViewOnceGlyph(filled: Boolean, color: Color) {
    Box(
        modifier = Modifier
            .size(14.dp)
            .then(if (filled) Modifier.background(color, CircleShape) else Modifier.border(1.4.dp, color, CircleShape)),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = "1",
            color = if (filled) Color.White else color,
            fontSize = 9.sp,
            lineHeight = 9.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

/**
 * Une bascule de la barre d'outils : capsule h8 v4, glyphe 12 semibold ; armée, elle prend un
 * fond de sa teinte à 15 %, un contour à 30 % et son libellé 11 bold.
 */
@Composable
private fun ComposerToolToggle(
    active: Boolean,
    label: String?,
    tint: Color,
    activeTint: Color,
    description: String,
    onClick: () -> Unit,
    icon: ImageVector? = null,
    glyph: (@Composable (Color) -> Unit)? = null,
) {
    val color = if (active) activeTint else tint
    val shape = CircleShape
    Row(
        modifier = Modifier
            .height(30.dp)
            .clip(shape)
            .then(
                if (active) {
                    Modifier
                        .background(activeTint.copy(alpha = 0.15f), shape)
                        .border(0.5.dp, activeTint.copy(alpha = 0.3f), shape)
                } else {
                    Modifier
                },
            )
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description }
            .padding(horizontal = MeeshySpacing.sm, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        when {
            glyph != null -> glyph(color)
            icon != null -> Icon(imageVector = icon, contentDescription = null, tint = color, modifier = Modifier.size(16.dp))
        }
        if (label != null) {
            Text(text = label, color = color, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        }
    }
}

/**
 * La cible de 44 d'une porte de la bande (iOS `glassDoorButton` / `foldButton`) : son débord vertical (-7) ne
 * grossit pas la rangée, qui garde la hauteur d'un glyphe de 30.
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

/** Une porte de la bande (photothèque, caméra, sticker) : glyphe 19 dans une cible de 44 (iOS `glassDoorButton`). */
@Composable
private fun ComposerGlassDoor(icon: ImageVector, label: String, tint: Color, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .composerDoorTarget()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = Modifier.size(19.dp))
    }
}

/**
 * La caméra de l'angle, deux gestes (iOS `ComposerCameraDoorButton`, #22113) : le toucher ouvre la caméra, l'appui long
 * la photothèque — sans rouvrir la caméra au relâcher — et TalkBack a l'action nommée « Ouvrir toute la photothèque ».
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ComposerCameraDoor(tint: Color, onCamera: () -> Unit, onLibrary: (() -> Unit)?) {
    val haptics = rememberMeeshyHaptics()
    val label = stringResource(R.string.composer_attach_camera)
    val libraryLabel = stringResource(R.string.composer_panel_handle_open_library)
    Box(
        modifier = Modifier
            .composerDoorTarget()
            .combinedClickable(
                role = Role.Button,
                onClick = onCamera,
                onLongClickLabel = onLibrary?.let { libraryLabel },
                onLongClick = onLibrary?.let { open -> { haptics.medium(); open() } },
            )
            .semantics {
                contentDescription = label
                if (onLibrary != null) {
                    customActions = listOf(CustomAccessibilityAction(libraryLabel) { onLibrary(); true })
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(imageVector = MeeshyIcons.Camera, contentDescription = null, tint = tint, modifier = Modifier.size(19.dp))
    }
}

/** Le repère de test du rail de l'éphémère et de chacune de ses pastilles. */
/** Les bascules et la pastille de langue : elles prennent toute la place libre, les portes de droite gardent l'angle (iOS `Spacer`). */
internal const val COMPOSER_TOOLBAR_LEADING_TAG: String = "composer-toolbar-leading"
internal const val EPHEMERAL_RAIL_TAG: String = "composer-ephemeral-rail"
internal const val EPHEMERAL_OFF_CHIP_TAG: String = "composer-ephemeral-off"
internal fun ephemeralChoiceChipTag(choice: EphemeralChoice): String = when (choice) {
    EphemeralChoice.AfterRead -> "composer-ephemeral-after-read"
    is EphemeralChoice.Duration -> "composer-ephemeral-${choice.duration.seconds}"
}

/** Le libellé court d'un choix : « Après lecture » ou « 15 s » (iOS `EphemeralChoiceCopy.chipLabel`). */
@Composable
internal fun ephemeralChoiceLabel(choice: EphemeralChoice): String = when (choice) {
    EphemeralChoice.AfterRead -> stringResource(R.string.chat_ephemeral_after_read)
    is EphemeralChoice.Duration -> stringResource(ephemeralDurationLabel(choice.duration))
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
 * toucher arme (ou désarme) l'éphémère avec ce choix.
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
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.sm, end = MeeshySpacing.sm, top = MeeshySpacing.sm)
            .clip(railShape)
            .background(if (dark) Color.Black.copy(alpha = 0.3f) else Color.White.copy(alpha = 0.9f))
            .border(0.5.dp, tint.copy(alpha = 0.2f), railShape)
            .testTag(EPHEMERAL_RAIL_TAG)
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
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
