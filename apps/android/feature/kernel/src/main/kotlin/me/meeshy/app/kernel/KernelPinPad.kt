package me.meeshy.app.kernel

import androidx.annotation.StringRes
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventTimeoutCancellationException
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelPinEntry
import me.meeshy.core.kernel.screen.KernelPinPadLook
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.auth.MeeshyPasswordField
import me.meeshy.ui.component.auth.MeeshyPasswordRole
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyFieldRecipe
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val PAD_KEYS = listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", KernelPinEntry.DELETE)
private val DOT_SIZE = 14.dp
private val PAD_INSET = MeeshySpacing.xxl

/** L'accent de la surface qui accueille le pavé (iOS `composerPanelTint`) ; nul, c'est la marque. */
val LocalKernelHostTint = staticCompositionLocalOf<Color?> { null }

/**
 * L'écran du pavé se lit avant son code (#26100) : le champ d'un code à lettres n'y prend pas le focus de lui-même, sinon un
 * lecteur d'écran demanderait le code avant d'avoir dit pour quoi.
 */
internal val LocalKernelReadsFirst = staticCompositionLocalOf { false }

@Composable
private fun padAccent(): Color = LocalKernelHostTint.current ?: MeeshyPalette.Indigo500

/**
 * Ce que le pavé tient entre deux frappes. Le code soumis attend un battement, le temps de voir le dernier point se
 * remplir ([KernelPinPadLook.LAST_DOT_BEAT_MS]) ; un pavé quitté l'annule et l'oublie.
 */
@Stable
private class PinPadState(private val scope: CoroutineScope) {
    var entry by mutableStateOf(KernelPinEntry())
        private set
    /** Le clavier que la personne a pris, à la bascule ou en y tapant ; la forme servie n'y touche plus. */
    private var chosen by mutableStateOf<KernelCodeKind?>(null)
    private var beat by mutableStateOf<Job?>(null)

    fun shown(served: KernelCodeKind?): KernelCodeKind = chosen ?: served ?: KernelCodeKind.DIGITS

    val isBeating: Boolean get() = beat != null

    /** Le clavier montré est celui que la personne a demandé, pas la forme servie. */
    val hasChosen: Boolean get() = chosen != null

    fun type(text: String) {
        chosen = KernelCodeKind.ALPHANUMERIC
        entry = KernelPinEntry(text)
    }

    fun tap(key: String, minimumLength: Int, onSubmit: (String, KernelCodeKind) -> Unit) {
        if (isBeating) return
        chosen = KernelCodeKind.DIGITS
        val tap = entry.tap(key, minimumLength)
        entry = tap.entry
        tap.submitted?.let { submitAfterTheLastDot(it, KernelCodeKind.DIGITS, onSubmit) }
    }

    /** L'appui long sur ⌫ (#26950) ; un code déjà parti garde ses points. */
    fun clearAll() {
        if (!isBeating) clear()
    }

    fun submit(minimumLength: Int, onSubmit: (String, KernelCodeKind) -> Unit) {
        entry.submit(minimumLength).submitted?.let { submitAfterTheLastDot(it, KernelCodeKind.ALPHANUMERIC, onSubmit) }
    }

    fun switchFrom(shown: KernelCodeKind) {
        clear()
        chosen = if (shown == KernelCodeKind.DIGITS) KernelCodeKind.ALPHANUMERIC else KernelCodeKind.DIGITS
    }

    fun clear() {
        entry = KernelPinEntry()
    }

    fun cancelBeat() {
        val running = beat ?: return
        running.cancel()
        beat = null
        clear()
    }

    private fun submitAfterTheLastDot(code: String, kind: KernelCodeKind, onSubmit: (String, KernelCodeKind) -> Unit) {
        beat?.cancel()
        beat = scope.launch {
            delay(KernelPinPadLook.LAST_DOT_BEAT_MS)
            beat = null
            onSubmit(code, kind)
        }
    }
}

/**
 * Le pavé de code du Kernel, miroir de `KernelPinPad` d'iOS (#23088, #23671) : les touches prennent la place que leur
 * surface leur donne, chaque point rempli grossit, le DERNIER se remplit sous les yeux avant que le code
 * parte, et les points pleins ondulent tant que l'hôte vérifie le code puis déchiffre ce qu'il ouvre. TalkBack entend
 * « chiffre saisi », jamais le chiffre. Un code ne part jamais d'un pavé quitté : le battement s'annule si l'écran part
 * ou si l'app passe en arrière-plan. [kind] : la forme du code, quand la passerelle la dit (#22929) ; elle ne
 * choisit que le clavier de départ — périmée, elle ne doit pas rendre le bon code insaisissable.
 * [closed] : rien ne se tape pour l'instant, et [warning] dit pourquoi ; ce n'est pas une vérification, aucun point n'ondule.
 * [recommendsAlphanumeric] : un code qu'on choisit, où les lettres sont dites « recommandées ». [onSubmit] reçoit le code et la forme sous laquelle il a été tapé.
 */
@Composable
internal fun KernelPinPad(
    title: String,
    onSubmit: (String, KernelCodeKind) -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    warning: String? = null,
    isWorking: Boolean = false,
    rejection: Int = 0,
    minimumLength: Int = KernelPinEntry.PIN_LENGTH,
    allowsAlphanumeric: Boolean = true,
    recommendsAlphanumeric: Boolean = false,
    kind: KernelCodeKind? = null,
    closed: Boolean = false,
    announcer: AccessibilityAnnouncer = rememberPadAnnouncer(),
) {
    val scope = rememberCoroutineScope()
    val entered = stringResource(R.string.kernel_pin_a11y_entered)
    val state = remember { PinPadState(scope) }
    val shake = remember { Animatable(0f) }
    CancelBeatOnLeave(state)
    ShakeOnRejection(rejection, state, shake)

    BoxWithConstraints(modifier = modifier, contentAlignment = Alignment.TopCenter, propagateMinConstraints = true) {
        val fontScale = LocalDensity.current.fontScale
        val side = KernelPinPadLook.keySide((maxWidth - PAD_INSET * 2).value, maxHeight.value, fontScale).dp
        val scroll = rememberScrollState()
        Column(
            modifier = Modifier
                .verticalScroll(scroll)
                .padding(horizontal = PAD_INSET, vertical = MeeshySpacing.lg)
                .offset { IntOffset(shake.value.dp.roundToPx(), 0) },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
        ) {
            PinHeader(title, subtitle)
            val shown = state.shown(kind)
            PinEntryArea(state, shown, side, warning, isWorking, closed, minimumLength, countsOnTouchDown = { scroll.maxValue == 0 }, onDigit = { announcer.announce(entered) }, onSubmit = onSubmit)
            if (allowsAlphanumeric) {
                PinKindSwitch(shown, recommendsAlphanumeric, enabled = !state.isBeating && !isWorking && !closed) { state.switchFrom(shown) }
            }
        }
    }
}

/** La saisie, sa ligne d'avertissement, puis ce qui la valide : les touches, ou le bouton du code alphanumérique. */
@Composable
private fun PinEntryArea(
    state: PinPadState,
    shown: KernelCodeKind,
    side: Dp,
    warning: String?,
    isWorking: Boolean,
    closed: Boolean,
    minimumLength: Int,
    countsOnTouchDown: () -> Boolean,
    onDigit: () -> Unit,
    onSubmit: (String, KernelCodeKind) -> Unit,
) {
    val holding = state.isBeating || isWorking
    val accepts = !holding && !closed
    if (shown == KernelCodeKind.ALPHANUMERIC) {
        val focus = remember { FocusRequester() }
        val readsFirst = LocalKernelReadsFirst.current
        LaunchedEffect(Unit) { if (state.hasChosen || !readsFirst) focus.requestFocus() }
        MeeshyPasswordField(
            value = state.entry.code,
            onValueChange = { if (accepts) state.type(it) },
            placeholder = stringResource(R.string.kernel_pin_placeholder),
            modifier = Modifier.focusRequester(focus),
            role = MeeshyPasswordRole.Secret,
            enabled = accepts,
            onImeAction = { state.submit(minimumLength, onSubmit) },
        )
        PinWarning(warning)
        MeeshyButton(
            title = stringResource(R.string.kernel_pin_submit),
            onClick = { state.submit(minimumLength, onSubmit) },
            width = MeeshyButtonWidth.Fill,
            isPending = isWorking,
            enabled = accepts,
            disabledReason = if (!closed && state.entry.code.length < minimumLength) stringResource(R.string.kernel_pin_tooShort) else null,
        )
        return
    }
    val haptics = rememberMeeshyHaptics()
    PinDots(filledCount = state.entry.filledCount(holding), waves = KernelPinPadLook.waves(isWorking, LocalReduceMotion.current), isWorking = isWorking)
    PinWarning(warning)
    val clearAll = {
        haptics.selection()
        state.clearAll()
    }
    PinKeys(side, enabled = accepts, countsOnTouchDown = countsOnTouchDown, modifier = Modifier.alpha(if (closed) MeeshyFieldRecipe.DISABLED_ALPHA else 1f), onClearAll = clearAll) { key ->
        haptics.selection()
        if (key != KernelPinEntry.DELETE) onDigit()
        state.tap(key, minimumLength, onSubmit)
    }
}

@Composable
private fun rememberPadAnnouncer(): AccessibilityAnnouncer {
    val view = LocalView.current
    return remember(view) { AccessibilityAnnouncer.forView(view) }
}

/** Le nom d'une forme de code : la bascule du pavé et les réglages disent le même mot (iOS `KernelCodeKind.title`). */
internal val KernelCodeKind.title: Int
    @StringRes get() = when (this) {
        KernelCodeKind.DIGITS -> R.string.kernel_pin_useDigits
        KernelCodeKind.ALPHANUMERIC -> R.string.kernel_pin_useAlphanumeric
    }

@Composable
private fun PinKindSwitch(shown: KernelCodeKind, recommended: Boolean, enabled: Boolean, onSwitch: () -> Unit) {
    // `primary` reste sous 4,5 pour 1 sur les plans du thème ; `mention` est la teinte des liens, lisible en clair et en sombre.
    TextButton(enabled = enabled, onClick = onSwitch, colors = ButtonDefaults.textButtonColors(contentColor = MeeshyTheme.tokens.mention)) {
        Text(
            text = stringResource(
                when {
                    shown == KernelCodeKind.ALPHANUMERIC -> KernelCodeKind.DIGITS.title
                    recommended -> R.string.kernel_pin_useAlphanumeric_recommended
                    else -> KernelCodeKind.ALPHANUMERIC.title
                },
            ),
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun CancelBeatOnLeave(state: PinPadState) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, state) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) state.cancelBeat() }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            state.cancelBeat()
        }
    }
}

@Composable
private fun ShakeOnRejection(rejection: Int, state: PinPadState, shake: Animatable<Float, AnimationVector1D>) {
    val reduceMotion = LocalReduceMotion.current
    val haptics = rememberMeeshyHaptics()
    LaunchedEffect(rejection) {
        if (rejection == 0) return@LaunchedEffect
        state.clear()
        haptics.error()
        if (!reduceMotion) {
            listOf(12f, -10f, 6f, -3f, 0f).forEach { shake.animateTo(it, MeeshyMotion.springFast()) }
        }
    }
}

/** Sa ligne est réservée avant le refus : les touches ne descendent pas sous le doigt au moment de retaper. */
@Composable
private fun PinWarning(warning: String?) {
    Text(
        text = warning.orEmpty(),
        style = MaterialTheme.typography.bodySmall,
        fontWeight = FontWeight.SemiBold,
        color = MeeshyPalette.Error,
        textAlign = TextAlign.Center,
        modifier = if (warning == null) {
            Modifier.clearAndSetSemantics {}
        } else {
            Modifier.semantics { liveRegion = LiveRegionMode.Polite }
        },
    )
}

@Composable
private fun PinHeader(title: String, subtitle: String?) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus)) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
            textAlign = TextAlign.Center,
        )
        if (subtitle != null) {
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodyMedium,
                color = MeeshyTheme.tokens.textSecondary,
                textAlign = TextAlign.Center,
                // Une ligne seulement réservée garde sa place à l'écran, et TalkBack n'y trouve rien à lire.
                modifier = if (subtitle.isBlank()) Modifier.clearAndSetSemantics {} else Modifier,
            )
        }
    }
}

@Composable
private fun PinDots(filledCount: Int, waves: Boolean, isWorking: Boolean) {
    val accent = padAccent()
    val idle = MeeshyTheme.tokens.textMuted
    val time by produceState(0.0, waves) {
        if (!waves) return@produceState
        while (true) {
            withFrameNanos { value = it / 1_000_000_000.0 }
        }
    }
    val count = maxOf(KernelPinEntry.PIN_LENGTH, filledCount)
    val described = pluralStringResource(R.plurals.kernel_pin_count, filledCount, filledCount)
    val working = stringResource(R.string.kernel_pin_working)
    Row(
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .padding(vertical = MeeshySpacing.sm)
            .semantics {
                contentDescription = described
                if (isWorking) stateDescription = working
            },
    ) {
        repeat(count) { index ->
            val filled = index < filledCount
            val grown by animateFloatAsState(KernelPinPadLook.dotScale(filled), label = "kernel-dot")
            val wave = if (waves && filled) KernelPinPadLook.waveScale(index, time) else 1f
            Box(
                modifier = Modifier
                    .size(DOT_SIZE)
                    .scale(grown * wave)
                    .border(1.5.dp, if (filled) accent else idle, CircleShape)
                    .background(if (filled) accent else Color.Transparent, CircleShape),
            )
        }
    }
}

/** Un pavé téléphonique se lit 1 2 3 dans toutes les langues, l'arabe compris. */
@Composable
private fun PinKeys(side: Dp, enabled: Boolean, countsOnTouchDown: () -> Boolean, modifier: Modifier = Modifier, onClearAll: () -> Unit, onKey: (String) -> Unit) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(KernelPinPadLook.rowGap(side.value).dp), horizontalAlignment = Alignment.CenterHorizontally) {
            PAD_KEYS.chunked(3).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(KernelPinPadLook.columnGap(side.value).dp)) {
                    row.forEach { key ->
                        if (key.isEmpty()) {
                            Spacer(Modifier.size(side))
                        } else {
                            PinKey(key, side, enabled, countsOnTouchDown, onHold = onClearAll.takeIf { key == KernelPinEntry.DELETE }) { onKey(key) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Une touche du pavé, au verre du kit (#26929, iOS `KernelPinKey`). Le chiffre compte dès que le doigt se pose, et chaque
 * touche suit son propre doigt : deux frappes qui se chevauchent comptent toutes les deux. `combinedClickable` reste pour TalkBack,
 * le clavier et le pavé qui défile, où un doigt posé peut encore glisser.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PinKey(key: String, side: Dp, enabled: Boolean, countsOnTouchDown: () -> Boolean, onHold: (() -> Unit)?, onTap: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val tap by rememberUpdatedState(onTap)
    val hold by rememberUpdatedState(onHold)
    val isDelete = key == KernelPinEntry.DELETE
    val label = if (isDelete) stringResource(R.string.kernel_pin_delete) else key
    MeeshyGlass(
        shape = CircleShape,
        tone = MeeshyGlassTone.Theme,
        interactionSource = interaction,
        modifier = Modifier
            .size(side)
            .combinedClickable(
                interactionSource = interaction,
                indication = null,
                enabled = enabled,
                role = Role.Button,
                onLongClickLabel = if (isDelete) stringResource(R.string.kernel_pin_delete_all) else null,
                onLongClick = onHold?.let { { hold?.invoke() } },
            ) { tap() }
            .countsOnTouchDown(enabled, countsOnTouchDown, interaction, onHold = { hold?.invoke() }) { tap() }
            .semantics { contentDescription = label },
    ) {
        Box(Modifier.matchParentSize(), contentAlignment = Alignment.Center) {
            if (isDelete) {
                Icon(MeeshyIcons.Backspace, contentDescription = null, tint = MeeshyTheme.tokens.textPrimary)
            } else {
                val digit = with(LocalDensity.current) { KernelPinPadLook.digitSize(side.value, fontScale).dp.toSp() }
                Text(text = key, fontSize = digit, fontWeight = FontWeight.Medium, color = MeeshyTheme.tokens.textPrimary)
            }
        }
    }
}

/** Compte au toucher et garde le geste pour lui : le `combinedClickable` posé avant ne le compte pas une seconde fois. */
private fun Modifier.countsOnTouchDown(
    enabled: Boolean,
    applies: () -> Boolean,
    interaction: MutableInteractionSource,
    onHold: () -> Unit,
    onDown: () -> Unit,
): Modifier = if (!enabled) this else pointerInput(interaction) {
    awaitEachGesture {
        val down = awaitFirstDown()
        if (!applies()) return@awaitEachGesture
        down.consume()
        val press = PressInteraction.Press(down.position)
        interaction.tryEmit(press)
        onDown()
        try {
            withTimeout(viewConfiguration.longPressTimeoutMillis) { waitForUpOrCancellation() }?.consume()
        } catch (_: PointerEventTimeoutCancellationException) {
            onHold()
            waitForUpOrCancellation()?.consume()
        } finally {
            interaction.tryEmit(PressInteraction.Release(press))
        }
    }
}
