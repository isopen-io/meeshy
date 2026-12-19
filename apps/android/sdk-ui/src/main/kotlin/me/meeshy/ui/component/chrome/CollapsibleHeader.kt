package me.meeshy.ui.component.chrome

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.chrome.CollapsibleHeaderMetrics
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyGradients
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.NunitoFontFamily

/** Layout constants for [CollapsibleHeader] — parity with iOS `CollapsibleHeader`. */
object CollapsibleHeaderDefaults {
    val ExpandedHeight = CollapsibleHeaderMetrics.EXPANDED_HEIGHT.dp
    val CollapsedHeight = CollapsibleHeaderMetrics.COLLAPSED_HEIGHT.dp
    val CollapseThreshold = CollapsibleHeaderMetrics.COLLAPSE_THRESHOLD.dp
}

/**
 * Entree historique des hotes a progression deja calculee (Feed, Chats) : delegue a la forme complete.
 * [scrollProgress] 0..1 equivaut a un decalage de `-progress * 60` dp. Un hote qui monte la bande epinglee
 * donne le decalage reel [scrollOffsetDp] (la bande se revele de 78 a 148 dp) et son [pinnedBand]. Le titre et les
 * actions de ces ecrans restent visibles et touchables a tout instant du defilement (#24573) : cette entree n'a
 * aucun moyen de les masquer.
 */
@Composable
fun CollapsibleHeader(
    title: String,
    scrollProgress: Float,
    modifier: Modifier = Modifier,
    windowInsets: WindowInsets = WindowInsets.statusBars,
    scrollOffsetDp: Float? = null,
    pinnedBand: (@Composable (reveal: Float) -> Unit)? = null,
    titleView: (@Composable () -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    CollapsibleHeader(
        title = title,
        titleView = titleView,
        scrollOffsetDp = scrollOffsetDp ?: (-scrollProgress.coerceIn(0f, 1f) * CollapsibleHeaderMetrics.COLLAPSE_THRESHOLD),
        modifier = modifier,
        windowInsets = windowInsets,
        pinnedBand = pinnedBand,
        actions = actions,
    )
}

/**
 * En-tete repliable, pendant de l'iOS `CollapsibleHeader` : 64 -> 44 dp, titre 24 -> 17, retour en
 * disque de verre, sous-titre, slots `leading` / `titleView` / `centerReveal` / `accessory`.
 *
 * [pinnedBand] est le rail de stories reduit : il se revele entre 78 et 148 dp dans SA rangee, sous la barre et sur
 * toute la largeur. La barre ne lui cede rien : le titre garde son opacite et sa place dans l'arbre d'accessibilite,
 * les actions restent a l'ecran, et la barre repliee fait 44 dp, bande ou non (#24573).
 *
 * [scrollOffsetDp] suit la convention iOS : 0 au repos, NEGATIF quand le contenu a defile. Les couleurs
 * viennent de l'appelant ; sans [titleColor] le titre prend le degrade de marque.
 */
@Composable
fun CollapsibleHeader(
    title: String,
    scrollOffsetDp: Float,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    onBack: (() -> Unit)? = null,
    titleColor: Color = Color.Unspecified,
    backArrowColor: Color = MeeshyPalette.Indigo500,
    backgroundColor: Color = MeeshyTheme.tokens.backgroundSecondary,
    windowInsets: WindowInsets = WindowInsets.statusBars,
    leading: (@Composable () -> Unit)? = null,
    titleView: (@Composable () -> Unit)? = null,
    centerReveal: (@Composable () -> Unit)? = null,
    accessory: (@Composable () -> Unit)? = null,
    pinnedBand: (@Composable (reveal: Float) -> Unit)? = null,
    actionsVisible: Boolean = true,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val m = CollapsibleHeaderMetrics
    val progress = m.progress(scrollOffsetDp)
    val hasReveal = centerReveal != null
    val height = m.headerHeight(progress, m.effectiveCollapsedHeight(hasReveal)).dp
    val revealOpacity = m.revealOpacity(progress)
    val reduceMotion = LocalReduceMotion.current
    val textColor = if (titleColor == Color.Unspecified) MeeshyTheme.tokens.textSecondary else titleColor
    val actionsAlpha by animateFloatAsState(
        targetValue = if (actionsVisible) 1f else 0f,
        animationSpec = tween(ScrollMotionVisibility.FADE_DURATION_MS),
        label = "collapsibleHeaderActionsAlpha",
    )

    Column(
        modifier
            .fillMaxWidth()
            .background(headerBrush(backgroundColor))
            .windowInsetsPadding(windowInsets),
    ) {
        Box(Modifier.fillMaxWidth().height(height)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .align(if (hasReveal) Alignment.Center else Alignment.BottomStart)
                    .padding(horizontal = m.BAR_HORIZONTAL_PADDING.dp)
                    .padding(bottom = m.titleBottomPaddingDp(progress).dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (onBack != null) {
                    HeaderBackButton(
                        onClick = onBack,
                        arrowSizeDp = m.backArrowSizeDp(progress),
                        tint = backArrowColor,
                        modifier = Modifier.padding(start = m.LEADING_BACK_INSET.dp, end = m.TITLE_ACTIONS_GAP.dp),
                    )
                }
                if (leading != null) {
                    Box(
                        Modifier
                            .padding(start = if (onBack != null) 0.dp else 8.dp)
                            .graphicsLayer {
                                val scale = m.leadingScale(progress)
                                scaleX = scale
                                scaleY = scale
                                transformOrigin = TransformOrigin(0f, 0.5f)
                            },
                    ) { leading() }
                }
                Column(
                    Modifier
                        .weight(1f)
                        .padding(start = if (onBack != null) 0.dp else 16.dp),
                ) {
                    if (titleView != null) {
                        Box(
                            Modifier.graphicsLayer {
                                val scale = m.titleViewScale(progress)
                                scaleX = scale
                                scaleY = scale
                                transformOrigin = TransformOrigin(0f, 0.5f)
                            },
                        ) { titleView() }
                    } else {
                        HeaderTitleText(title, titleColor, m.titleSizeSp(progress), m.isTitleBold(progress))
                    }
                    if (subtitle != null && m.showExpandedSubtitle(progress)) {
                        Text(
                            text = subtitle,
                            color = textColor.copy(alpha = 0.6f),
                            fontSize = m.expandedSubtitleSizeSp(progress).sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.graphicsLayer { alpha = m.expandedSubtitleAlpha(progress) },
                        )
                    }
                }
                if (subtitle != null && m.showCollapsedSubtitle(progress)) {
                    Text(
                        text = subtitle,
                        color = textColor.copy(alpha = 0.5f),
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .padding(start = MeeshySpacing.sm)
                            .graphicsLayer { alpha = m.collapsedSubtitleAlpha(progress) },
                    )
                }
                Row(
                    modifier = Modifier
                        .padding(start = m.TITLE_ACTIONS_GAP.dp, end = m.TRAILING_ACTIONS_INSET.dp)
                        .graphicsLayer { alpha = actionsAlpha },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
                    content = actions,
                )
            }
            if (centerReveal != null) {
                val slide = CollapsibleHeaderMotion.revealSlideDp(m.revealOffsetDp(progress), reduceMotion)
                Box(
                    Modifier
                        .align(Alignment.Center)
                        .padding(horizontal = 48.dp)
                        .graphicsLayer {
                            alpha = revealOpacity
                            translationY = slide.dp.toPx()
                        }
                        .then(if (revealOpacity < 0.5f) Modifier.clearAndSetSemantics { } else Modifier),
                ) { centerReveal() }
            }
        }
        if (pinnedBand != null) PinnedBandRow(m.pinnedBandReveal(scrollOffsetDp), pinnedBand)
        accessory?.invoke()
        Box(
            Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(MeeshyTheme.tokens.inputBorder.copy(alpha = CollapsibleHeaderMotion.dividerAlpha(progress))),
        )
    }
}

/**
 * La rangee de la bande epinglee, SOUS la barre et d'un bord a l'autre (#24573). Sa hauteur est celle que son contenu
 * prend a ce [reveal] ; ici, seul le fondu, sur la meme courbe. Rien n'est compose tant que [reveal] est nul.
 */
@Composable
private fun PinnedBandRow(reveal: Float, band: @Composable (reveal: Float) -> Unit) {
    Box(Modifier.fillMaxWidth().graphicsLayer { alpha = reveal }) {
        if (reveal > 0f) band(reveal)
    }
}

/**
 * Le titre se lit ENTIER : iOS le rétrécit jusqu'à 80 % (`minimumScaleFactor(0.8)`) avant de couper ; ici le même
 * rétrécissement, puis — si le mot est encore trop long pour la largeur (S8, 360 dp) — une seconde ligne tant que
 * l'en-tête est déployé. Replié, il reste sur une ligne et ne coupe qu'en dernier recours.
 */
@Composable
private fun HeaderTitleText(title: String, titleColor: Color, sizeSp: Float, bold: Boolean) {
    var fit by remember(title) { mutableFloatStateOf(1f) }
    var wraps by remember(title) { mutableStateOf(false) }
    val expanded = sizeSp >= CollapsibleHeaderTitleFit.WRAP_FROM_SP
    val style = TextStyle(
        fontFamily = NunitoFontFamily,
        fontSize = (sizeSp * fit).sp,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.SemiBold,
        color = titleColor,
    )
    Text(
        text = title,
        style = if (titleColor == Color.Unspecified) style.copy(brush = MeeshyGradients.brand) else style,
        maxLines = if (wraps && expanded) CollapsibleHeaderTitleFit.WRAPPED_LINES else 1,
        overflow = TextOverflow.Ellipsis,
        onTextLayout = { layout ->
            if (!layout.hasVisualOverflow) return@Text
            when {
                fit > CollapsibleHeaderTitleFit.MIN_SCALE -> fit = CollapsibleHeaderTitleFit.shrunk(fit)
                expanded -> wraps = true
            }
        },
        modifier = Modifier.semantics { heading() },
    )
}

/** Les règles du rétrécissement du titre, hors composition pour être testées. */
internal object CollapsibleHeaderTitleFit {
    const val MIN_SCALE = 0.8f
    const val STEP = 0.05f
    const val WRAPPED_LINES = 2
    const val WRAP_FROM_SP = 20f

    fun shrunk(scale: Float): Float = (scale - STEP).coerceAtLeast(MIN_SCALE)
}

/** Surface de l'en-tete : quasi opaque sous le titre et la barre d'etat, fondue au seul bord bas (#13386). */
private fun headerBrush(base: Color): Brush = Brush.verticalGradient(
    0f to base.copy(alpha = CollapsibleHeaderMetrics.SURFACE_TOP_ALPHA),
    CollapsibleHeaderMetrics.SURFACE_OPAQUE_UNTIL to base.copy(alpha = CollapsibleHeaderMetrics.SURFACE_BODY_ALPHA),
    1f to base.copy(alpha = 0f),
)

/**
 * Trailing action button for [CollapsibleHeader] — a 40dp glass circle, parity with
 * iOS `feedHeaderActions`. Shared so no host reinvents its own button chrome.
 *
 * [onLongClick] gives the disc a secondary gesture (iOS `.contextMenu`, #21857): the whole circle then takes both the
 * tap and the long press, and [onLongClickLabel] names the long press to TalkBack.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CollapsibleHeaderActionButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    diameter: Dp = 40.dp,
    iconSize: Dp = 18.dp,
    hapticOnClick: Boolean = false,
    onLongClick: (() -> Unit)? = null,
    onLongClickLabel: String? = null,
) {
    val dark = MeeshyTheme.isDark
    val haptics = rememberMeeshyHaptics()
    val tap = { if (hapticOnClick) haptics.light(); onClick() }
    val glyph = @Composable {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = MeeshyPalette.Indigo500,
            modifier = Modifier.size(iconSize),
        )
    }
    val disc = modifier
        .minimumInteractiveComponentSize()
        .size(diameter)
        .clip(CircleShape)
        .background(MeeshyTheme.tokens.backgroundSecondary.copy(alpha = 0.60f))
        .border(1.dp, MeeshyGradients.glassBorder(dark), CircleShape)
    if (onLongClick == null) {
        Box(disc, contentAlignment = Alignment.Center) {
            IconButton(onClick = tap, enabled = enabled) { glyph() }
        }
        return
    }
    Box(
        disc.combinedClickable(
            enabled = enabled,
            role = Role.Button,
            onLongClickLabel = onLongClickLabel,
            onLongClick = { haptics.medium(); onLongClick() },
            onClick = tap,
        ),
        contentAlignment = Alignment.Center,
    ) { glyph() }
}
