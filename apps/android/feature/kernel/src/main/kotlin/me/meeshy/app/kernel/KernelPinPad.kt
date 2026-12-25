package me.meeshy.app.kernel

import androidx.compose.animation.core.Animatable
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
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelPinEntry
import me.meeshy.core.kernel.screen.KernelPinPadLook
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.auth.MeeshyPasswordField
import me.meeshy.ui.component.auth.MeeshyPasswordRole
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val PAD_KEYS = listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", KernelPinEntry.DELETE)
private val DOT_SIZE = 14.dp
private val KEY_SIZE = 72.dp

/**
 * Le pavé de code du Kernel, miroir de `KernelPinPad` d'iOS (#23088, #23671) : les touches rebondissent, chaque point
 * rempli grossit, le DERNIER se remplit sous les yeux avant que le code parte ([KernelPinPadLook.LAST_DOT_BEAT_MS]),
 * et les points pleins ondulent tant que l'hôte vérifie le code puis déchiffre ce qu'il ouvre. Un code ne part
 * jamais d'un pavé quitté : le battement s'annule si l'écran part ou si l'app passe en arrière-plan.
 */
@Composable
internal fun KernelPinPad(
    title: String,
    onSubmit: (String) -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    warning: String? = null,
    isWorking: Boolean = false,
    rejection: Int = 0,
    minimumLength: Int = KernelPinEntry.PIN_LENGTH,
    allowsAlphanumeric: Boolean = true,
) {
    val reduceMotion = LocalReduceMotion.current
    val haptics = rememberMeeshyHaptics()
    val scope = rememberCoroutineScope()
    var entry by remember { mutableStateOf(KernelPinEntry()) }
    var alphanumeric by remember { mutableStateOf(false) }
    var beat by remember { mutableStateOf<Job?>(null) }
    val shake = remember { Animatable(0f) }
    val holding = beat != null || isWorking

    fun cancelBeat() {
        beat?.let {
            it.cancel()
            beat = null
            entry = KernelPinEntry()
        }
    }

    fun submitAfterTheLastDot(code: String) {
        beat?.cancel()
        beat = scope.launch {
            delay(KernelPinPadLook.LAST_DOT_BEAT_MS)
            beat = null
            onSubmit(code)
        }
    }

    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) cancelBeat() }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            beat?.cancel()
        }
    }
    LaunchedEffect(rejection) {
        if (rejection == 0) return@LaunchedEffect
        entry = KernelPinEntry()
        haptics.error()
        if (!reduceMotion) {
            listOf(12f, -10f, 6f, -3f, 0f).forEach { shake.animateTo(it, MeeshyMotion.springFast()) }
        }
    }

    Column(
        modifier = modifier
            .verticalScroll(rememberScrollState())
            .padding(horizontal = MeeshySpacing.xxl, vertical = MeeshySpacing.lg)
            .offset { IntOffset(shake.value.dp.roundToPx(), 0) },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
    ) {
        PinHeader(title, subtitle)
        if (alphanumeric) {
            MeeshyPasswordField(
                value = entry.code,
                onValueChange = { if (!holding) entry = KernelPinEntry(it) },
                placeholder = stringResource(R.string.kernel_pin_placeholder),
                role = MeeshyPasswordRole.Secret,
                enabled = !holding,
                onImeAction = { entry.submit(minimumLength).submitted?.let(::submitAfterTheLastDot) },
            )
        } else {
            PinDots(filledCount = entry.filledCount(holding), waves = KernelPinPadLook.waves(isWorking, reduceMotion), isWorking = isWorking)
        }
        PinWarning(warning)
        if (alphanumeric) {
            MeeshyButton(
                title = stringResource(R.string.kernel_pin_submit),
                onClick = { entry.submit(minimumLength).submitted?.let(::submitAfterTheLastDot) },
                width = MeeshyButtonWidth.Fill,
                isPending = isWorking,
                enabled = !holding,
                disabledReason = if (entry.code.length < minimumLength) stringResource(R.string.kernel_pin_tooShort) else null,
            )
        } else {
            PinKeys(enabled = !holding, reduceMotion = reduceMotion) { key ->
                haptics.light()
                val tap = entry.tap(key, minimumLength)
                entry = tap.entry
                tap.submitted?.let(::submitAfterTheLastDot)
            }
        }
        if (allowsAlphanumeric) {
            TextButton(
                enabled = !holding,
                onClick = {
                    entry = KernelPinEntry()
                    alphanumeric = !alphanumeric
                },
            ) {
                Text(
                    text = stringResource(if (alphanumeric) R.string.kernel_pin_useDigits else R.string.kernel_pin_useAlphanumeric),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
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
    val accent = MeeshyPalette.Indigo500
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

@Composable
private fun PinKeys(enabled: Boolean, reduceMotion: Boolean, onKey: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus), horizontalAlignment = Alignment.CenterHorizontally) {
        PAD_KEYS.chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.lg)) {
                row.forEach { key ->
                    if (key.isEmpty()) {
                        Spacer(Modifier.size(KEY_SIZE))
                    } else {
                        PinKey(key, enabled, reduceMotion) { onKey(key) }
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
private fun PinKey(key: String, enabled: Boolean, reduceMotion: Boolean, onClick: () -> Unit) {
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
    val accent = MeeshyPalette.Indigo500
    val isDelete = key == KernelPinEntry.DELETE
    val label = if (isDelete) stringResource(R.string.kernel_pin_delete) else key
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(KEY_SIZE)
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
            Text(text = key, style = MaterialTheme.typography.headlineMedium, color = MeeshyTheme.tokens.textPrimary)
        }
    }
}
