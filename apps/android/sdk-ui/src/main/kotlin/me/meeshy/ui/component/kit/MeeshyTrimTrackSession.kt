package me.meeshy.ui.component.kit

import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import me.meeshy.ui.haptics.MeeshyHaptics

/**
 * Fige une partie tenue : la tuile « pressé » du catalogue, rien d'autre. Pendant iOS : `meeshyTrimTrackForcesHeld`.
 */
public val LocalMeeshyTrimTrackForcesHeld: ProvidableCompositionLocal<MeeshyTrimTrackPart?> = compositionLocalOf { null }

/** Fige la loupe ouverte sur la partie tenue : l'état « précision » du catalogue. Pendant iOS : `meeshyTrimTrackForcesPrecise`. */
public val LocalMeeshyTrimTrackForcesPrecise: ProvidableCompositionLocal<Boolean> = compositionLocalOf { false }

/** Ce que l'hôte a passé à la composition en cours : lu par les gestes, qui ne redémarrent jamais pour un changement de plage. */
internal class MeeshyTrimTrackInputs(
    val range: ClosedFloatingPointRange<Double>,
    val onRangeChange: (ClosedFloatingPointRange<Double>) -> Unit,
    val playhead: (() -> Double)?,
    val onSeek: ((Double) -> Unit)?,
    val onEditingChanged: ((MeeshyTrimTrackPart, Boolean) -> Unit)?,
    val interaction: MeeshyTrimTrackInteraction,
    val geometry: MeeshyTrimTrackGeometry,
    val precision: MeeshyTrimTrackPrecision,
)

/** Ce que la piste tient d'un geste à l'autre : la partie tenue, la loupe, l'édition ouverte. Une seule paire vrai / faux par geste. */
@Stable
internal class MeeshyTrimTrackSession(private val haptics: MeeshyHaptics) {
    lateinit var inputs: MeeshyTrimTrackInputs

    var held: MeeshyTrimTrackPart? by mutableStateOf(null)
    var isPrecise: Boolean by mutableStateOf(false)
    var preciseAnchor: MeeshyTrimTrackPart = MeeshyTrimTrackPart.Start
    var hovered: MeeshyTrimTrackPart? by mutableStateOf(null)
    var focused: MeeshyTrimTrackPart? by mutableStateOf(null)

    private var editingPart: MeeshyTrimTrackPart? = null
    private var atStop = false

    fun time(part: MeeshyTrimTrackPart): Double =
        if (part == MeeshyTrimTrackPart.Start) inputs.range.start else inputs.range.endInclusive

    /** La poignée suit le doigt : une plage seulement si elle change, un tic à l'arrivée en butée. */
    fun follow(part: MeeshyTrimTrackPart, requested: Double) {
        val step = inputs.interaction.drag(part, requested, inputs.range, isEditing = editingPart != null, wasAtStop = atStop)
        if (step.effects.contains(MeeshyTrimTrackEffect.Editing(part, true))) editingPart = part
        atStop = step.isAtStop
        play(step.effects)
    }

    /** L'appui long : la loupe s'ouvre sur [part], un tic `Medium`. */
    fun beginPrecision(part: MeeshyTrimTrackPart) {
        held = part
        preciseAnchor = part
        isPrecise = true
        val effects = inputs.interaction.beginPrecision(part, isEditing = editingPart != null)
        if (effects.contains(MeeshyTrimTrackEffect.Editing(part, true))) editingPart = part
        play(effects)
    }

    /** La tête suit le doigt : `onSeek` à chaque image, bornée à la plage. */
    fun followPlayhead(requested: Double) {
        val current = inputs.playhead?.invoke() ?: return
        val effects = inputs.interaction.dragPlayhead(
            requested, inputs.range, current, isEditing = editingPart == MeeshyTrimTrackPart.Playhead,
        )
        if (effects.contains(MeeshyTrimTrackEffect.Editing(MeeshyTrimTrackPart.Playhead, true))) editingPart = MeeshyTrimTrackPart.Playhead
        play(effects)
    }

    /** Le doigt se lève, le geste est annulé ou la piste disparaît doigt posé : `(part, false)`, une fois. */
    fun finish() {
        held = null
        isPrecise = false
        atStop = false
        val part = editingPart ?: return
        editingPart = null
        play(inputs.interaction.release(part, isEditing = true))
    }

    fun play(effects: List<MeeshyTrimTrackEffect>) {
        effects.forEach { effect ->
            when (effect) {
                is MeeshyTrimTrackEffect.Editing -> inputs.onEditingChanged?.invoke(effect.part, effect.isEditing)
                is MeeshyTrimTrackEffect.Range -> inputs.onRangeChange(effect.range)
                is MeeshyTrimTrackEffect.Seek -> inputs.onSeek?.invoke(effect.time)
                is MeeshyTrimTrackEffect.Haptic -> when (effect.kind) {
                    MeeshyTrimTrackHapticKind.Light -> haptics.light()
                    MeeshyTrimTrackHapticKind.Medium -> haptics.medium()
                }
            }
        }
    }
}
