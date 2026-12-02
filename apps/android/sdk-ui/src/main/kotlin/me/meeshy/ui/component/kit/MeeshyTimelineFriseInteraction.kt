package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import me.meeshy.sdk.model.composer.timeline.SnapCandidate

/** Ce qu'un pas de glissé de barre ou de poignée rend : l'aperçu LOCAL de la fenêtre (jamais écrit chez l'hôte avant le lâcher) et les effets à jouer. */
@Immutable
public data class MeeshyTimelineFriseStep(val preview: MeeshyTimelineFriseDrag, val effects: List<MeeshyTimelineFriseEffect>)

/**
 * **L'interaction de la frise en VALEURS** : chaque geste, pas du lecteur d'écran et commande rend ses effets, la vue les joue.
 * Désactivée, rien ne part — ni sélection, ni tête, ni fenêtre, ni haptique. Sans `onWindowCommit` ([canEdit] faux), aucune
 * fenêtre ne bouge ; sans `onSeek` ([canSeek] faux), la règle est inerte. Miroir de `MeeshyTimelineFriseInteraction` (iOS).
 */
@Immutable
public data class MeeshyTimelineFriseInteraction(
    val rule: MeeshyTimelineFriseRule,
    val selectedId: String? = null,
    val snapping: MeeshyTimelineFriseSnapping = MeeshyTimelineFriseSnapping.Standard,
    val haptic: MeeshyTimelineFriseHaptic = MeeshyTimelineFriseHaptic.Standard,
    val step: Double = DEFAULT_STEP,
    val isEnabled: Boolean = true,
    val canEdit: Boolean = true,
    val canSeek: Boolean = true,
    val canTouchKeyframes: Boolean = false,
) {
    private val stepSize: Double get() = if (step > 0 && step.isFinite()) step else DEFAULT_STEP

    /** Une piste qui se règle : frise active, éditable, piste non verrouillée. */
    public fun isAdjustable(track: MeeshyTimelineFriseTrack): Boolean = isEnabled && canEdit && !track.isLocked

    // region Choisir

    /** Toucher une piste, sur la barre ou à côté : un losange de la piste choisie s'il est sous le doigt et que l'hôte les écoute, sinon le choix et la tête. */
    public fun tap(track: MeeshyTimelineFriseTrack, time: Double, pointsPerSecond: Float): List<MeeshyTimelineFriseEffect> {
        if (!isEnabled) return emptyList()
        if (canTouchKeyframes && track.id == selectedId) {
            MeeshyTimelineFriseRule.keyframe(time, track.keyframes, pointsPerSecond)?.let {
                return listOf(MeeshyTimelineFriseEffect.Keyframe(track.id, it.id))
            }
        }
        return listOf<MeeshyTimelineFriseEffect>(MeeshyTimelineFriseEffect.Select(track.id, time)) + playable()
    }

    /** Activer la piste au lecteur d'écran ou au clavier : le choix, sans temps. */
    public fun activate(track: MeeshyTimelineFriseTrack): List<MeeshyTimelineFriseEffect> {
        if (!isEnabled) return emptyList()
        return listOf<MeeshyTimelineFriseEffect>(MeeshyTimelineFriseEffect.Select(track.id, null)) + playable()
    }

    // endregion

    // region Glisser une barre, tirer une poignée

    /** Le doigt part : `Editing(true)`, et la piste se choisit si elle ne l'était pas. */
    public fun beginDrag(track: MeeshyTimelineFriseTrack, part: MeeshyTimelineFrisePart): List<MeeshyTimelineFriseEffect> {
        if (!isAdjustable(track) || part == MeeshyTimelineFrisePart.Playhead) return emptyList()
        val choice: List<MeeshyTimelineFriseEffect> =
            if (track.id == selectedId) emptyList() else listOf<MeeshyTimelineFriseEffect>(MeeshyTimelineFriseEffect.Select(track.id, null)) + playable()
        return listOf<MeeshyTimelineFriseEffect>(MeeshyTimelineFriseEffect.Editing(part, true)) + choice
    }

    /** Le doigt glisse de [delta] secondes depuis la fenêtre d'origine : l'aperçu aimanté, et un tic au seul passage « libre → accroché ». */
    public fun drag(
        track: MeeshyTimelineFriseTrack,
        part: MeeshyTimelineFrisePart,
        delta: Double,
        candidates: List<SnapCandidate>,
        tolerance: Double,
        wasSnapped: Boolean,
    ): MeeshyTimelineFriseStep {
        if (!isAdjustable(track) || part == MeeshyTimelineFrisePart.Playhead) {
            return MeeshyTimelineFriseStep(MeeshyTimelineFriseDrag(track.range, null), emptyList())
        }
        val preview = if (snapping == MeeshyTimelineFriseSnapping.None) {
            MeeshyTimelineFriseDrag(rule.dragged(track.range, part, delta), null)
        } else {
            rule.snapped(track.range, part, delta, candidates, tolerance)
        }
        return MeeshyTimelineFriseStep(preview, if (preview.isSnapped && !wasSnapped) playable() else emptyList())
    }

    /** Le doigt se lève : la fenêtre part UNE fois, si elle a changé, puis `Editing(false)`. */
    public fun release(
        track: MeeshyTimelineFriseTrack,
        part: MeeshyTimelineFrisePart,
        preview: ClosedRange<Double>?,
    ): List<MeeshyTimelineFriseEffect> {
        if (!isAdjustable(track) || part == MeeshyTimelineFrisePart.Playhead) return emptyList()
        if (preview == null || preview == track.range) return listOf(MeeshyTimelineFriseEffect.Editing(part, false))
        return listOf(MeeshyTimelineFriseEffect.Commit(track.id, preview, part), MeeshyTimelineFriseEffect.Editing(part, false))
    }

    /** Le système annule le geste, ou la frise disparaît doigt posé : rien n'est écrit. */
    public fun cancel(part: MeeshyTimelineFrisePart): List<MeeshyTimelineFriseEffect> =
        listOf(MeeshyTimelineFriseEffect.Editing(part, false))

    // endregion

    // region La règle

    /** Toucher ou glisser la règle : la tête s'y pose, au plus une fois par instant, et un tic quand elle franchit une graduation majeure sous le doigt. */
    public fun scrub(time: Double, previous: Double?, majorStep: Double): List<MeeshyTimelineFriseEffect> {
        if (!isEnabled || !canSeek) return emptyList()
        val target = clampedTime(time)
        if (previous == null) {
            return listOf(
                MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, true),
                MeeshyTimelineFriseEffect.Seek(target),
            )
        }
        if (target == previous) return emptyList()
        val tick = if (MeeshyTimelineFriseRuler.crossesMajor(previous, target, majorStep)) playable() else emptyList()
        return listOf<MeeshyTimelineFriseEffect>(MeeshyTimelineFriseEffect.Seek(target)) + tick
    }

    public fun endScrub(wasScrubbing: Boolean): List<MeeshyTimelineFriseEffect> =
        if (wasScrubbing) listOf(MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, false)) else emptyList()

    /** Un cran de la règle au lecteur d'écran ou au clavier. */
    public fun adjustPlayhead(current: Double, requested: Double): List<MeeshyTimelineFriseEffect> {
        if (!isEnabled || !canSeek) return emptyList()
        val target = clampedTime(requested)
        if (target == current) return emptyList()
        return listOf(
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, true),
            MeeshyTimelineFriseEffect.Seek(target),
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, false),
        )
    }

    public fun playheadCommand(command: MeeshyTimelineFriseCommand, current: Double): List<MeeshyTimelineFriseEffect> = when (command) {
        MeeshyTimelineFriseCommand.ArrowLeft -> adjustPlayhead(current, current - stepSize)
        MeeshyTimelineFriseCommand.ArrowRight -> adjustPlayhead(current, current + stepSize)
        MeeshyTimelineFriseCommand.FineLeft -> adjustPlayhead(current, current - MeeshyTimelineFriseRule.FINE_STEP)
        MeeshyTimelineFriseCommand.FineRight -> adjustPlayhead(current, current + MeeshyTimelineFriseRule.FINE_STEP)
        MeeshyTimelineFriseCommand.Home -> adjustPlayhead(current, 0.0)
        MeeshyTimelineFriseCommand.End -> adjustPlayhead(current, rule.duration)
        MeeshyTimelineFriseCommand.Choose, MeeshyTimelineFriseCommand.ZoomIn,
        MeeshyTimelineFriseCommand.ZoomOut, MeeshyTimelineFriseCommand.ZoomReset,
        -> emptyList()
    }

    // endregion

    // region Les six pas, le clavier

    /** Un des six pas nommés : la fenêtre part encadrée d'une paire vrai / faux (un pas d'annulation), puis la nouvelle fenêtre est annoncée. */
    public fun nudge(track: MeeshyTimelineFriseTrack, nudge: MeeshyTimelineFriseNudge): List<MeeshyTimelineFriseEffect> =
        commitStep(track, nudge.part, rule.adjusted(track.range, nudge.part, nudge.isLater, stepSize))

    /** Une commande au clavier sur une piste (`Move`) ou sur l'une de ses poignées. */
    public fun trackCommand(
        command: MeeshyTimelineFriseCommand,
        track: MeeshyTimelineFriseTrack,
        part: MeeshyTimelineFrisePart,
    ): List<MeeshyTimelineFriseEffect> {
        val range = track.range
        return when (command) {
            MeeshyTimelineFriseCommand.Choose -> activate(track)
            MeeshyTimelineFriseCommand.ArrowLeft -> commitStep(track, part, rule.adjusted(range, part, up = false, step = stepSize))
            MeeshyTimelineFriseCommand.ArrowRight -> commitStep(track, part, rule.adjusted(range, part, up = true, step = stepSize))
            MeeshyTimelineFriseCommand.FineLeft ->
                commitStep(track, part, rule.adjusted(range, part, up = false, step = MeeshyTimelineFriseRule.FINE_STEP))
            MeeshyTimelineFriseCommand.FineRight ->
                commitStep(track, part, rule.adjusted(range, part, up = true, step = MeeshyTimelineFriseRule.FINE_STEP))
            MeeshyTimelineFriseCommand.Home -> commitStep(track, part, rule.jumped(range, part, toStart = true))
            MeeshyTimelineFriseCommand.End -> commitStep(track, part, rule.jumped(range, part, toStart = false))
            MeeshyTimelineFriseCommand.ZoomIn, MeeshyTimelineFriseCommand.ZoomOut, MeeshyTimelineFriseCommand.ZoomReset -> emptyList()
        }
    }

    private fun commitStep(
        track: MeeshyTimelineFriseTrack,
        part: MeeshyTimelineFrisePart,
        target: ClosedRange<Double>,
    ): List<MeeshyTimelineFriseEffect> {
        if (!isAdjustable(track) || part == MeeshyTimelineFrisePart.Playhead || target == track.range) return emptyList()
        return listOf(
            MeeshyTimelineFriseEffect.Editing(part, true),
            MeeshyTimelineFriseEffect.Commit(track.id, target, part),
            MeeshyTimelineFriseEffect.Editing(part, false),
            MeeshyTimelineFriseEffect.Announce(track.id, target),
        )
    }

    // endregion

    private fun clampedTime(time: Double): Double = (if (time.isFinite()) time else 0.0).coerceIn(0.0, maxOf(0.0, rule.duration))

    private fun playable(): List<MeeshyTimelineFriseEffect> =
        if (haptic == MeeshyTimelineFriseHaptic.Standard && isEnabled) {
            listOf(MeeshyTimelineFriseEffect.Haptic(MeeshyTimelineFriseHapticKind.Light))
        } else {
            emptyList()
        }

    public companion object {
        public const val DEFAULT_STEP: Double = 0.5
    }
}
