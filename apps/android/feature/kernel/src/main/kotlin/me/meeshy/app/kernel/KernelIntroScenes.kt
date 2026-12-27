package me.meeshy.app.kernel

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.delay
import me.meeshy.core.kernel.KernelAttemptPolicy
import me.meeshy.core.kernel.screen.KernelAttemptLadder
import me.meeshy.core.kernel.screen.KernelIntroPage
import me.meeshy.core.kernel.screen.KernelSceneClock
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kernel.kernelServesKept
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val CANVAS_WIDTH = 320.dp
private val CANVAS_HEIGHT = 250.dp
private val PITCH = 29.dp
private const val ADDING_BEATS = 5
private const val PRIVACY_BEATS = 4

/** Une scène ne joue que regardée : la page courante, l'application devant, les animations permises. */
@Composable
internal fun kernelScenePlays(isCurrent: Boolean): Boolean {
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    return KernelSceneClock.plays(isCurrent, lifecycle.isAtLeast(Lifecycle.State.RESUMED), LocalReduceMotion.current)
}

/**
 * La scène d'une page, dessinée en 320 × 250 puis mise à l'échelle, miroir de `KernelIntroScenes` d'iOS. Animations
 * réduites, elle se tient sur son dernier battement, celui qui raconte tout. Un lecteur d'écran a le titre et la phrase.
 */
@Composable
internal fun KernelIntroScene(page: KernelIntroPage, isCurrent: Boolean, alertsByMail: Boolean, modifier: Modifier) {
    val beat = sceneBeat(beatsOf(page), isCurrent)
    val density = LocalDensity.current
    BoxWithConstraints(contentAlignment = Alignment.Center, modifier = modifier.clearAndSetSemantics {}) {
        val scale = minOf(maxWidth / CANVAS_WIDTH, maxHeight / CANVAS_HEIGHT)
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr, LocalDensity provides Density(density.density, 1f)) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.requiredSize(CANVAS_WIDTH, CANVAS_HEIGHT).graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                },
            ) {
                when (page) {
                    KernelIntroPage.PURPOSE -> KernelPurposeScene(beat)
                    KernelIntroPage.ADDING -> AddingScene(beat)
                    KernelIntroPage.PRIVACY -> PrivacyScene(beat)
                    KernelIntroPage.DEFENSE -> DefenseScene(beat, alertsByMail)
                }
            }
        }
    }
}

private fun beatsOf(page: KernelIntroPage): Int = when (page) {
    KernelIntroPage.PURPOSE -> KernelCategory.entries.size + 2
    KernelIntroPage.ADDING -> ADDING_BEATS
    KernelIntroPage.PRIVACY -> PRIVACY_BEATS
    KernelIntroPage.DEFENSE -> KernelAttemptLadder.shownFailures.size
}

@Composable
private fun sceneBeat(count: Int, isCurrent: Boolean): Int {
    val isPlaying = kernelScenePlays(isCurrent)
    var beat by remember { mutableIntStateOf(0) }
    LaunchedEffect(isPlaying) {
        if (!isPlaying) return@LaunchedEffect
        beat = KernelSceneClock.firstBeat(count, reduceMotion = false)
        while (true) {
            delay(KernelSceneClock.holdMs(beat, count))
            beat = KernelSceneClock.next(beat, count)
        }
    }
    return if (LocalReduceMotion.current) KernelSceneClock.firstBeat(count, reduceMotion = true) else beat
}

/** Une valeur du dessin qui glisse d'un battement à l'autre. */
@Composable
private fun moved(target: Float): Float =
    animateFloatAsState(target, meeshySpec(LocalReduceMotion.current, MeeshyMotion.springDefault()), label = "kernel-scene").value

@Composable
private fun moved(target: Dp): Dp =
    animateDpAsState(target, meeshySpec(LocalReduceMotion.current, MeeshyMotion.springDefault()), label = "kernel-scene").value

/**
 * Ce qui se garde vient se ranger dans le coffre, puis sa porte se ferme (#26060). Un message, une publication ou une
 * communauté n'y paraît que si ce serveur les garde.
 */
@Composable
internal fun BoxScope.KernelPurposeScene(beat: Int) {
    val side = 164.dp
    val isClosed = beat >= beatsOf(KernelIntroPage.PURPOSE) - 1
    val openness = moved(if (isClosed) 0f else 1f)
    Box(Modifier.size(236.dp).background(MeeshyPalette.Indigo500.copy(alpha = if (isClosed) 0.22f else 0.1f), CircleShape))
    KernelVaultArt(side, filled = if (isClosed) KernelCategory.entries.size else 0) { openness }
    if (isClosed) return
    KernelCategory.entries.forEachIndexed { index, category ->
        val isStored = beat > index
        val origin = ORIGINS[index]
        val x = moved(if (isStored) side * kernelSlotX(index) else origin.first)
        val y = moved(if (isStored) side * kernelSlotY(index) else origin.second)
        val tilt = moved(if (isStored) 0f else if (index % 2 == 0) -9f else 8f)
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .offset(x, y)
                .size(side * 0.32f)
                .graphicsLayer { rotationZ = tilt }
                .background(categoryTint(category), RoundedCornerShape(side * 0.09f)),
        ) { SceneIcon(categoryIcon(category), side * 0.16f, Color.White) }
    }
    if (!kernelServesKept()) return
    // Ces pastilles se rangent avec les trois derniers dossiers : la scène ne dure pas plus longtemps.
    KernelKeptFolder.entries.forEachIndexed { index, folder ->
        val isStored = beat > index + 1
        val origin = KEPT_ORIGINS[index]
        val x = moved(if (isStored) side * folder.x else origin.first)
        KernelKeptDisc(folder, side, Modifier.offset(x, moved(if (isStored) 0.dp else origin.second)))
    }
}

private val ORIGINS = listOf((-126).dp to (-78).dp, 122.dp to (-88).dp, (-120).dp to 82.dp, 128.dp to 74.dp)
private val KEPT_ORIGINS = listOf(0.dp to (-98).dp, (-138).dp to 2.dp, 138.dp to (-6).dp)

/** L'appui long, le menu, « Ajouter au Kernel », rangé. */
@Composable
private fun BoxScope.AddingScene(beat: Int) {
    val isMenuOpen = beat >= 2
    val isChosen = beat >= 3
    val menuShown = moved(if (isMenuOpen) 1f else 0f)
    val keptShown = moved(if (beat >= 4) 1f else 0f)
    val shape = RoundedCornerShape(MeeshyRadius.xl)
    ScenePhoto(
        cell = 34.dp,
        isScrambled = false,
        modifier = Modifier
            .offset(moved(if (isMenuOpen) (-82).dp else 0.dp), (-26).dp)
            .clip(shape)
            .border(3.dp, if (beat >= 1) MeeshyPalette.Indigo500 else Color.Transparent, shape),
    )
    Box(Modifier.offset(72.dp, (-26).dp).graphicsLayer { alpha = menuShown; scaleX = 0.6f + 0.4f * menuShown; scaleY = 0.6f + 0.4f * menuShown }) {
        AddingMenu(isChosen)
    }
    if (beat in 1..3) {
        Box(
            Modifier
                .offset(moved(if (isChosen) 122.dp else if (isMenuOpen) (-82).dp else 0.dp), if (isChosen) (-23).dp else (-14).dp)
                .size(44.dp)
                .background(MeeshyPalette.Indigo500.copy(alpha = 0.28f), CircleShape)
                .border(2.dp, Color.White.copy(alpha = 0.9f), CircleShape),
        )
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = Modifier
            .offset(y = 98.dp)
            .graphicsLayer { alpha = keptShown }
            .height(42.dp)
            .background(MeeshyTheme.tokens.backgroundSecondary, CircleShape)
            .border(1.dp, MeeshyTheme.tokens.hairline, CircleShape)
            .padding(horizontal = MeeshySpacing.lg),
    ) {
        SceneIcon(MeeshyIcons.CheckCircleFilled, 18.dp, MeeshyTheme.tokens.success)
        SceneText(stringResource(R.string.kernel_keep_filedIn, categoryTitle(KernelCategory.IMAGE)), MeeshyTheme.tokens.textPrimary)
    }
}

@Composable
private fun AddingMenu(isChosen: Boolean) {
    val ink = if (isChosen) Color.White else MeeshyTheme.tokens.textPrimary
    Column(
        Modifier
            .width(170.dp)
            .clip(RoundedCornerShape(MeeshyRadius.lg))
            .background(MeeshyTheme.tokens.backgroundSecondary)
            .border(1.dp, MeeshyTheme.tokens.hairline, RoundedCornerShape(MeeshyRadius.lg)),
    ) {
        MenuPlaceholder(92.dp)
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            modifier = Modifier
                .fillMaxWidth()
                .height(44.dp)
                .background(if (isChosen) MeeshyPalette.Indigo500 else Color.Transparent)
                .padding(horizontal = MeeshySpacing.md),
        ) {
            SceneIcon(MeeshyIcons.Lock, 18.dp, ink)
            SceneText(stringResource(R.string.kernel_keep_action), ink)
        }
        MenuPlaceholder(70.dp)
    }
}

@Composable
private fun MenuPlaceholder(width: Dp) {
    val color = MeeshyTheme.tokens.textMuted.copy(alpha = 0.35f)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = Modifier.height(38.dp).padding(horizontal = MeeshySpacing.md),
    ) {
        Box(Modifier.size(15.dp).background(color, CircleShape))
        Box(Modifier.size(width, 8.dp).background(color, CircleShape))
    }
}

/** La photo se brouille en quittant le téléphone : le serveur reçoit un cadenas, le code reste sur l'appareil. */
@Composable
private fun BoxScope.PrivacyScene(beat: Int) {
    val x = moved(if (beat == 0) (-90).dp else if (beat == 1) 2.dp else 94.dp)
    val lockShown = moved(if (beat >= 1) 1f else 0f)
    Row(horizontalArrangement = Arrangement.spacedBy(7.dp), modifier = Modifier.offset(y = (-24).dp)) {
        repeat(4) { Box(Modifier.size(6.dp).background(MeeshyPalette.Indigo500.copy(alpha = if (beat >= 1) 0.9f else 0.25f), CircleShape)) }
    }
    DeviceFrame(204.dp, Modifier.offset(x = (-90).dp)) {
        ScenePhoto(20.dp, isScrambled = false, modifier = Modifier.clip(RoundedCornerShape(MeeshyRadius.sm)))
        SceneCode(isLit = beat >= 3)
    }
    DeviceFrame(164.dp, Modifier.offset(x = 94.dp)) {
        Box(Modifier.size(80.dp, 100.dp).background(MeeshyPalette.Indigo500.copy(alpha = 0.14f), RoundedCornerShape(MeeshyRadius.sm)))
        SceneText("Meeshy", MeeshyTheme.tokens.textSecondary)
    }
    Box(contentAlignment = Alignment.Center, modifier = Modifier.offset(x, (-24).dp)) {
        ScenePhoto(20.dp, isScrambled = beat >= 1, modifier = Modifier.clip(RoundedCornerShape(MeeshyRadius.sm)))
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.graphicsLayer { alpha = lockShown }.size(38.dp).background(Color.White, CircleShape),
        ) { SceneIcon(if (beat >= 3) MeeshyIcons.EyeOffFilled else MeeshyIcons.LockFilled, 20.dp, MeeshyPalette.Indigo600) }
    }
}

@Composable
private fun DeviceFrame(height: Dp, modifier: Modifier, content: @Composable () -> Unit) {
    val shape = RoundedCornerShape(MeeshyRadius.xxl)
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md, Alignment.CenterVertically),
        modifier = modifier
            .size(108.dp, height)
            .background(MeeshyTheme.tokens.backgroundSecondary, shape)
            .border(2.dp, MeeshyPalette.Indigo500.copy(alpha = 0.45f), shape),
    ) { content() }
}

@Composable
private fun SceneCode(isLit: Boolean) {
    val scale = moved(if (isLit) 1.14f else 1f)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        modifier = Modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .height(30.dp)
            .background(MeeshyPalette.Indigo600, CircleShape)
            .padding(horizontal = MeeshySpacing.smPlus),
    ) {
        SceneIcon(MeeshyIcons.Key, 15.dp, MeeshyPalette.Warning)
        repeat(4) { Box(Modifier.size(7.dp).background(Color.White, CircleShape)) }
    }
}

/** Dix essais : à chaque palier le coffre se met en pause et prévient, au dernier il se vide. */
@Composable
private fun BoxScope.DefenseScene(beat: Int, alertsByMail: Boolean) {
    val failures = KernelAttemptLadder.shownFailures
    val count = failures[beat.coerceAtMost(failures.lastIndex)]
    val rung = KernelAttemptLadder.reached(count)
    val isDestroyed = rung?.destroys == true
    val shown = moved(if (rung == null) 0f else 1f)
    val fade = moved(if (isDestroyed) 0.45f else 1f)
    val tilt = moved(if (isDestroyed) -14f else 0f)
    Box(Modifier.offset(y = (-54).dp).graphicsLayer { alpha = fade; rotationZ = tilt }) {
        KernelVaultArt(122.dp, filled = if (isDestroyed) 0 else KernelCategory.entries.size) { if (isDestroyed) 1f else 0f }
    }
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
        modifier = Modifier
            .offset(104.dp, (-92).dp)
            .graphicsLayer { alpha = shown }
            .size(74.dp, 58.dp)
            .background(if (isDestroyed) MeeshyPalette.ErrorStrong else MeeshyPalette.Indigo600, RoundedCornerShape(MeeshyRadius.lg)),
    ) {
        SceneIcon(if (isDestroyed) MeeshyIcons.DeleteFilled else MeeshyIcons.Hourglass, 20.dp, Color.White)
        SceneText(rung?.let { kernelPause(it) }.orEmpty(), Color.White)
    }
    if (alertsByMail) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .offset((-108).dp, (-92).dp)
                .graphicsLayer { alpha = shown; rotationZ = -8f }
                .size(58.dp, 44.dp)
                .background(MeeshyPalette.Indigo500, RoundedCornerShape(MeeshyRadius.md)),
        ) { SceneIcon(MeeshyIcons.MailFilled, 24.dp, Color.White) }
    }
    Row(modifier = Modifier.offset(y = 44.dp)) { (1..KernelAttemptPolicy.DESTROY_AT).forEach { AttemptDot(it, count) } }
    KernelAttemptLadder.rungs.forEach { RungMark(it, isReached = count >= it.first) }
}

@Composable
private fun AttemptDot(attempt: Int, count: Int) {
    val isLast = attempt == KernelAttemptPolicy.DESTROY_AT
    val spent = if (isLast) MeeshyPalette.ErrorStrong else MeeshyPalette.Warning
    Box(contentAlignment = Alignment.Center, modifier = Modifier.width(PITCH)) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(20.dp)
                .background(if (attempt <= count) spent else MeeshyTheme.tokens.backgroundSecondary, CircleShape)
                .border(1.dp, MeeshyTheme.tokens.textMuted.copy(alpha = 0.4f), CircleShape),
        ) { if (attempt <= count) SceneIcon(MeeshyIcons.Close, 12.dp, if (isLast) Color.White else MeeshyPalette.Indigo950) }
    }
}

@Composable
private fun BoxScope.RungMark(rung: KernelAttemptLadder.Rung, isReached: Boolean) {
    val ink = if (!isReached) MeeshyTheme.tokens.textMuted else if (rung.destroys) MeeshyTheme.tokens.errorInk else MeeshyTheme.tokens.textPrimary
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
        modifier = Modifier.offset(PITCH * ((rung.first + rung.last - KernelAttemptPolicy.DESTROY_AT - 1) / 2f), 86.dp),
    ) {
        Box(Modifier.size(PITCH * (rung.last - rung.first) + 20.dp, 3.dp).background(ink, CircleShape))
        SceneText(kernelPause(rung), ink)
    }
}

@Composable
private fun SceneIcon(icon: ImageVector, size: Dp, tint: Color) {
    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(size))
}

@Composable
private fun SceneText(text: String, color: Color) {
    Text(text = text, fontSize = 13.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

/** Une photo dessinée, ou la même brouillée en carreaux. */
@Composable
private fun ScenePhoto(cell: Dp, isScrambled: Boolean, modifier: Modifier) {
    val scrambled = moved(if (isScrambled) 1f else 0f)
    Canvas(modifier.size(cell * PHOTO_COLUMNS, cell * PHOTO_ROWS)) {
        val unit = cell.toPx()
        drawRect(Brush.verticalGradient(listOf(MeeshyPalette.TileSky, MeeshyPalette.Indigo200, MeeshyPalette.TileSaffron)))
        drawCircle(MeeshyPalette.TileCoral, unit * 0.55f, Offset(unit * 2.7f, unit * 1.9f))
        drawOval(MeeshyPalette.TileEmerald, Offset(-unit * 1.7f, unit * 3.3f), Size(unit * 5f, unit * 2.6f))
        drawOval(MeeshyPalette.TileTeal, Offset(unit * 0.9f, unit * 3.9f), Size(unit * 5f, unit * 2.2f))
        if (scrambled == 0f) return@Canvas
        for (row in 0 until PHOTO_ROWS) for (column in 0 until PHOTO_COLUMNS) {
            val noise = NOISE[(row * 7 + column * 3 + row * column) % NOISE.size]
            drawRect(noise, Offset(column * unit, row * unit), Size(unit, unit), alpha = scrambled)
        }
    }
}

private const val PHOTO_COLUMNS = 4
private const val PHOTO_ROWS = 5
private val NOISE = listOf(MeeshyPalette.Indigo300, MeeshyPalette.Indigo600, MeeshyPalette.Indigo900, MeeshyPalette.Indigo500, MeeshyPalette.Indigo200)
