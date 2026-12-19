package me.meeshy.ui.component.kit

/**
 * L'interaction d'une piste de coupe en VALEURS : chaque geste et chaque commande rend ses effets, la vue les joue.
 * Désactivée, rien ne part — ni plage, ni édition, ni haptique. Pendant iOS : `MeeshyTrimTrackInteraction`.
 */
public class MeeshyTrimTrackInteraction(
    public val rule: MeeshyTrimTrackRule,
    public val selection: MeeshyTrimTrackSelection = MeeshyTrimTrackSelection.Kept,
    public val haptic: MeeshyTrimTrackHaptic = MeeshyTrimTrackHaptic.Standard,
    step: Double = MeeshyTrimTrackRule.DEFAULT_STEP,
    public val isEnabled: Boolean = true,
    public val canSeek: Boolean = true,
) {
    public val step: Double = if (step > 0.0) step else MeeshyTrimTrackRule.DEFAULT_STEP

    private val handlesAreLive: Boolean get() = isEnabled && rule.canTrim

    // region Poignées

    /**
     * Le doigt glisse une poignée vers [requested] : `Editing(true)` au premier contact, la plage bornée seulement si elle
     * change, un tic à l'arrivée en butée.
     */
    public fun drag(
        part: MeeshyTrimTrackPart,
        requested: Double,
        range: ClosedFloatingPointRange<Double>,
        isEditing: Boolean,
        wasAtStop: Boolean,
    ): MeeshyTrimTrackStep {
        if (!handlesAreLive || part == MeeshyTrimTrackPart.Playhead) return MeeshyTrimTrackStep(emptyList(), isAtStop = wasAtStop)
        val next = rule.moving(part, requested, range)
        val stop = rule.stop(part, requested, range)
        val startedAtStop = if (isEditing) wasAtStop else rule.stop(part, timeOf(part, range), range) != null
        val effects = buildList<MeeshyTrimTrackEffect> {
            if (!isEditing) add(MeeshyTrimTrackEffect.Editing(part, true))
            if (rule.shouldEmit(range, next)) add(MeeshyTrimTrackEffect.Range(next))
            if (stop != null && !startedAtStop) addAll(playable(MeeshyTrimTrackHapticKind.Light))
        }
        return MeeshyTrimTrackStep(effects, isAtStop = stop != null)
    }

    /** L'appui long de 0,4 s : la précision. Un tic `Medium`, et `Editing(true)` s'il n'a pas commencé. */
    public fun beginPrecision(part: MeeshyTrimTrackPart, isEditing: Boolean): List<MeeshyTrimTrackEffect> {
        if (!handlesAreLive || part == MeeshyTrimTrackPart.Playhead) return emptyList()
        return (if (isEditing) emptyList() else listOf(MeeshyTrimTrackEffect.Editing(part, true))) + playable(MeeshyTrimTrackHapticKind.Medium)
    }

    /** Le doigt se lève, le geste est annulé ou la piste disparaît doigt posé. */
    public fun release(part: MeeshyTrimTrackPart, isEditing: Boolean): List<MeeshyTrimTrackEffect> =
        if (isEditing) listOf(MeeshyTrimTrackEffect.Editing(part, false)) else emptyList()

    // endregion

    // region Tête

    /** Un toucher sur la piste : la tête s'y pose, bornée, avec un tic `Light`. */
    public fun tap(time: Double, range: ClosedFloatingPointRange<Double>): List<MeeshyTrimTrackEffect> {
        if (!isEnabled || !canSeek) return emptyList()
        return listOf<MeeshyTrimTrackEffect>(MeeshyTrimTrackEffect.Seek(rule.playhead(time, range, selection))) + playable(MeeshyTrimTrackHapticKind.Light)
    }

    /** Le doigt glisse la tête : `onSeek` à chaque image, bornée, seulement si elle bouge. */
    public fun dragPlayhead(
        requested: Double,
        range: ClosedFloatingPointRange<Double>,
        current: Double,
        isEditing: Boolean,
    ): List<MeeshyTrimTrackEffect> {
        if (!isEnabled || !canSeek) return emptyList()
        val target = rule.playhead(requested, range, selection)
        return buildList<MeeshyTrimTrackEffect> {
            if (!isEditing) add(MeeshyTrimTrackEffect.Editing(MeeshyTrimTrackPart.Playhead, true))
            if (target != current || !isEditing) add(MeeshyTrimTrackEffect.Seek(target))
        }
    }

    // endregion

    // region Lecteur d'écran et clavier

    /** Le balayage du lecteur d'écran : [step] pour une poignée, une seconde pour la tête. */
    public fun accessibilityAdjust(
        part: MeeshyTrimTrackPart,
        up: Boolean,
        range: ClosedFloatingPointRange<Double>,
        playhead: Double,
    ): List<MeeshyTrimTrackEffect> {
        val size = if (part == MeeshyTrimTrackPart.Playhead) MeeshyTrimTrackRule.COARSE_STEP else step
        return commit(part, rule.adjusted(part, up, size, range, playhead, selection), range, playhead)
    }

    public fun perform(
        command: MeeshyTrimTrackCommand,
        part: MeeshyTrimTrackPart,
        range: ClosedFloatingPointRange<Double>,
        playhead: Double,
    ): List<MeeshyTrimTrackEffect> {
        fun by(up: Boolean, size: Double) = rule.adjusted(part, up, size, range, playhead, selection)
        val target = when (command) {
            MeeshyTrimTrackCommand.ArrowLeft -> by(up = false, size = step)
            MeeshyTrimTrackCommand.ArrowRight -> by(up = true, size = step)
            MeeshyTrimTrackCommand.FineLeft -> by(up = false, size = MeeshyTrimTrackRule.FINE_STEP)
            MeeshyTrimTrackCommand.FineRight -> by(up = true, size = MeeshyTrimTrackRule.FINE_STEP)
            MeeshyTrimTrackCommand.PageDown -> by(up = false, size = MeeshyTrimTrackRule.COARSE_STEP)
            MeeshyTrimTrackCommand.PageUp -> by(up = true, size = MeeshyTrimTrackRule.COARSE_STEP)
            MeeshyTrimTrackCommand.Home -> jump(part, toStart = true, range = range, playhead = playhead)
            MeeshyTrimTrackCommand.End -> jump(part, toStart = false, range = range, playhead = playhead)
        }
        return commit(part, target, range, playhead)
    }

    /** Début / Fin : la butée la plus lointaine de la partie, dans ses limites. */
    private fun jump(
        part: MeeshyTrimTrackPart,
        toStart: Boolean,
        range: ClosedFloatingPointRange<Double>,
        playhead: Double,
    ): MeeshyTrimTrackPosition {
        val far = if (toStart) -rule.duration - 1.0 else rule.duration + 1.0
        return when (part) {
            MeeshyTrimTrackPart.Playhead -> MeeshyTrimTrackPosition(range, rule.playhead(far, range, selection))
            MeeshyTrimTrackPart.Start, MeeshyTrimTrackPart.End -> MeeshyTrimTrackPosition(rule.moving(part, far, range), playhead)
        }
    }

    /** Un ajustement est encadré d'une paire vrai / faux : un pas d'annulation. */
    private fun commit(
        part: MeeshyTrimTrackPart,
        target: MeeshyTrimTrackPosition,
        range: ClosedFloatingPointRange<Double>,
        playhead: Double,
    ): List<MeeshyTrimTrackEffect> {
        val live = if (part == MeeshyTrimTrackPart.Playhead) canSeek else rule.canTrim
        if (!isEnabled || !live) return emptyList()
        if (part == MeeshyTrimTrackPart.Playhead) {
            if (target.playhead == playhead) return emptyList()
            return listOf(
                MeeshyTrimTrackEffect.Editing(part, true),
                MeeshyTrimTrackEffect.Seek(target.playhead),
                MeeshyTrimTrackEffect.Editing(part, false),
            )
        }
        if (!rule.shouldEmit(range, target.range)) return emptyList()
        val arrived = rule.stop(part, timeOf(part, target.range), target.range) != null
        return buildList<MeeshyTrimTrackEffect> {
            add(MeeshyTrimTrackEffect.Editing(part, true))
            add(MeeshyTrimTrackEffect.Range(target.range))
            if (arrived) addAll(playable(MeeshyTrimTrackHapticKind.Light))
            add(MeeshyTrimTrackEffect.Editing(part, false))
        }
    }

    // endregion

    private fun timeOf(part: MeeshyTrimTrackPart, range: ClosedFloatingPointRange<Double>): Double =
        if (part == MeeshyTrimTrackPart.Start) range.start else range.endInclusive

    private fun playable(kind: MeeshyTrimTrackHapticKind): List<MeeshyTrimTrackEffect> =
        if (haptic == MeeshyTrimTrackHaptic.Standard && isEnabled) listOf(MeeshyTrimTrackEffect.Haptic(kind)) else emptyList()
}
