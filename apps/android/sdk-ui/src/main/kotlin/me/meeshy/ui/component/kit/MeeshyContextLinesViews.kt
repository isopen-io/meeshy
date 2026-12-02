package me.meeshy.ui.component.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import kotlinx.coroutines.flow.collectLatest
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.boundedScale

// region L'encre, le texte, le geste : un seul site (fiche § 4 et § 6)

/** Les deux encres d'une ligne : le texte (et son glyphe), puis l'onde et les séparateurs. Miroir de `textInk` / `waveInk`. */
@Immutable
internal data class MeeshyContextInks(val text: Color, val faint: Color)

/** `tint` remplace l'encre ; sinon celle des médias (jetons de la planche) ou celle du thème. */
@Composable
internal fun meeshyContextInks(surface: MeeshyContextSurface, tint: Color?): MeeshyContextInks {
    if (tint == null && surface == MeeshyContextSurface.Media) {
        return MeeshyContextInks(text = MeeshyMediaChromeColors.OnMediaSecondary, faint = MeeshyMediaChromeColors.OnMediaMuted)
    }
    val base = tint ?: when (surface) {
        MeeshyContextSurface.Media -> MeeshyMediaChromeColors.OnMedia
        MeeshyContextSurface.Theme -> MeeshyTheme.tokens.textPrimary
    }
    return MeeshyContextInks(
        text = base.copy(alpha = MeeshyContextLinesRecipe.TEXT_OPACITY),
        faint = base.copy(alpha = MeeshyContextLinesRecipe.WAVE_OPACITY),
    )
}

/** Le texte de K24 : demi-gras, chiffres à chasse fixe, échelle de police plafonnée à ×1,5 (fiche § 5). */
@Composable
internal fun meeshyContextTextStyle(size: TextUnit): TextStyle = TextStyle(
    fontSize = size.boundedScale(MeeshyContextLinesRecipe.MAX_TEXT_SCALE),
    fontWeight = FontWeight.SemiBold,
    fontFeatureSettings = "tnum",
)

/** Un toucher (ou un appui long) de K24 : désactivé, rien ; sinon le retour du site unique de K02, puis l'action. */
private fun fireContextAction(
    enabled: Boolean,
    haptic: MeeshyContextHaptic,
    play: (MeeshyGlassButtonHaptic) -> Unit,
    action: () -> Unit,
) {
    MeeshyGlassButtonTrigger.perform(isEnabled = enabled, haptic = haptic.glassHaptic, play = play, action = action)
}

/**
 * Le geste d'un élément de K24 (fiche § 4) : le toucher part une fois, au relâcher ; l'aide [hint] est l'étiquette du
 * clic ; l'appui long (s'il existe) avale le relâcher qui le suit et s'offre au lecteur d'écran sous [longPressLabel],
 * sinon sous [label]. Sans action, l'élément n'est pas un bouton : seul l'appui long reste. Miroir de `MeeshyContextGesture`.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun meeshyContextGesture(
    source: MutableInteractionSource,
    label: String,
    hint: String?,
    enabled: Boolean,
    haptic: MeeshyContextHaptic,
    longPressLabel: String?,
    action: (() -> Unit)?,
    onLongPress: (() -> Unit)?,
): Modifier {
    val haptics = rememberMeeshyHaptics()
    val play: (MeeshyGlassButtonHaptic) -> Unit = remember(haptics) { { _ -> haptics.light() } }
    val longPressName = MeeshyGlassButtonAccessibilityState.longPressActionName(longPressLabel, label)
    return when {
        action != null && onLongPress == null -> Modifier.clickable(
            interactionSource = source,
            indication = null,
            enabled = enabled,
            onClickLabel = hint,
            role = Role.Button,
            onClick = { fireContextAction(enabled, haptic, play, action) },
        )
        action != null && onLongPress != null -> Modifier.combinedClickable(
            interactionSource = source,
            indication = null,
            enabled = enabled,
            onClickLabel = hint,
            role = Role.Button,
            onLongClickLabel = longPressName,
            onLongClick = { fireContextAction(enabled, haptic, play, onLongPress) },
            onClick = { fireContextAction(enabled, haptic, play, action) },
        )
        onLongPress != null && enabled -> Modifier
            .semantics {
                onLongClick(label = longPressName) {
                    fireContextAction(enabled, haptic, play, onLongPress)
                    true
                }
            }
            .pointerInput(onLongPress, haptic) {
                detectTapGestures(onLongPress = { fireContextAction(enabled, haptic, play, onLongPress) })
            }
        else -> Modifier
    }
}

/**
 * L'opacité d'une ligne : 70 % à l'appui, 85 % au survol, sans échelle, sur 200 ms (immédiat sous « réduire les
 * animations »). Lue dans la seule phase de dessin : l'appui ne recompose rien.
 */
@Composable
internal fun rememberContextLineOpacity(source: InteractionSource): State<Float> {
    val reduceMotion = LocalReduceMotion.current
    val isPressed = source.collectIsPressedAsState()
    val isHovered = source.collectIsHoveredAsState()
    val opacity = remember { Animatable(1f) }
    LaunchedEffect(isPressed, isHovered, reduceMotion) {
        snapshotFlow { MeeshyContextLinesRule.lineOpacity(isPressed.value, isHovered.value) }.collectLatest { target ->
            if (reduceMotion) {
                opacity.snapTo(target)
            } else {
                opacity.animateTo(target, tween(durationMillis = MeeshyContextLinesRecipe.FADE_DURATION_MILLIS, easing = EaseOut))
            }
        }
    }
    return opacity.asState()
}

/** L'opacité d'un élément désactivé : celle de K02. */
internal fun contextEnabledOpacity(enabled: Boolean): Float = if (enabled) 1f else MeeshyContextLinesRecipe.DISABLED_OPACITY

/** Ce que l'élément porte en image : jamais lu (le nom de l'élément le dit). */
@Composable
internal fun ContextSilent(content: @Composable () -> Unit) {
    Box(Modifier.clearAndSetSemantics { }, contentAlignment = Alignment.Center) { content() }
}

// endregion

// region L'onde

/** L'onde : 18 barres au pas de 4, calculées une fois par relevé et dessinées en une passe. Fixe, jamais animée. */
@Composable
private fun MeeshyContextWave(bars: List<Double>, ink: Color) {
    Canvas(
        modifier = Modifier.size(
            width = MeeshyContextLinesRecipe.WAVE_BAR_PITCH * MeeshyContextLinesRecipe.BAR_COUNT,
            height = MeeshyContextLinesRecipe.WAVE_HEIGHT,
        ),
    ) {
        val pitch = MeeshyContextLinesRecipe.WAVE_BAR_PITCH.toPx()
        val barWidth = MeeshyContextLinesRecipe.WAVE_BAR_WIDTH.toPx()
        val maxHeight = size.height
        bars.forEachIndexed { index, level ->
            val height = maxHeight * level.toFloat()
            drawRoundRect(
                color = ink,
                topLeft = Offset(index * pitch, (maxHeight - height) / 2f),
                size = Size(barWidth, height),
                cornerRadius = CornerRadius(barWidth / 2f),
            )
        }
    }
}

// endregion

// region Ligne de son

/**
 * **La ligne de son** : note (ou [leading]), « titre · auteur », onde, durée. Un seul élément pour le lecteur d'écran,
 * nommé [label], bouton s'il y a une [action] ; l'hôte la pose au-dessus du contenu. Le titre cède la largeur, la durée
 * jamais. Absente sans titre, sans onde et sans durée (loi 13). Miroir de `MeeshyContextSoundLine` (iOS).
 *
 * - [levels] : `null`, pas d'onde ; vide, onde de repli ; sinon relevé linéaire 0…1.
 * - [enabled] faux : ni action, ni haptique, opacité de K02 (iOS : `.disabled`).
 * - La cible tactile tient 48 dp par l'agrandissement de Compose, jamais par la mise en page (fiche § 5).
 */
@Composable
public fun MeeshyContextSoundLine(
    label: String,
    modifier: Modifier = Modifier,
    title: String = "",
    levels: List<Float>? = null,
    detail: String? = null,
    systemImage: ImageVector = MeeshyIcons.MusicNote,
    hint: String? = null,
    alignment: MeeshyContextAlignment = MeeshyContextAlignment.Center,
    surface: MeeshyContextSurface = MeeshyContextSurface.Media,
    tint: Color? = null,
    haptic: MeeshyContextHaptic = MeeshyContextHaptic.Light,
    enabled: Boolean = true,
    onLongPress: (() -> Unit)? = null,
    longPressLabel: String? = null,
    action: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
) {
    assert(label.isNotEmpty()) { "MeeshyContextSoundLine : le nom accessible est obligatoire" }
    val bars = remember(levels) { levels?.let { MeeshyContextWaveRule.bars(it, MeeshyContextLinesRecipe.BAR_COUNT) } }
    if (!MeeshyContextLinesRule.soundLineHasContent(title, levels, detail)) return
    val shownTitle = MeeshyContextLinesRule.visibleText(title)
    val shownDetail = MeeshyContextLinesRule.visibleText(detail)
    val inks = meeshyContextInks(surface, tint)
    val style = meeshyContextTextStyle(MeeshyContextLinesRecipe.SOUND_TEXT_SIZE)
    val source = remember { MutableInteractionSource() }
    val opacity = rememberContextLineOpacity(source)
    val enabledOpacity = contextEnabledOpacity(enabled)
    val gesture = meeshyContextGesture(source, label, hint, enabled, haptic, longPressLabel, action, onLongPress)

    Box(
        modifier = modifier.fillMaxWidth(),
        contentAlignment = if (alignment == MeeshyContextAlignment.Center) Alignment.Center else Alignment.CenterStart,
    ) {
        LongPressConfiguration(isOn = onLongPress != null) {
            Row(
                modifier = Modifier
                    .graphicsLayer { alpha = opacity.value * enabledOpacity }
                    .then(gesture)
                    .semantics(mergeDescendants = true) { contentDescription = label },
                horizontalArrangement = Arrangement.spacedBy(MeeshyContextLinesRecipe.SOUND_GAP),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ContextSilent {
                    if (leading != null) {
                        leading()
                    } else {
                        Icon(systemImage, contentDescription = null, tint = inks.text, modifier = Modifier.size(MeeshyContextLinesRecipe.NOTE_SIZE))
                    }
                }
                if (shownTitle != null) {
                    Text(
                        text = shownTitle,
                        modifier = Modifier.weight(1f, fill = false).clearAndSetSemantics { },
                        style = style,
                        color = inks.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (bars != null) ContextSilent { MeeshyContextWave(bars = bars, ink = inks.faint) }
                if (shownDetail != null) {
                    Text(
                        text = shownDetail,
                        modifier = Modifier.clearAndSetSemantics { },
                        style = style,
                        color = inks.text,
                        maxLines = 1,
                        softWrap = false,
                    )
                }
            }
        }
    }
}

// endregion
