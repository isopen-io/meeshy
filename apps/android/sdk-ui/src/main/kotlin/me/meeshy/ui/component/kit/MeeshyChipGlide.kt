package me.meeshy.ui.component.kit

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import kotlinx.coroutines.flow.filterNotNull
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **La pastille qui glisse** (#23090, `glidingSelection()` d'iOS) : la rangée peint UN fond sélectionné, derrière ses
 * puces, et il voyage de l'ancienne courante à la nouvelle. Les mesures s'écrivent au placement et ne se lisent qu'au
 * dessin : rien ne se recompose pendant le trajet.
 */
internal class ChipGlide<T> {
    private val capsules = mutableStateMapOf<T, Rect>()
    private val travel = Animatable(Rect.Zero, Rect.VectorConverter)
    private var row: LayoutCoordinates? = null
    private var resting: T? = null

    /** Où la pastille se dessine à cet instant ; vide tant qu'aucune courante n'est mesurée. */
    val pill: Rect get() = travel.value

    fun retain(ids: Collection<T>) {
        capsules.keys.retainAll(ids.toHashSet())
    }

    fun measured(id: T): Modifier = Modifier.onPlaced { capsule ->
        val host = row?.takeIf { it.isAttached } ?: return@onPlaced
        capsules[id] = host.localBoundingBoxOf(capsule, clipBounds = false)
    }

    /** Suit [current] ; la première mesure et « réduire les animations » posent la pastille sans traverser la rangée. */
    suspend fun follow(current: T?, reduceMotion: Boolean) {
        if (current == null) {
            resting = null
            travel.snapTo(Rect.Zero)
            return
        }
        var travels = resting != null && resting != current && !reduceMotion
        resting = current
        snapshotFlow { capsules[current] }.filterNotNull().collect { target ->
            if (travels) travel.animateTo(target, MeeshyMotion.spec(MeeshyMotionToken.Rise)) else travel.snapTo(target)
            travels = false
        }
    }

    fun rowModifier(color: State<Color>): Modifier = Modifier
        .onPlaced { row = it }
        .drawBehind {
            val pill = travel.value
            if (!pill.isEmpty) drawRoundRect(color.value, pill.topLeft, pill.size, CornerRadius(pill.height / 2f))
        }
}

/** La pastille d'une rangée dont le choix est simple ; `null` quand la rangée bascule sur place. */
@Composable
internal fun <T> rememberChipGlide(glides: Boolean, chips: List<MeeshyChip<T>>, selection: Set<T>): ChipGlide<T>? {
    if (!glides) return null
    val glide = remember { ChipGlide<T>() }
    val reduceMotion = LocalReduceMotion.current
    val current = chips.firstOrNull { it.id in selection && it.kind == MeeshyChipKind.Choice }?.id
    LaunchedEffect(chips) { glide.retain(chips.map { it.id }) }
    LaunchedEffect(current, reduceMotion) { glide.follow(current, reduceMotion) }
    return glide
}

/** Le fond sélectionné que la recette donne à la courante, peint par la rangée ; sa teinte suit celle de l'onglet visé. */
@Composable
internal fun <T> pillModifier(
    glide: ChipGlide<T>?,
    chips: List<MeeshyChip<T>>,
    selection: Set<T>,
    surface: MeeshyChipRowSurface,
    enabled: Boolean,
): Modifier {
    if (glide == null) return Modifier
    val chip = chips.firstOrNull { it.id in selection && it.kind == MeeshyChipKind.Choice }
    val recipe = MeeshyChipRecipe.resolve(surface, isSelected = true, isTinted = chip?.tint != null)
    val isEnabled = enabled && chip?.isEnabled != false
    val color = animateColorAsState(
        targetValue = recipe.fillColor(MeeshyTheme.tokens.textPrimary, chip?.tint)
            .copy(alpha = recipe.fillOpacity * if (isEnabled) 1f else MeeshyChipRecipe.DISABLED_OPACITY),
        animationSpec = if (LocalReduceMotion.current) snap() else tween(durationMillis = MeeshyChipRecipe.TONE_FADE_MILLIS),
        label = "meeshyChipPill",
    )
    return remember(glide, color) { glide.rowModifier(color) }
}
