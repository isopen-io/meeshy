package me.meeshy.app.chat

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animate
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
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
import me.meeshy.sdk.model.composer.ComposerPanelMorph

/**
 * Ce que l'écran hôte lit du panneau d'ajout ouvert (#26142, #26155) : [cover], la part de l'en-tête qu'il a prise ; [whole],
 * il couvre la fenêtre ; [moving], sa hauteur change image par image et le fil attend qu'elle soit posée pour refaire sa place.
 */
@Stable
internal class ComposerPanelHostLink {
    var panel by mutableStateOf<ComposerPanelSizeState?>(null)

    /** Ferme le panneau ouvert ; sans panneau, rien. */
    var close: () -> Unit = {}

    val whole: Boolean by derivedStateOf { cover() >= 1f }
    val moving: Boolean by derivedStateOf { panel?.isMoving == true }

    fun cover(): Float = panel?.cover() ?: 0f
}

/** L'en-tête cède au panneau selon la hauteur, au dessin seulement ; effacé, TalkBack ne le lit plus. */
internal fun Modifier.yieldsToPanel(link: ComposerPanelHostLink): Modifier = graphicsLayer {
    val cover = link.cover()
    translationY = -size.height * cover
    alpha = 1f - cover
}

/** Confie le panneau ouvert à l'écran, et le lui reprend quand il se ferme ou quitte l'écran. */
@Composable
internal fun ComposerPanelHostLinkEffect(size: ComposerPanelSizeState, open: Boolean, link: ComposerPanelHostLink, onClose: () -> Unit) {
    val close by rememberUpdatedState(onClose)
    DisposableEffect(size, open, link) {
        link.panel = size.takeIf { open }
        link.close = { if (open) close() }
        onDispose {
            link.panel = null
            link.close = {}
        }
    }
}

/**
 * La hauteur du panneau d'ajout, en dp : celle que le doigt a choisie, ou la hauteur vive pendant le geste. Elle se lit en
 * phase de mesure : le geste ne recompose ni la barre, ni la page de l'onglet. La décision est à [ComposerPanelDetents].
 */
@Stable
internal class ComposerPanelSizeState {
    /** `null` : la hauteur du clavier, celle de l'ouverture. Gardée telle quelle, ramenée dans les bornes à la lecture. */
    private var chosen by mutableStateOf<Float?>(null)
    private var live by mutableStateOf<Float?>(null)

    /** Ouvert en grand (#26281) : la barre reste visible au-dessus. Vaut tant qu'aucune hauteur n'est choisie. */
    private var opensLarge by mutableStateOf(false)
    var detents by mutableStateOf<ComposerPanelDetents?>(null)
        private set
    private var motion: Job? = null
    private var origin: Float? = null

    /** Ce qu'ouvre l'onglet courant tout en haut, posé par la poignée ; `null`, l'onglet grandit seulement. */
    var library: (() -> Unit)? = null

    /** Le doigt porte le panneau ; un changement de forme lancé le lui retire jusqu'au prochain toucher. */
    private var held = false

    /** La hauteur où le doigt a pris le panneau, le temps du geste. */
    private var grabbedAt by mutableStateOf<Float?>(null)

    /** Une page a pris le panneau vers le haut (#26178) : ce que le doigt avait parcouru avant, en dp ; `null` par la poignée. */
    private var pageLead: Float? = null

    /** La hauteur d'où le panneau est monté tout en haut : celle que rend le retour système. */
    private var beforeTop: Float? = null

    /** La photothèque du système s'ouvre par-dessus l'onglet entier, qui attend d'être caché pour redescendre. */
    var handedOver = false
        private set

    val isMoving: Boolean by derivedStateOf { live != null }

    fun heightDp(served: ComposerPanelDetents): Float = live ?: restingDp(served)

    /** La hauteur posée : elle ne change pas pendant le geste. */
    fun restingDp(served: ComposerPanelDetents): Float = chosen?.let(served::kept) ?: if (opensLarge) served.height(ComposerPanelDetent.LARGE) else served.compact

    /** De combien le haut du panneau est descendu depuis que le doigt l'a pris, en px ; nul sans doigt. */
    fun travelPx(density: Float): Int {
        val from = grabbedAt ?: return 0
        val now = detents?.let(::heightDp) ?: return 0
        return (from * density).roundToInt() - (now * density).roundToInt()
    }

    fun cover(): Float = detents?.let { it.cover(heightDp(it)) } ?: 0f

    val isWhole: Boolean get() = cover() >= 1f

    /** Le panneau est posé en grand, ou plus haut (iOS `panelDetent >= .large`) ; une fenêtre trop courte n'a pas de grande hauteur. */
    val isLarge: Boolean by derivedStateOf { detents?.let { it.nearest(restingDp(it)) >= ComposerPanelDetent.LARGE } == true }

    fun measured(served: ComposerPanelDetents) {
        if (detents != served) detents = served
    }

    /** Une page tirée vers le haut prend le panneau au lieu de défiler. */
    val growsByPage: Boolean get() = detents?.let { it.grows(restingDp(it)) } == true

    /** Le doigt arrête le pas en cours et reprend le panneau où il est : aucun saut. */
    fun grab(lead: Float? = null) {
        val served = detents ?: return
        val from = heightDp(served)
        val rest = restingDp(served)
        halt()
        origin = rest
        grabbedAt = from
        live = from
        pageLead = lead
        held = true
    }

    /** [morph] reçoit la forme que ce pas lance (#26178). */
    fun drag(deltaDp: Float, morph: (ComposerPanelMorph) -> Unit) {
        val served = detents ?: return
        if (!held) return
        val next = served.dragged(heightDp(served), deltaDp)
        live = next
        val launched = served.carried(origin ?: next, next + (pageLead ?: 0f), up = deltaDp < 0, byPage = pageLead != null) ?: return
        held = false
        morph(launched)
    }

    /**
     * Le panneau reste où le doigt s'arrête. Rend `true` quand il se ferme, depuis cette hauteur. [openLibrary] : ce
     * qu'ouvre l'arrivée tout en haut ; `null`, l'onglet grandit seulement. [morph] : la forme à rejoindre depuis ici ; une
     * page qui n'a pas fait son dixième rend toujours la hauteur de départ.
     */
    fun release(openLibrary: (() -> Unit)?, morph: (ComposerPanelMorph) -> Unit): Boolean {
        grabbedAt = null
        val served = detents ?: return false
        if (!held) return false
        held = false
        val height = heightDp(served)
        val from = origin ?: height
        (ComposerPanelMorph.ATTACHED.takeIf { pageLead != null } ?: served.dropped(from, height))?.let {
            morph(it)
            return false
        }
        val kept = served.released(height) ?: return true
        chosen = kept
        live = null
        if (served.reachesTop(from, kept)) arriveOnTop(from, openLibrary)
        return false
    }

    /** Le changement de forme, d'ici jusqu'au bout. [openLibrary] part dès le début de la montée, qui finit sous la photothèque :
     * attendre la fin du ressort ferait attendre l'utilisateur. */
    suspend fun play(morph: ComposerPanelMorph, spec: AnimationSpec<Float>?, openLibrary: (() -> Unit)?) {
        val served = detents ?: return
        when (morph) {
            ComposerPanelMorph.WHOLE -> moveTo(served.top, spec, openLibrary)
            ComposerPanelMorph.ATTACHED -> {
                val rest = origin?.takeUnless(served::isTop)
                if (rest == null) leaveTop(spec) else moveTo(rest, spec, openLibrary = null)
            }
        }
    }

    /** Agrandir ou réduire sans le doigt : jusqu'à la hauteur nommée suivante. */
    suspend fun step(up: Boolean, spec: AnimationSpec<Float>?, openLibrary: (() -> Unit)? = null) {
        val served = detents ?: return
        moveTo(served.step(heightDp(served), up)?.let(served::height) ?: return, spec, openLibrary)
    }

    /** L'onglet entier rend la fenêtre et revient à la hauteur d'où il était monté. */
    suspend fun leaveTop(spec: AnimationSpec<Float>?) {
        val served = detents ?: return
        moveTo(beforeTop?.let(served::kept)?.takeUnless(served::isTop) ?: served.compact, spec, openLibrary = null)
    }

    private suspend fun moveTo(next: Float, spec: AnimationSpec<Float>?, openLibrary: (() -> Unit)?) {
        val served = detents ?: return
        val from = heightDp(served)
        val before = origin ?: from
        halt()
        motion = currentCoroutineContext()[Job]
        chosen = next
        live = from
        if (served.reachesTop(before, next)) arriveOnTop(before, openLibrary)
        if (spec != null) animate(from, next, 0f, spec) { value, _ -> live = value.coerceIn(served.floor, served.top) }
        live = null
    }

    /** La prochaine ouverture se fait en grand ; la hauteur se lit à la première mesure. */
    fun openLarge() {
        reset()
        opensLarge = true
    }

    /** Le panneau déjà ouvert monte jusqu'à la grande hauteur ; plus haut, il ne bouge pas. */
    suspend fun growToLarge(spec: AnimationSpec<Float>?) {
        val large = detents?.height(ComposerPanelDetent.LARGE) ?: return
        if (heightDp(detents ?: return) < large) moveTo(large, spec, openLibrary = null)
    }

    /** Caché sous la photothèque, le panneau reprend la hauteur d'où il était parti : il ne redescend jamais sous les yeux. */
    fun foldUnderLibrary() {
        if (!handedOver) return
        val back = origin
        halt()
        live = null
        chosen = back
    }

    /** Le panneau fermé se rouvre à la hauteur du clavier. */
    fun reset() {
        halt()
        live = null
        chosen = null
        opensLarge = false
        beforeTop = null
    }

    private fun arriveOnTop(from: Float, openLibrary: (() -> Unit)?) {
        beforeTop = from
        if (openLibrary == null) return
        origin = from
        handedOver = true
        openLibrary()
    }

    private fun halt() {
        motion?.cancel()
        motion = null
        origin = null
        grabbedAt = null
        pageLead = null
        held = false
        handedOver = false
    }

    companion object {
        val Saver: Saver<ComposerPanelSizeState, Float> = Saver(
            save = { it.chosen ?: Float.NaN },
            restore = { saved -> ComposerPanelSizeState().apply { chosen = saved.takeUnless(Float::isNaN) } },
        )
    }
}

@Composable
internal fun rememberComposerPanelSize(): ComposerPanelSizeState =
    rememberSaveable(saver = ComposerPanelSizeState.Saver) { ComposerPanelSizeState() }

/**
 * La barre de saisie, puis le panneau d'ajout sous elle (#26142, #26155). Le panneau a la hauteur de [size] ; quand le haut
 * de l'écran n'a plus la place pour la barre, il la pousse dehors point pour point, jusqu'à ce qu'elle ne soit plus posée :
 * ni dessinée, ni touchable, ni lue par TalkBack, mais toujours composée. [offersWhole] faux : l'hôte garde sa barre à toute
 * hauteur.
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
                    else -> barPlaceable.placeWithLayer(0, barPx - barPlaceable.height) {
                        clip = true
                        shape = BottomBand(barPx.toFloat())
                    }
                }
                panelPlaceable.place(0, barPx)
            }
        }
    }
}

/** Les [heightPx] derniers pixels : ce que le haut de l'écran laisse encore voir de la barre poussée. */
private class BottomBand(private val heightPx: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        Outline.Rectangle(Rect(0f, size.height - heightPx, size.width, size.height))
}
