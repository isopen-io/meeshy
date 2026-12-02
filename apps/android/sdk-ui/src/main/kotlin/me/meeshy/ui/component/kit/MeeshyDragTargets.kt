package me.meeshy.ui.component.kit

import android.os.Build
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlin.math.roundToInt
import me.meeshy.sdk.model.chrome.resolveGlassRendering
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.LocalGlassBackdrop
import me.meeshy.ui.component.chrome.rememberReduceTransparency
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **Les deux cibles du glisser (K25)** : la duplication en haut, la poubelle en bas. Pendant un glisser, deux disques de
 * verre apparaissent ; celui que le doigt survole grossit (la poubelle rougit), un `medium` marque l'entrée, et lâcher
 * dessus appelle l'hôte.
 *
 * Le composant ne connaît que des rectangles, un point de doigt (par [MeeshyDragTargetsState]) et deux rappels : il sert
 * hors du composer, sur toute surface où l'on glisse un élément. Il ne prend AUCUN toucher, ne porte aucune légende, et ne
 * dessine une cible que si son rappel est passé. Le [modifier] fixe l'étendue du calque (celle de la vue qui porte le
 * glisser) ; hors glisser, rien n'est dans l'arbre.
 *
 * - [topSlot], [bottomSlot] : les rectangles (pixels, dans l'espace de la vue) laissés par l'en-tête et par la pilule ; `null` :
 *   à `MeeshySpacing.lg` des bords sûrs ;
 * - [labels] : les quatre noms accessibles, traduits par l'hôte ;
 * - [tone] : celui de l'hôte par défaut ; [haptic] `None` laisse l'hôte jouer le sien.
 *
 * Les rappels sont relus à chaque composition pendant un glisser et rendus à sa fermeture : l'état ne retient rien de
 * l'hôte entre deux glissers. Seules l'échelle et l'opacité s'animent, en phase de dessin. Jumeau iOS : `MeeshyDragTargets`.
 */
@Composable
public fun MeeshyDragTargets(
    state: MeeshyDragTargetsState,
    labels: MeeshyDragTargetsLabels,
    modifier: Modifier = Modifier,
    topSlot: Rect? = null,
    bottomSlot: Rect? = null,
    tone: MeeshyGlassTone? = null,
    haptic: MeeshyDragTargetsHaptic = MeeshyDragTargetsHaptic.Medium,
    duplicateGlyph: @Composable (glyphSize: Dp) -> Unit = { DragTargetIcon(MeeshyIcons.LibraryAdd, it) },
    removeGlyph: @Composable (glyphSize: Dp) -> Unit = { DragTargetIcon(MeeshyIcons.Delete, it) },
    onDuplicate: (() -> Unit)? = null,
    onRemove: (() -> Unit)? = null,
) {
    MeeshyDragTargetsHost(
        state = state, labels = labels, modifier = modifier, topSlot = topSlot, bottomSlot = bottomSlot, tone = tone,
        haptic = haptic, duplicateGlyph = duplicateGlyph, removeGlyph = removeGlyph, onDuplicate = onDuplicate,
        onRemove = onRemove, announcer = null,
    )
}

/**
 * Le corps de [MeeshyDragTargets]. [announcer] `null` : celui de la vue (TalkBack actif seulement) ; un témoin passe le sien.
 *
 * Pendant la sortie, le disque garde l'état qu'il avait au lâcher (la poubelle reste rouge le temps de son fondu), comme la
 * vue iOS retirée par sa transition : seule l'opacité bouge, jamais l'échelle.
 */
@Composable
internal fun MeeshyDragTargetsHost(
    state: MeeshyDragTargetsState,
    labels: MeeshyDragTargetsLabels,
    modifier: Modifier,
    topSlot: Rect?,
    bottomSlot: Rect?,
    tone: MeeshyGlassTone?,
    haptic: MeeshyDragTargetsHaptic,
    duplicateGlyph: @Composable (glyphSize: Dp) -> Unit,
    removeGlyph: @Composable (glyphSize: Dp) -> Unit,
    onDuplicate: (() -> Unit)?,
    onRemove: (() -> Unit)?,
    announcer: AccessibilityAnnouncer?,
) {
    val reduceMotion = LocalReduceMotion.current
    val isActive = state.isActive
    val hovered = state.hovered
    val view = LocalView.current
    val spoken = remember(view, announcer) { announcer ?: AccessibilityAnnouncer.forView(view) }
    val currentLabels = rememberUpdatedState(labels)
    LaunchedEffect(hovered) {
        hovered?.let { spoken.announce(currentLabels.value.name(it, isHot = true)) }
    }
    val held = remember { HeldTarget() }
    if (isActive) {
        SideEffect {
            state.bind(haptic, onDuplicate, onRemove)
            held.target = hovered
        }
    }
    DisposableEffect(state) { onDispose { state.release() } }

    val presence = remember { Animatable(if (isActive) 1f else 0f) }
    var shown by remember { mutableStateOf(isActive) }
    LaunchedEffect(isActive) {
        if (isActive) {
            shown = true
            presence.animateTo(1f, MeeshyDragTargetsRecipe.appear())
        } else {
            presence.animateTo(0f, MeeshyDragTargetsRecipe.exit())
            shown = false
        }
    }
    if (!isActive && !shown) return

    val offered = MeeshyDragTargetsRule.offered(duplicate = onDuplicate != null, remove = onRemove != null)
    MeeshyDragTargetsLayer(
        state = state,
        isActive = isActive,
        hovered = if (isActive) hovered else held.target,
        offered = offered,
        topSlot = topSlot,
        bottomSlot = bottomSlot,
        labels = labels,
        tone = tone,
        duplicateGlyph = duplicateGlyph,
        removeGlyph = removeGlyph,
        reduceMotion = reduceMotion,
        presence = presence,
        modifier = modifier,
    )
}

/** La cible survolée au dernier instant du glisser, que la sortie fige : une mémoire de composition, jamais un état observé. */
private class HeldTarget {
    var target: MeeshyDragTarget? = null
}

@Composable
private fun DragTargetIcon(icon: ImageVector, glyphSize: Dp) {
    Icon(imageVector = icon, contentDescription = null, modifier = Modifier.size(glyphSize))
}

/** Les mesures du calque, prises à l'apparition et au changement de mise en page, jamais par mouvement du doigt. */
@Immutable
private data class DragTargetsFrame(val size: Size, val origin: Offset, val safeTop: Float, val safeBottom: Float)

/**
 * Le calque des disques, présent dans l'arbre seulement pendant un glisser (et le temps de sa sortie). Le nœud qui mesure
 * n'est jamais mis à l'échelle : seul son contenu l'est, à l'apparition seulement (la sortie est un fondu), pour que
 * l'apparition ne déplace pas les centres mesurés. Les disques se posent en coordonnées ABSOLUES (`place`, jamais
 * `placeRelative`) : une scène est un média, sans miroir en RTL.
 */
@Composable
private fun MeeshyDragTargetsLayer(
    state: MeeshyDragTargetsState,
    isActive: Boolean,
    hovered: MeeshyDragTarget?,
    offered: Set<MeeshyDragTarget>,
    topSlot: Rect?,
    bottomSlot: Rect?,
    labels: MeeshyDragTargetsLabels,
    tone: MeeshyGlassTone?,
    duplicateGlyph: @Composable (glyphSize: Dp) -> Unit,
    removeGlyph: @Composable (glyphSize: Dp) -> Unit,
    reduceMotion: Boolean,
    presence: Animatable<Float, *>,
    modifier: Modifier,
) {
    val view = LocalView.current
    val density = LocalDensity.current
    val insets = WindowInsets.systemBars.union(WindowInsets.displayCutout)
    var frame by remember { mutableStateOf<DragTargetsFrame?>(null) }
    val centers = remember(frame, topSlot, bottomSlot, offered, density.density) {
        frame?.let {
            MeeshyDragTargetsRule.centers(
                size = it.size, safeTop = it.safeTop, safeBottom = it.safeBottom,
                topSlot = topSlot, bottomSlot = bottomSlot, offered = offered, density = density.density,
            )
        }.orEmpty()
    }
    val windowCenters = remember(centers, frame) {
        val origin = frame?.origin ?: Offset.Zero
        centers.mapValues { (_, center) -> center + origin }
    }
    SideEffect { if (isActive) state.updateCenters(windowCenters, density.density) }

    Box(
        modifier
            .fillMaxSize()
            .onGloballyPositioned { coordinates ->
                val origin = coordinates.positionInWindow()
                val size = coordinates.size.toSize()
                val windowHeight = view.rootView.height.toFloat()
                frame = DragTargetsFrame(
                    size = size,
                    origin = origin,
                    safeTop = MeeshyDragTargetsRule.overlap(insets.getTop(density).toFloat(), origin.y),
                    safeBottom = MeeshyDragTargetsRule.overlap(insets.getBottom(density).toFloat(), windowHeight - (origin.y + size.height)),
                )
            },
    ) {
        val side = (MeeshyDragTargetsRecipe.DIAMETER_DP * density.density).roundToInt()
        Layout(
            content = {
                listOf(MeeshyDragTarget.Duplicate to duplicateGlyph, MeeshyDragTarget.Remove to removeGlyph).forEach { (target, glyph) ->
                    if (target in centers) {
                        MeeshyDragTargetDisc(
                            target = target,
                            isHot = hovered == target,
                            name = labels.name(target, isHot = hovered == target),
                            tone = tone,
                            reduceMotion = reduceMotion,
                            glyph = glyph,
                            modifier = Modifier.layoutId(target),
                        )
                    }
                }
            },
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val appearing = presence.value.coerceIn(0f, 1f)
                    val from = MeeshyDragTargetsRecipe.appearScale(reduceMotion)
                    val scale = if (isActive) from + (1f - from) * appearing else 1f
                    scaleX = scale
                    scaleY = scale
                    alpha = appearing
                },
        ) { measurables, constraints ->
            val placeables = measurables.mapNotNull { measurable ->
                (measurable.layoutId as? MeeshyDragTarget)?.let { it to measurable.measure(Constraints.fixed(side, side)) }
            }
            layout(constraints.maxWidth, constraints.maxHeight) {
                placeables.forEach { (target, placeable) ->
                    centers[target]?.let { placeable.place((it.x - side / 2f).roundToInt(), (it.y - side / 2f).roundToInt()) }
                }
            }
        }
    }
}

/**
 * Un disque : le verre de K01 au repos, le fond plein de K02 au chaud, un anneau, le glyphe. Seules l'échelle et l'opacité
 * bougent ; le disque de verre ne change pas de taille, le flou n'est jamais recalculé. Le fond plein et son ombre se
 * fondent sur UNE couche dont seule l'opacité s'anime.
 */
@Composable
private fun MeeshyDragTargetDisc(
    target: MeeshyDragTarget,
    isHot: Boolean,
    name: String,
    tone: MeeshyGlassTone?,
    reduceMotion: Boolean,
    glyph: @Composable (glyphSize: Dp) -> Unit,
    modifier: Modifier,
) {
    val effectiveTone = tone ?: LocalMeeshyGlassTone.current
    val material = rememberDragTargetsMaterial(effectiveTone)
    val rest = remember(target, effectiveTone, material) {
        MeeshyDragTargetsRecipe.disc(target, isHot = false, tone = effectiveTone, material = material)
    }
    val hot = remember(target, effectiveTone, material) {
        MeeshyDragTargetsRecipe.disc(target, isHot = true, tone = effectiveTone, material = material)
    }
    val themeInk = MeeshyTheme.tokens.textPrimary
    val themeInverse = MeeshyTheme.tokens.backgroundPrimary
    val current = if (isHot) hot else rest
    val heat = animateFloatAsState(
        targetValue = if (isHot) 1f else 0f,
        animationSpec = MeeshyDragTargetsRecipe.heatFade(reduceMotion),
        label = "meeshyDragTargetsHeat",
    )
    val scale = animateFloatAsState(
        targetValue = current.scale,
        animationSpec = MeeshyDragTargetsRecipe.heat(reduceMotion),
        label = "meeshyDragTargetsScale",
    )
    val inkSpec: AnimationSpec<Color> = if (reduceMotion) snap() else tween(durationMillis = MeeshyDragTargetsRecipe.HEAT_FADE_MILLIS)
    val ink = animateColorAsState(
        targetValue = current.inkColor(themeInk, themeInverse),
        animationSpec = inkSpec,
        label = "meeshyDragTargetsInk",
    )
    val fillColor = hot.fillColor(themeInk)
    val ringColor = hot.ringColor(themeInk)

    Box(
        modifier
            .size(rest.diameterDp.dp)
            .graphicsLayer {
                scaleX = scale.value
                scaleY = scale.value
            }
            .drawBehind {
                val alpha = hot.ringOpacity * heat.value.coerceIn(0f, 1f)
                if (alpha > 0f) drawCircle(ringColor.copy(alpha = alpha), radius = size.minDimension / 2f + hot.ringWidthDp.dp.toPx())
            }
            .clearAndSetSemantics {
                contentDescription = name
                role = Role.Image
            },
        contentAlignment = Alignment.Center,
    ) {
        MeeshyGlass(
            modifier = Modifier
                .size(rest.diameterDp.dp)
                .graphicsLayer { alpha = 1f - heat.value.coerceIn(0f, 1f) },
            shape = CircleShape,
            tone = effectiveTone,
            density = rest.density,
        ) {}
        Box(
            Modifier
                .size(hot.diameterDp.dp)
                .graphicsLayer {
                    alpha = heat.value.coerceIn(0f, 1f)
                    hot.shadow?.let {
                        val shadowColor = MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = it.opacity)
                        shadowElevation = it.radiusDp.dp.toPx()
                        shape = CircleShape
                        clip = false
                        ambientShadowColor = shadowColor
                        spotShadowColor = shadowColor
                    }
                }
                .drawBehind { drawCircle(fillColor.copy(alpha = hot.fillOpacity)) },
        )
        CompositionLocalProvider(LocalContentColor provides ink.value) {
            Box(Modifier.clearAndSetSemantics { }, contentAlignment = Alignment.Center) { glyph(rest.glyphSizeDp.dp) }
        }
    }
}

@Composable
private fun rememberDragTargetsMaterial(tone: MeeshyGlassTone): MeeshyGlassMaterial {
    val backdrop = LocalGlassBackdrop.current
    val reduceTransparency = rememberReduceTransparency()
    val rendering = resolveGlassRendering(
        sdkInt = Build.VERSION.SDK_INT,
        reduceTransparency = reduceTransparency,
        hasBackdrop = backdrop != null,
    )
    return MeeshyGlassMaterial.resolve(tone = tone, rendering = rendering, reduceTransparency = reduceTransparency)
}
