package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Un geste de glissé figé : la piste, la partie, l'aperçu local. Public pour que le catalogue fige « aimantée » et « pressée ». */
@Immutable
public data class MeeshyTimelineFriseHold(
    val trackId: String,
    val part: MeeshyTimelineFrisePart,
    val preview: MeeshyTimelineFriseDrag,
)

/** Ce que le catalogue fige : un geste tenu, une fenêtre visible zoomée. Rien d'autre ne s'en sert. */
@Immutable
public data class MeeshyTimelineFriseFrozen(
    val hold: MeeshyTimelineFriseHold? = null,
    val viewport: MeeshyTimelineFriseViewport? = null,
)

/** Les rappels de l'hôte. `onWindowCommit` nul ⇒ lecture seule ; `onSeek` nul ⇒ règle inerte ; `onKeyframe` nul ⇒ losanges lus seulement. */
internal class FriseCalls(
    val onSelect: (String, Double?) -> Unit,
    val onSeek: ((Double) -> Unit)?,
    val onWindowCommit: ((String, ClosedRange<Double>, MeeshyTimelineFrisePart) -> Unit)?,
    val onKeyframe: ((String, String) -> Unit)?,
    val onEditingChanged: ((MeeshyTimelineFrisePart, Boolean) -> Unit)?,
)

/** Les réglages de la frise, mêmes défauts sur les trois plateformes. */
internal data class FriseOptions(
    val snapping: MeeshyTimelineFriseSnapping,
    val step: Double,
    val minimumVisibleSpan: Double,
    val followsPlayhead: Boolean,
    val haptic: MeeshyTimelineFriseHaptic,
)

/** Ce que le contrôleur lit de l'hôte, mis à jour à chaque composition. */
internal class FriseInputs(
    val names: MeeshyTimelineFriseNames,
    val tracks: List<MeeshyTimelineFriseTrack>,
    val rule: MeeshyTimelineFriseRule,
    val selectedId: String?,
    val options: FriseOptions,
    val calls: FriseCalls,
    val timeText: (Double, MeeshyTimelineFriseTimeStyle) -> String,
    val playhead: (() -> Double)?,
    val frozen: MeeshyTimelineFriseFrozen?,
    val isEnabled: Boolean,
    val density: Float,
    val lightHaptic: () -> Unit,
    val announce: (String) -> Unit,
)

/** Ce qu'un doigt tient sur une barre : la piste, la partie, l'aperçu local de sa fenêtre. */
internal data class FriseHeld(
    val trackId: String,
    val part: MeeshyTimelineFrisePart,
    val preview: MeeshyTimelineFriseDrag,
    val isIgnored: Boolean,
)

/** Ce que le clavier peut viser : la règle, une piste, ou l'une de ses poignées. */
internal sealed interface FriseFocus {
    data object Ruler : FriseFocus

    data class Track(val id: String) : FriseFocus

    data class Handle(val id: String, val part: MeeshyTimelineFrisePart) : FriseFocus
}

/**
 * **L'état et les effets de la frise** : la fenêtre visible, le geste tenu, le pincement, le focus du clavier. La frise le
 * crée une fois (`remember`) ; les rangées et la règle ne lisent que ses états, en phase de dessin quand elles le peuvent.
 * Jamais d'`ObservedObject` ni de lecture de l'horloge ici : la tête et la valeur de la règle sont les seules feuilles à la lire.
 */
internal class FriseController {
    lateinit var inputs: FriseInputs

    var laneWidthPx: Float = 0f

    var held: FriseHeld? by mutableStateOf(null)
        private set
    var viewport: MeeshyTimelineFriseViewport? by mutableStateOf(null)
        private set
    var isPinching: Boolean by mutableStateOf(false)
        private set
    var showsFocus: Boolean by mutableStateOf(false)
    var focus: FriseFocus? by mutableStateOf(null)
    var lastSought: Double by mutableStateOf(0.0)
        private set

    private var gestureViewport: MeeshyTimelineFriseViewport? = null
    private var scrubbed: Double? = null

    val interaction: MeeshyTimelineFriseInteraction
        get() = MeeshyTimelineFriseInteraction(
            rule = inputs.rule,
            selectedId = inputs.selectedId,
            snapping = inputs.options.snapping,
            haptic = inputs.options.haptic,
            step = inputs.options.step,
            isEnabled = inputs.isEnabled,
            canEdit = inputs.calls.onWindowCommit != null,
            canSeek = inputs.calls.onSeek != null,
            canTouchKeyframes = inputs.calls.onKeyframe != null,
        )

    val visible: MeeshyTimelineFriseViewport
        get() = (viewport ?: inputs.frozen?.viewport ?: MeeshyTimelineFriseViewport.whole(inputs.rule.duration))
            .clamped(inputs.rule.duration, inputs.options.minimumVisibleSpan)

    val currentHeld: FriseHeld?
        get() = (held ?: inputs.frozen?.hold?.let { FriseHeld(it.trackId, it.part, it.preview, isIgnored = false) })
            ?.takeUnless { it.isIgnored }

    val canZoom: Boolean get() = inputs.isEnabled && inputs.rule.duration > inputs.options.minimumVisibleSpan

    val isZoomed: Boolean get() = visible.isZoomed(inputs.rule.duration)

    val playheadTime: Double? get() = inputs.playhead?.invoke()

    private val pointsPerSecond: Float
        get() = if (visible.span > 0) (laneWidthPx / inputs.density / visible.span).toFloat() else 0f

    // region Effets

    fun play(effects: List<MeeshyTimelineFriseEffect>) {
        val calls = inputs.calls
        effects.forEach { effect ->
            when (effect) {
                is MeeshyTimelineFriseEffect.Editing -> calls.onEditingChanged?.invoke(effect.part, effect.isEditing)
                is MeeshyTimelineFriseEffect.Select -> calls.onSelect(effect.id, effect.time)
                is MeeshyTimelineFriseEffect.Seek -> calls.onSeek?.invoke(effect.time)
                is MeeshyTimelineFriseEffect.Commit -> calls.onWindowCommit?.invoke(effect.id, effect.range, effect.part)
                is MeeshyTimelineFriseEffect.Keyframe -> calls.onKeyframe?.invoke(effect.id, effect.key)
                is MeeshyTimelineFriseEffect.Announce -> inputs.announce(spoken(effect.range))
                is MeeshyTimelineFriseEffect.Haptic -> inputs.lightHaptic()
            }
        }
    }

    fun spoken(range: ClosedRange<Double>): String =
        inputs.timeText(range.start, MeeshyTimelineFriseTimeStyle.Spoken) + " – " +
            inputs.timeText(range.endInclusive, MeeshyTimelineFriseTimeStyle.Spoken)

    // endregion

    // region Choisir, glisser, tirer

    fun tap(track: MeeshyTimelineFriseTrack, time: Double) {
        touched()
        play(interaction.tap(track, time, pointsPerSecond))
    }

    fun activate(track: MeeshyTimelineFriseTrack) = play(interaction.activate(track))

    fun nudge(track: MeeshyTimelineFriseTrack, nudge: MeeshyTimelineFriseNudge) = play(interaction.nudge(track, nudge))

    fun keyframe(track: MeeshyTimelineFriseTrack, key: MeeshyTimelineFriseKey) =
        play(listOf(MeeshyTimelineFriseEffect.Keyframe(track.id, key.id)))

    /**
     * Le doigt glisse une barre ou une poignée : un pincement l'emporte toujours — et le doigt qui reste après lui ne devient
     * jamais un glissé —, sinon l'aperçu aimanté. Rend faux quand rien n'est pris.
     */
    fun dragChanged(track: MeeshyTimelineFriseTrack, part: MeeshyTimelineFrisePart, translationX: Float): Boolean {
        val action = interaction
        if (!action.isAdjustable(track)) return false
        touched()
        if (isPinching) {
            if (held == null) held = ignoredHold(track, part)
            return false
        }
        val current = held
        if (current != null && current.trackId == track.id && current.isIgnored) return false
        if (current?.trackId != track.id) play(action.beginDrag(track, part))
        val width = laneWidthPx / inputs.density
        val view = visible
        val delta = if (laneWidthPx > 0) (translationX / laneWidthPx).toDouble() * view.span else 0.0
        val step = action.drag(
            track = track,
            part = part,
            delta = delta,
            candidates = inputs.rule.candidates(inputs.tracks, track.id, playheadTime),
            tolerance = MeeshyTimelineFriseRule.tolerance(view.span, width),
            wasSnapped = held?.preview?.isSnapped ?: false,
        )
        held = FriseHeld(track.id, part, step.preview, isIgnored = false)
        play(step.effects)
        return true
    }

    /** Le doigt se lève : la fenêtre part une fois, au lâcher. */
    fun dragEnded(track: MeeshyTimelineFriseTrack) {
        val current = held?.takeIf { it.trackId == track.id } ?: return
        held = null
        if (!current.isIgnored) play(interaction.release(track, current.part, current.preview.range))
    }

    /** Le geste est tombé sans lâcher (annulé par le système) : rien n'est écrit. */
    fun dragCancelled(track: MeeshyTimelineFriseTrack) {
        val current = held?.takeIf { it.trackId == track.id } ?: return
        held = null
        if (!current.isIgnored) play(interaction.cancel(current.part))
    }

    /** La frise disparaît doigt posé, ou un pincement prend la main : rien n'est écrit. */
    fun cancelHeld() {
        val current = held ?: return
        held = if (isPinching) current.copy(isIgnored = true) else null
        if (!current.isIgnored) play(interaction.cancel(current.part))
    }

    private fun ignoredHold(track: MeeshyTimelineFriseTrack, part: MeeshyTimelineFrisePart): FriseHeld =
        FriseHeld(track.id, part, MeeshyTimelineFriseDrag(track.range, null), isIgnored = true)

    private fun touched() {
        if (showsFocus) showsFocus = false
    }

    // endregion

    // region Fenêtre visible : défiler, pincer, zoomer

    fun pan(translationX: Float) {
        if (viewport == null || laneWidthPx <= 0f || held != null || isPinching) return
        val origin = gestureViewport ?: visible
        gestureViewport = origin
        viewport = origin.panned(
            (translationX / laneWidthPx).toDouble(), inputs.rule.duration, inputs.options.minimumVisibleSpan,
        )
    }

    fun panEnded() {
        gestureViewport = null
    }

    fun pinchBegin() {
        isPinching = true
        cancelHeld()
        gestureViewport = visible
    }

    /** **Pincer zoome autour de la tête**, comme un éditeur vidéo ; deux doigts qui glissent font défiler. */
    fun pinchScale(scale: Double, centreShift: Float) {
        val origin = gestureViewport ?: visible
        gestureViewport = origin
        val zoomed = origin.zoomed(
            scale = scale,
            anchor = playheadTime ?: (origin.start + origin.span / 2),
            duration = inputs.rule.duration,
            minimumSpan = inputs.options.minimumVisibleSpan,
        )
        val shifted = if (laneWidthPx > 0f) {
            zoomed.panned((centreShift / laneWidthPx).toDouble(), inputs.rule.duration, inputs.options.minimumVisibleSpan)
        } else {
            zoomed
        }
        viewport = shifted
    }

    fun pinchEnd() {
        gestureViewport = null
        isPinching = false
        if (viewport?.isZoomed(inputs.rule.duration) == false) viewport = null
    }

    /** `+`, `−`, `0` au clavier, et le zoom du lecteur d'écran. */
    fun zoom(command: MeeshyTimelineFriseCommand) {
        if (!canZoom) return
        val view = visible
        val anchor = playheadTime ?: (view.start + view.span / 2)
        val duration = inputs.rule.duration
        val minimum = inputs.options.minimumVisibleSpan
        val next = when (command) {
            MeeshyTimelineFriseCommand.ZoomIn -> view.zoomed(2.0, anchor, duration, minimum)
            MeeshyTimelineFriseCommand.ZoomOut -> view.zoomed(0.5, anchor, duration, minimum)
            else -> MeeshyTimelineFriseViewport.whole(duration)
        }
        viewport = if (next.isZoomed(duration)) next else null
    }

    /** Zoomée, la page tourne quand la tête sort de la fenêtre — d'un coup, sans transition. */
    fun turnPage(time: Double) {
        val current = viewport ?: return
        if (held != null || isPinching || current.isShowing(time)) return
        viewport = current.showing(time, inputs.rule.duration, inputs.options.minimumVisibleSpan)
    }

    // endregion

    // region Clavier

    fun command(track: MeeshyTimelineFriseTrack, part: MeeshyTimelineFrisePart, command: MeeshyTimelineFriseCommand) {
        if (!showsFocus) showsFocus = true
        when (command) {
            MeeshyTimelineFriseCommand.ZoomIn, MeeshyTimelineFriseCommand.ZoomOut, MeeshyTimelineFriseCommand.ZoomReset -> zoom(command)
            else -> play(interaction.trackCommand(command, track, part))
        }
    }

    fun rulerCommand(command: MeeshyTimelineFriseCommand) {
        if (!showsFocus) showsFocus = true
        when (command) {
            MeeshyTimelineFriseCommand.ZoomIn, MeeshyTimelineFriseCommand.ZoomOut, MeeshyTimelineFriseCommand.ZoomReset -> zoom(command)
            else -> play(interaction.playheadCommand(command, playheadTime ?: lastSought))
        }
    }

    // endregion

    // region La règle

    /** Toucher ou glisser la règle : la tête s'y pose, au plus une fois par instant. */
    fun scrub(time: Double, majorStep: Double) {
        if (showsFocus) showsFocus = false
        val effects = interaction.scrub(time, scrubbed, majorStep)
        effects.filterIsInstance<MeeshyTimelineFriseEffect.Seek>().lastOrNull()?.let {
            scrubbed = it.time
            lastSought = it.time
        }
        play(effects)
    }

    /** Le doigt se lève, le geste est annulé ou la règle disparaît : `Editing(Playhead, false)`, une fois. */
    fun endScrub() {
        val wasScrubbing = scrubbed != null
        scrubbed = null
        play(interaction.endScrub(wasScrubbing))
    }

    fun adjustPlayhead(current: Double, requested: Double) {
        val effects = interaction.adjustPlayhead(current, requested)
        effects.filterIsInstance<MeeshyTimelineFriseEffect.Seek>().lastOrNull()?.let { lastSought = it.time }
        play(effects)
    }

    // endregion
}
