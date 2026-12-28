package me.meeshy.app.kernel

import androidx.annotation.StringRes
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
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
        chosen = KernelCodeKind.DIGITS
        val tap = entry.tap(key, minimumLength)
        entry = tap.entry
        tap.submitted?.let { submitAfterTheLastDot(it, KernelCodeKind.DIGITS, onSubmit) }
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
 * surface leur donne et rebondissent, chaque point rempli grossit, le DERNIER se remplit sous les yeux avant que le code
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
        Column(
            modifier = Modifier
                .verticalScroll(rememberScrollState())
                .padding(horizontal = PAD_INSET, vertical = MeeshySpacing.lg)
                .offset { IntOffset(shake.value.dp.roundToPx(), 0) },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
        ) {
            PinHeader(title, subtitle)
            val shown = state.shown(kind)
            PinEntryArea(state, shown, side, warning, isWorking, closed, minimumLength, onDigit = { announcer.announce(entered) }, onSubmit = onSubmit)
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
    val reduceMotion = LocalReduceMotion.current
    val haptics = rememberMeeshyHaptics()
    PinDots(filledCount = state.entry.filledCount(holding), waves = KernelPinPadLook.waves(isWorking, reduceMotion), isWorking = isWorking)
    PinWarning(warning)
    PinKeys(side, enabled = accepts, reduceMotion = reduceMotion, modifier = Modifier.alpha(if (closed) MeeshyFieldRecipe.DISABLED_ALPHA else 1f)) { key ->
        haptics.light()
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
private fun PinKeys(side: Dp, enabled: Boolean, reduceMotion: Boolean, modifier: Modifier = Modifier, onKey: (String) -> Unit) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(KernelPinPadLook.rowGap(side.value).dp), horizontalAlignment = Alignment.CenterHorizontally) {
            PAD_KEYS.chunked(3).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(KernelPinPadLook.columnGap(side.value).dp)) {
                    row.forEach { key ->
                        if (key.isEmpty()) {
                            Spacer(Modifier.size(side))
                        } else {
                            PinKey(key, side, enabled, reduceMotion) { onKey(key) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Une touche vivante à CHAQUE frappe (#23090, iOS `KernelPinKey`) : elle s'enfonce et s'allume, un anneau s'en échappe,
 * puis elle rebondit. Le pavé défile : l'appui d'un toucher bref ne dure qu'une image, la frappe le prolonge.
 */
@Composable
private fun PinKey(key: String, side: Dp, enabled: Boolean, reduceMotion: Boolean, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val touched by interaction.collectIsPressedAsState()
    var taps by remember { mutableIntStateOf(0) }
    var held by remember { mutableStateOf(false) }
    val halo = remember { Animatable(1f) }
    val pressed = touched || held
    val scale by animateFloatAsState(
        KernelPinPadLook.keyScale(pressed, reduceMotion),
        if (pressed) MeeshyMotion.springFor(response = 0.18f, dampingFraction = 0.8f) else MeeshyMotion.springFor(response = 0.34f, dampingFraction = 0.5f),
        label = "kernel-key",
    )
    val glow by animateFloatAsState(KernelPinPadLook.keyGlow(pressed), label = "kernel-key-glow")
    LaunchedEffect(taps) {
        if (taps == 0) return@LaunchedEffect
        delay(KernelPinPadLook.TAP_HOLD_MS)
        held = false
    }
    LaunchedEffect(taps) {
        if (!KernelPinPadLook.showsHalo(taps, reduceMotion)) return@LaunchedEffect
        halo.snapTo(0f)
        halo.animateTo(1f, tween(KernelPinPadLook.HALO_MS, easing = LinearOutSlowInEasing))
    }
    val accent = padAccent()
    val isDelete = key == KernelPinEntry.DELETE
    val label = if (isDelete) stringResource(R.string.kernel_pin_delete) else key
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(side)
            .drawBehind {
                val alpha = KernelPinPadLook.haloAlpha(halo.value)
                if (alpha > 0f) drawCircle(accent, size.minDimension / 2 * KernelPinPadLook.haloScale(halo.value), alpha = alpha, style = Stroke(2.5.dp.toPx()))
            }
            .scale(scale)
            .background(MeeshyTheme.tokens.surfaceFill, CircleShape)
            .drawBehind { drawCircle(accent, alpha = glow.coerceIn(0f, 1f)) }
            .clickable(interactionSource = interaction, indication = null, enabled = enabled) {
                taps += 1
                held = true
                onClick()
            }
            .semantics { contentDescription = label },
    ) {
        if (isDelete) {
            Icon(MeeshyIcons.Backspace, contentDescription = null, tint = MeeshyTheme.tokens.textPrimary)
        } else {
            val digit = with(LocalDensity.current) { KernelPinPadLook.digitSize(side.value, fontScale).dp.toSp() }
            Text(text = key, fontSize = digit, fontWeight = FontWeight.Medium, color = MeeshyTheme.tokens.textPrimary)
        }
    }
}
