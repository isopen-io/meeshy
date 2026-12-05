package me.meeshy.app.chat

import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.zIndex
import me.meeshy.ui.component.chrome.rememberReduceTransparency
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.util.lerp
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.EmojiQuickStrip
import me.meeshy.ui.component.ReactionStripChrome
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/** Les étiquettes de test des quatre étages de la surcouche. */
internal object MessageOverlayTags {
    const val VEIL = "message-overlay-veil"
    const val EMOJI_BAR = "message-overlay-emoji-bar"
    const val HERO = "message-overlay-hero"
    const val MENU = "message-overlay-menu"
}

/** Seconds of release velocity projected past the translation (UIKit `predictedEndTranslation`). */
private const val DRAG_VELOCITY_PROJECTION_SECONDS = 0.1f

/** iOS `MessageActionsMenu.rowHeight` / `menuWidth` companions : rangée de 44, rayon `xlPlus`, séparateur décalé de 52. */
private val ROW_HEIGHT = 44.dp
private val MENU_RADIUS = 22.dp
private val DIVIDER_INSET = 52.dp
private const val EMOJI_SCALE = 1.5f

/** Au-dessus du fil, de l'en-tête et de la barre de saisie, comme la surcouche iOS. */
private const val OVERLAY_Z = 100f

/**
 * La surcouche d'appui long sur un message, miroir de iOS `MessageOverlayMenu` (#21925) : un voile sur tout l'écran,
 * la barre de réactions, la bulle mise en avant à la place de sa cellule et le menu d'actions compact collé dessous.
 * La géométrie vient de la loi pure [MessageOverlayLayout] ; le glissement vertical, de [MessageOverlayDragLaw]
 * (vers le haut : « Plus… », vers le bas : fermer). Le retour système ferme ; TalkBack parcourt la surcouche en
 * premier. Colle Compose, couverte par `MessageOverlayMenuTest`.
 */
@Composable
internal fun MessageOverlaySurface(
    sourceFrame: Rect?,
    isOutgoing: Boolean,
    accentColor: Color,
    onDismiss: () -> Unit,
    onDragOutcome: (MessageOverlayDragOutcome) -> Unit,
    emojiBar: (@Composable () -> Unit)?,
    hero: @Composable () -> Unit,
    menu: @Composable () -> Unit,
) {
    val density = LocalDensity.current
    val window = LocalView.current.rootView
    val composeInsets = WindowInsets.systemBars
    val bars = ViewCompat.getRootWindowInsets(window)?.getInsets(WindowInsetsCompat.Type.systemBars())
    val barTopPx = maxOf(bars?.top ?: 0, composeInsets.getTop(density))
    val barBottomPx = maxOf(bars?.bottom ?: 0, composeInsets.getBottom(density))
    // La surcouche se pose dans la fenêtre de l'écran (bord à bord) : une fenêtre à part (Popup, Dialog) est bornée à
    // la zone visible sous Android 9 et ne couvre pas les barres système. Le cadre source est en coordonnées de
    // fenêtre ; on le ramène à l'origine de la surcouche.
    var origin by remember { mutableStateOf(Offset.Zero) }
    BackHandler(onBack = onDismiss)
    val reduceMotion = LocalReduceMotion.current
    val progress = remember { Animatable(if (reduceMotion) 1f else 0f) }
    val drag = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { progress.animateTo(1f, spring(dampingRatio = 0.82f, stiffness = 520f)) }
    val dark = isSystemInDarkTheme()
    val matter = MessageOverlayMaterial.matter(Build.VERSION.SDK_INT, rememberReduceTransparency())

    Box(
        Modifier
            .fillMaxSize()
            .zIndex(OVERLAY_Z)
            .onGloballyPositioned { origin = it.positionInWindow() }
            .semantics { isTraversalGroup = true; traversalIndex = -1f },
    ) {
        SubcomposeLayout(
            Modifier
                .fillMaxSize()
                .clusterDrag(
                    onDrag = { scope.launch { drag.snapTo(MessageOverlayDragLaw.displayOffset(it)) } },
                    onRelease = { outcome ->
                        scope.launch { drag.animateTo(0f) }
                        when (outcome) {
                            MessageOverlayDragOutcome.Dismiss -> onDismiss()
                            else -> onDragOutcome(outcome)
                        }
                    },
                ),
        ) { constraints ->
            val px = density.density
            val safeTop = maxOf(0f, barTopPx - origin.y) / px
            val safeBottom = maxOf(0f, barBottomPx - (window.height - origin.y - constraints.maxHeight)) / px
            val widthDp = constraints.maxWidth / px
            val heightDp = constraints.maxHeight / px
            val showsBar = emojiBar != null
            val menuMax = MessageOverlayLayout.menuMaxHeight(heightDp, safeTop, safeBottom, showsBar)
            val menuWidthPx = (MessageOverlayLayout.menuWidth(widthDp) * px).roundToInt()
            val menuPlaceable = subcompose("menu") {
                Box(Modifier.testTag(MessageOverlayTags.MENU)) { MenuCard(maxHeightDp = menuMax, matter = matter, content = menu) }
            }.single().measure(Constraints.fixedWidth(menuWidthPx))
            val barWidthPx = (MessageOverlayLayout.emojiBarWidth(widthDp) * px).roundToInt()
            val barPlaceable = emojiBar?.let { bar ->
                subcompose("bar") { Box(Modifier.testTag(MessageOverlayTags.EMOJI_BAR)) { bar() } }
                    .single().measure(Constraints(maxWidth = barWidthPx))
            }
            val frame = sourceFrame?.let {
                OverlayRect((it.left - origin.x) / px, (it.top - origin.y) / px, it.width / px, it.height / px)
            }
                ?: centeredSource(widthDp, heightDp)
            val heroWidthPx = (frame.width * px).roundToInt()
            // La bulle est MESURÉE (iOS `measuredPreviewHeight`) : la cellule du fil peut avoir une autre forme
            // (rangée plate du Script, carte) que la bulle mise en avant.
            val probe = subcompose("hero") { Box(Modifier.testTag(MessageOverlayTags.HERO)) { hero() } }
                .single().measure(Constraints.fixedWidth(heroWidthPx))
            val source = frame.copy(height = probe.height / px)
            val cluster = MessageOverlayLayout.compute(
                bubble = source,
                screenWidth = widthDp,
                screenHeight = heightDp,
                safeTop = safeTop,
                safeBottom = safeBottom,
                menuHeight = menuPlaceable.height / px,
                isOutgoing = isOutgoing,
                showsEmojiBar = showsBar,
            )
            val viewport = if (cluster.scrollsInternally) {
                subcompose("viewport") { HeroViewport(cluster = cluster, sourceWidthPx = heroWidthPx, content = hero) }
                    .single().measure(Constraints())
            } else {
                null
            }
            val veilPlaceable = subcompose("veil") { Veil(accentColor = accentColor, dark = dark, matter = matter, onDismiss = onDismiss) }
                .single().measure(Constraints.fixed(constraints.maxWidth, constraints.maxHeight))

            layout(constraints.maxWidth, constraints.maxHeight) {
                veilPlaceable.placeWithLayer(0, 0) { alpha = progress.value }
                val heroTop = cluster.preview.top * px
                val heroLeft = (cluster.preview.left * px).roundToInt()
                if (viewport != null) {
                    viewport.placeWithLayer(heroLeft, 0) {
                        translationY = lerp(source.top * px, heroTop, progress.value) + drag.value
                    }
                } else {
                    probe.placeWithLayer(heroLeft, 0) {
                        translationY = lerp(source.top * px, heroTop, progress.value) + drag.value
                        scaleX = cluster.scale
                        scaleY = cluster.scale
                        transformOrigin = TransformOrigin(0f, 0f)
                    }
                }
                val menuTop = (cluster.actionMenu.y * px) - menuPlaceable.height / 2f
                menuPlaceable.placeWithLayer(((cluster.actionMenu.x * px) - menuPlaceable.width / 2f).roundToInt(), 0) {
                    val p = progress.value
                    translationY = lerp(source.bottom * px + 8 * px, menuTop, p) + drag.value
                    alpha = p.coerceIn(0f, 1f)
                    val s = lerp(0.85f, 1f, p)
                    scaleX = s
                    scaleY = s
                    transformOrigin = TransformOrigin(0.5f, 0f)
                }
                val bar = cluster.emojiBar
                if (barPlaceable != null && bar != null) {
                    val barTop = bar.y * px - barPlaceable.height / 2f
                    barPlaceable.placeWithLayer(((bar.x * px) - barPlaceable.width / 2f).roundToInt(), 0) {
                        val p = progress.value
                        translationY = lerp(source.top * px - barPlaceable.height / 2f, barTop, p) + drag.value
                        alpha = p.coerceIn(0f, 1f)
                        val s = lerp(0.7f, 1f, p)
                        scaleX = s
                        scaleY = s
                    }
                }
            }
        }
    }
}

/** Sans cadre source (cellule hors écran), la bulle se pose au centre, comme iOS. */
private fun centeredSource(widthDp: Float, heightDp: Float): OverlayRect {
    val w = widthDp * 0.8f
    val h = 80f
    return OverlayRect(left = (widthDp - w) / 2f, top = (heightDp - h) / 2f, width = w, height = h)
}

/**
 * Le cadre de la bulle mise en avant (iOS `MessageOverlayPreviewViewport`) : la bulle rendue à la largeur de sa
 * cellule, réduite d'une échelle uniforme ancrée à son bord, et qui défile dans son cadre quand elle dépasse encore.
 */
@Composable
private fun HeroViewport(cluster: MessageOverlayCluster, sourceWidthPx: Int, content: @Composable () -> Unit) {
    val scale = cluster.scale
    Box(
        Modifier
            .size(cluster.preview.width.dp, cluster.preview.height.dp)
            .clipToBounds()
            .verticalScroll(rememberScrollState(), enabled = cluster.scrollsInternally),
    ) {
        Box(
            Modifier.layout { measurable, _ ->
                val placeable = measurable.measure(Constraints.fixedWidth(sourceWidthPx))
                layout((placeable.width * scale).roundToInt(), (placeable.height * scale).roundToInt()) {
                    placeable.placeWithLayer(0, 0) {
                        scaleX = scale
                        scaleY = scale
                        transformOrigin = TransformOrigin(0f, 0f)
                    }
                }
            },
        ) { content() }
    }
}

/**
 * Le voile commun de l'appui long (iOS `LongPressVeil` + lueur de l'accent) : la matière de [MessageOverlayMaterial]
 * sous un assombrissement de 30 %, qui couvre l'en-tête, le fil et la barre de saisie. Le toucher ferme ; TalkBack
 * ferme par retour.
 */
@Composable
private fun Veil(accentColor: Color, dark: Boolean, matter: OverlayMatter, onDismiss: () -> Unit) {
    val white = MessageOverlayMaterial.matterWhite(dark)
    Box(
        Modifier
            .fillMaxSize()
            .testTag(MessageOverlayTags.VEIL)
            .background(Color(white, white, white, MessageOverlayMaterial.matterAlpha(matter)))
            .background(Color.Black.copy(alpha = MessageOverlayMaterial.DIM))
            .drawWithContent {
                drawContent()
                drawRect(
                    Brush.radialGradient(
                        colors = listOf(accentColor.copy(alpha = if (dark) 0.30f else 0.20f), Color.Transparent),
                        center = Offset(size.width / 2f, size.height),
                        radius = 520.dp.toPx(),
                    ),
                )
            }
            .pointerInput(onDismiss) { detectTapGestures { onDismiss() } },
    )
}

@Composable
private fun MenuCard(maxHeightDp: Float, matter: OverlayMatter, content: @Composable () -> Unit) {
    val scroll = rememberScrollState()
    Column(
        Modifier
            .fillMaxWidth()
            .shadow(16.dp, RoundedCornerShape(MENU_RADIUS), clip = false)
            .clip(RoundedCornerShape(MENU_RADIUS))
            .background(MeeshyTheme.tokens.backgroundPrimary.copy(alpha = MessageOverlayMaterial.menuAlpha(matter)))
            .heightIn(max = maxHeightDp.dp)
            .verticalScroll(scroll)
            .padding(vertical = 6.dp),
    ) { content() }
}

/**
 * Une rangée du menu compact (iOS `MessageActionsMenu.row`) : 44 dp, icône et libellé à l'accent de la conversation,
 * le destructif en rouge, « Plus… » suivi d'un chevron.
 */
@Composable
internal fun OverlayActionRow(
    icon: ImageVector,
    label: String,
    accentColor: Color,
    onClick: () -> Unit,
    destructive: Boolean = false,
    isMore: Boolean = false,
    showsDivider: Boolean = true,
) {
    val haptics = rememberMeeshyHaptics()
    val tint = if (destructive) MeeshyPalette.Error else accentColor
    Column {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = ROW_HEIGHT)
                .clickable { haptics.light(); onClick() }
                .semantics { role = Role.Button }
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Box(Modifier.width(24.dp), contentAlignment = Alignment.Center) {
                Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
            }
            Text(text = label, color = tint, fontSize = 16.sp, modifier = Modifier.weight(1f))
            if (isMore) {
                Icon(
                    imageVector = MeeshyIcons.ChevronForward,
                    contentDescription = null,
                    tint = tint.copy(alpha = 0.4f),
                    modifier = Modifier.size(16.dp),
                )
            }
        }
        if (showsDivider) {
            HorizontalDivider(modifier = Modifier.padding(start = DIVIDER_INSET), color = accentColor.copy(alpha = 0.12f))
        }
    }
}

/**
 * La bande de réactions sans capsule (iOS `EmojiReactionPicker`, `scrollable`, `chrome: .none`) : les emojis défilent
 * sous un fondu à droite, et le « + » reste figé hors du défilement, toujours à un toucher.
 */
@Composable
internal fun OverlayEmojiBand(
    emojis: List<String>,
    ownReactions: Set<String>,
    accentColor: Color,
    onReact: (String) -> Unit,
    onExpand: () -> Unit,
) {
    val haptics = rememberMeeshyHaptics()
    val expandLabel = stringResource(me.meeshy.ui.R.string.emoji_picker_expand)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy((6 * EMOJI_SCALE).dp)) {
        Box(
            Modifier
                .weight(1f)
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithContent {
                    drawContent()
                    drawRect(
                        brush = Brush.horizontalGradient(0f to Color.Black, 0.92f to Color.Black, 1f to Color.Transparent),
                        blendMode = BlendMode.DstIn,
                    )
                },
        ) {
            EmojiQuickStrip(
                emojis = emojis,
                ownReactions = ownReactions,
                accentColor = accentColor,
                onReact = onReact,
                chrome = ReactionStripChrome.None,
            )
        }
        Box(
            modifier = Modifier
                .padding(end = (10 * EMOJI_SCALE).dp)
                .size((32 * EMOJI_SCALE).dp)
                .clip(CircleShape)
                .background(Color.White.copy(alpha = 0.18f))
                .clickable { haptics.light(); onExpand() }
                .semantics { contentDescription = expandLabel; role = Role.Button },
            contentAlignment = Alignment.Center,
        ) {
            Icon(imageVector = MeeshyIcons.Add, contentDescription = null, tint = Color.White, modifier = Modifier.size((14 * EMOJI_SCALE).dp))
        }
    }
}

private fun Modifier.clusterDrag(onDrag: (Float) -> Unit, onRelease: (MessageOverlayDragOutcome) -> Unit): Modifier =
    pointerInput(Unit) {
        val tracker = VelocityTracker()
        var accumulated = 0f
        detectVerticalDragGestures(
            onDragStart = {
                accumulated = 0f
                tracker.resetTracking()
            },
            onDragEnd = {
                val predicted = accumulated + tracker.calculateVelocity().y * DRAG_VELOCITY_PROJECTION_SECONDS
                onRelease(MessageOverlayDragLaw.outcome(accumulated, predicted))
            },
            onDragCancel = { onRelease(MessageOverlayDragOutcome.SnapBack) },
            onVerticalDrag = { change, amount ->
                accumulated += amount
                tracker.addPosition(change.uptimeMillis, change.position)
                onDrag(accumulated)
            },
        )
    }
