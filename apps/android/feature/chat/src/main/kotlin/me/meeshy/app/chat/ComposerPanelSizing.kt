package me.meeshy.app.chat

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animate
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.roundToInt
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import me.meeshy.sdk.model.composer.ComposerPanelDetent
import me.meeshy.sdk.model.composer.ComposerPanelDetents
import me.meeshy.sdk.model.composer.ComposerPanelSettle

/**
 * Ce que l'écran hôte lit du panneau d'ajout (#26142) : [whole], l'onglet ouvert couvre la fenêtre et l'en-tête s'efface ;
 * [moving], sa hauteur change image par image et le fil attend qu'elle soit posée pour refaire sa place.
 */
@Stable
internal class ComposerPanelHostLink {
    var whole by mutableStateOf(false)
    var moving by mutableStateOf(false)
}

/** Dit à l'écran ce que fait le panneau, et le lui rend quand il se ferme ou quitte l'écran. */
@Composable
internal fun ComposerPanelHostLinkEffect(size: ComposerPanelSizeState, open: Boolean, link: ComposerPanelHostLink) {
    LaunchedEffect(size, open, link) {
        snapshotFlow { (open && size.isMoving) to (open && size.detent == ComposerPanelDetent.WHOLE) }.collect { (moving, whole) ->
            link.moving = moving
            link.whole = whole
        }
    }
    DisposableEffect(link) {
        onDispose {
            link.moving = false
            link.whole = false
        }
    }
}

/**
 * La hauteur du panneau d'ajout : le cran posé, ou la hauteur vive sous le doigt puis dans le ressort. Elle se lit en phase
 * de mesure : le geste ne recompose ni la barre, ni la page de l'onglet. La décision est à [ComposerPanelDetents].
 */
@Stable
internal class ComposerPanelSizeState(initial: ComposerPanelDetent = ComposerPanelDetent.COMPACT) {
    var detent by mutableStateOf(initial)
        private set
    var detents by mutableStateOf<ComposerPanelDetents?>(null)
        private set
    private var live by mutableStateOf<Float?>(null)
    private var motion: Job? = null

    /** La photothèque du système s'ouvre par-dessus l'onglet entier, qui attend d'être caché pour redescendre. */
    var handedOver = false
        private set

    val isMoving: Boolean get() = live != null

    fun heightDp(served: ComposerPanelDetents): Float = live ?: served.height(detent)

    fun measured(served: ComposerPanelDetents) {
        if (detents != served) detents = served
    }

    /** Le doigt arrête le ressort en cours et reprend le panneau où il est : aucun saut. */
    fun grab() {
        motion?.cancel()
        motion = null
        handedOver = false
    }

    fun drag(deltaDp: Float) {
        val served = detents ?: return
        live = served.dragged(heightDp(served), deltaDp)
    }

    /**
     * Rend `true` quand le geste referme le panneau, qui part alors de la hauteur où le doigt l'a laissé. [openLibrary] :
     * ce qu'ouvre la montée vers le cran le plus haut ; `null`, l'onglet grandit seulement.
     */
    suspend fun release(
        velocityDpPerSecond: Float,
        spec: AnimationSpec<Float>?,
        openLibrary: (() -> Unit)? = null,
        onDetentChange: () -> Unit,
    ): Boolean {
        val served = detents ?: return false
        val translation = served.height(detent) - heightDp(served)
        val predicted = translation + velocityDpPerSecond * PROJECTION_SECONDS
        return when (val settled = served.settle(detent, translation, predicted)) {
            ComposerPanelSettle.Close -> true
            is ComposerPanelSettle.Detent -> {
                if (settled.detent != detent) onDetentChange()
                rest(settled.detent, -velocityDpPerSecond, spec, openLibrary)
                false
            }
        }
    }

    suspend fun step(up: Boolean, spec: AnimationSpec<Float>?, openLibrary: (() -> Unit)? = null) {
        val served = detents ?: return
        rest(served.step(detent, up), 0f, spec, openLibrary)
    }

    /** Caché sous la photothèque, l'onglet entier reprend la grande hauteur : il ne redescend jamais sous les yeux. */
    fun foldUnderLibrary() {
        if (!handedOver) return
        grab()
        live = null
        if (detent == ComposerPanelDetent.WHOLE) detent = ComposerPanelDetent.LARGE
    }

    /** Le panneau fermé se rouvre à la hauteur du clavier. */
    fun reset() {
        handedOver = false
        live = null
        detent = ComposerPanelDetent.COMPACT
    }

    private suspend fun rest(
        next: ComposerPanelDetent,
        velocity: Float,
        spec: AnimationSpec<Float>?,
        openLibrary: (() -> Unit)?,
    ) {
        val served = detents ?: return
        grab()
        motion = currentCoroutineContext()[Job]
        val from = heightDp(served)
        val opensLibrary = openLibrary != null && served.reachesTop(detent, next)
        live = from
        detent = next
        if (opensLibrary) {
            handedOver = true
            openLibrary?.invoke()
        }
        if (spec != null) {
            animate(from, served.height(next), velocity, spec) { value, _ -> live = value.coerceIn(served.floor, served.reach) }
        }
        live = null
    }

    companion object {
        /** La course qu'un lancé prolonge, proche de `predictedEndTranslation` d'iOS. */
        private const val PROJECTION_SECONDS = 0.2f

        val Saver: Saver<ComposerPanelSizeState, String> = Saver(
            save = { it.detent.name },
            restore = { ComposerPanelSizeState(ComposerPanelDetent.valueOf(it)) },
        )
    }
}

@Composable
internal fun rememberComposerPanelSize(): ComposerPanelSizeState =
    rememberSaveable(saver = ComposerPanelSizeState.Saver) { ComposerPanelSizeState() }

/**
 * La barre de saisie, puis le panneau d'ajout sous elle (#26142). Le panneau a la hauteur de [size] ; passé la grande, la
 * barre se retire sous son bord, 1 pour 1, jusqu'à ne plus être posée : ni dessinée, ni touchable, ni lue par TalkBack,
 * mais toujours composée. [offersWhole] faux : l'hôte garde sa barre à toute hauteur.
 */
@Composable
internal fun ComposerPanelStack(
    size: ComposerPanelSizeState,
    resting: Dp,
    offersWhole: Boolean,
    panel: (@Composable () -> Unit)?,
    bar: @Composable () -> Unit,
) {
    val density = LocalDensity.current
    val safeTop = WindowInsets.statusBars.getTop(density) / density.density
    val window = LocalConfiguration.current.screenHeightDp
    Layout(
        contents = listOf({ Column(Modifier.fillMaxWidth()) { bar() } }, { panel?.invoke() }),
        modifier = Modifier.fillMaxWidth(),
    ) { (bars, panels), constraints ->
        val loose = constraints.copy(minHeight = 0)
        val barPlaceable = bars.first().measure(loose)
        val body = panels.firstOrNull()
        if (body == null) {
            layout(barPlaceable.width, barPlaceable.height) { barPlaceable.place(0, 0) }
        } else {
            val hostPx = if (constraints.hasBoundedHeight) constraints.maxHeight else (window * density.density).roundToInt()
            val served = ComposerPanelDetents.forComposer(
                restingDp = resting.value,
                hostDp = hostPx / density.density,
                chromeDp = barPlaceable.height / density.density,
                safeTopDp = safeTop,
                offersWhole = offersWhole,
            )
            size.measured(served)
            val panelPx = (size.heightDp(served) * density.density).roundToInt()
            val barPx = if (!offersWhole) {
                barPlaceable.height
            } else {
                (hostPx - (safeTop * density.density).roundToInt() - panelPx).coerceIn(0, barPlaceable.height)
            }
            val panelPlaceable = body.measure(loose.copy(minHeight = panelPx, maxHeight = panelPx))
            layout(maxOf(barPlaceable.width, panelPlaceable.width), barPx + panelPx) {
                when (barPx) {
                    barPlaceable.height -> barPlaceable.place(0, 0)
                    0 -> Unit
                    else -> barPlaceable.placeWithLayer(0, 0) {
                        clip = true
                        shape = TopBand(barPx.toFloat())
                        alpha = barPx.toFloat() / barPlaceable.height
                    }
                }
                panelPlaceable.place(0, barPx)
            }
        }
    }
}

/** Les [heightPx] premiers pixels : ce que le panneau laisse encore voir de la barre. */
private class TopBand(private val heightPx: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        Outline.Rectangle(Rect(0f, 0f, size.width, heightPx))
}
