package me.meeshy.ui.component.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import me.meeshy.ui.haptics.rememberMeeshyHaptics

/**
 * L'état des cibles d'un glisser, tenu par l'hôte pendant la vie de son écran. [isActive] et [hovered] ne servent qu'à
 * poser un état FIGÉ (le catalogue, un témoin) : un hôte ne les passe pas, son geste appelle `begin()`.
 */
@Composable
public fun rememberMeeshyDragTargetsState(
    isActive: Boolean = false,
    hovered: MeeshyDragTarget? = null,
): MeeshyDragTargetsState {
    val haptics = rememberMeeshyHaptics()
    return remember(haptics) { MeeshyDragTargetsState(isActive = isActive, hovered = hovered, playHaptic = { haptics.medium() }) }
}

/**
 * L'état des cibles, tenu par l'HÔTE : son geste de glisser à un doigt appelle [begin] quand il est reconnu, [move] à
 * chaque événement, [end] au lâcher et [cancel] à l'annulation ou à l'arrivée d'un second doigt.
 *
 * Le point du doigt ne traverse aucun état observable : [move] fait deux distances et ne publie [hovered] qu'à ses
 * transitions. Cent mouvements sans changement de cible ne recomposent ni les cibles ni l'hôte.
 *
 * Les centres des disques et les rappels sont posés par la vue `MeeshyDragTargets` à chaque ouverture, et rendus à la
 * fermeture ; sans elle, rien n'est survolé et [end] rend `null`. Miroir de `MeeshyDragTargetsState` (iOS).
 */
@Stable
public class MeeshyDragTargetsState internal constructor(
    isActive: Boolean = false,
    hovered: MeeshyDragTarget? = null,
    private val playHaptic: () -> Unit,
) {
    public var isActive: Boolean by mutableStateOf(isActive)
        private set

    public var hovered: MeeshyDragTarget? by mutableStateOf(hovered)
        private set

    private var centers: Map<MeeshyDragTarget, Offset> = emptyMap()
    private var density: Float = 1f
    private var onDuplicate: (() -> Unit)? = null
    private var onRemove: (() -> Unit)? = null
    private var haptic: MeeshyDragTargetsHaptic = MeeshyDragTargetsHaptic.Medium

    /** Le glisser est reconnu : les cibles apparaissent, aucune n'est survolée. */
    public fun begin() {
        if (isActive) return
        isActive = true
        hovered = null
    }

    /**
     * Le doigt, en coordonnées de FENÊTRE (pixels). Un `medium` à chaque entrée dans une cible, rien à la sortie ni en
     * continu.
     */
    public fun move(to: Offset) {
        if (!isActive) return
        val next = MeeshyDragTargetsRule.hovered(finger = to, centers = centers, previous = hovered, density = density)
        if (next == hovered) return
        hovered = next
        if (next != null && haptic == MeeshyDragTargetsHaptic.Medium) playHaptic.invoke()
    }

    /**
     * Le doigt se lève : les cibles sortent, le rappel de la cible survolée part, de façon synchrone, et la cible est
     * rendue : `null` si le doigt n'était sur aucune. L'hôte lit ce retour pour ne pas valider le déplacement.
     */
    public fun end(): MeeshyDragTarget? {
        if (!isActive) return null
        val target = hovered
        val callback = target?.let(::handler)
        reset()
        callback?.invoke()
        return target
    }

    /** Le glisser est annulé : les cibles sortent, aucun rappel, aucun haptique. */
    public fun cancel() {
        if (!isActive) return
        reset()
    }

    internal fun bind(haptic: MeeshyDragTargetsHaptic, onDuplicate: (() -> Unit)?, onRemove: (() -> Unit)?) {
        if (!isActive) return
        this.haptic = haptic
        this.onDuplicate = onDuplicate
        this.onRemove = onRemove
    }

    internal fun updateCenters(centers: Map<MeeshyDragTarget, Offset>, density: Float) {
        this.centers = centers
        this.density = density
    }

    /** La vue est démontée : rien de l'hôte n'est retenu, aucun centre ne survit à sa mise en page. */
    internal fun release() {
        centers = emptyMap()
        onDuplicate = null
        onRemove = null
    }

    private fun handler(target: MeeshyDragTarget): (() -> Unit)? = when (target) {
        MeeshyDragTarget.Duplicate -> onDuplicate
        MeeshyDragTarget.Remove -> onRemove
    }

    /**
     * Les cibles sortent : les centres de cette mise en page et les rappels de cette ouverture partent avec elles. La
     * prochaine ouverture les remesure et les relit ; aucun cycle hôte → état → rappel → hôte ne survit à un glisser.
     */
    private fun reset() {
        isActive = false
        hovered = null
        release()
    }
}
