package me.meeshy.app.kernel

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.LongState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.KernelAttemptPolicy
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelConfirmLaw
import me.meeshy.core.kernel.screen.KernelCreatedNotice
import me.meeshy.core.kernel.screen.KernelDuration
import me.meeshy.core.kernel.screen.KernelRemaining
import me.meeshy.core.kernel.screen.KernelUnlockLaw
import me.meeshy.core.kernel.screen.KernelUnlockWarning
import me.meeshy.core.kernel.screen.KernelVaultDoorLayout
import me.meeshy.core.kernel.screen.KernelWait
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelDestroyCause
import me.meeshy.core.kernel.vault.KernelDoorState
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.core.kernel.vault.KernelVaultDoor
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.auth.MeeshyPasswordField
import me.meeshy.ui.component.auth.MeeshyPasswordRole
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyField
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val GATE_GLYPH = 48.dp
private const val HOUR_MS = 3_600_000L
private const val TICK_MS = 1_000L

/** La place d'un avertissement sous la phrase, tenue même vide : au premier refus les touches ne bougent pas (#26179). */
private const val RESERVED_LINE = "\u00A0"

/** Un code tapé, et si l'avertissement du dernier essai vient d'être accepté pour lui (#26547). */
internal class KernelCodeTry(val code: String, val lastTryAccepted: Boolean)

/**
 * N3 + N5, miroir de `KernelUnlockView` d'iOS : le pavé, les essais restants, et l'écran rouge avant l'essai qui
 * détruirait le Kernel. Les essais restants se lisent sur la réponse du dernier échec tant que l'hôte n'a pas relu
 * d'état ([KernelUnlockLaw.lockLine]). Un code retenu parce qu'il serait le dernier ([KernelUnlockOutcome.LastTry]) n'est pas
 * un code refusé : l'avertissement paraît, et le code se retape.
 * [codeKind] : la forme servie est celle du code du COFFRE ; un dossier à code propre s'ouvre sur les touches (#22929).
 * Une ouverture déjà en cours ferme le pavé jusqu'à l'heure que le serveur a dite, lue sur [now] (#26664).
 * [kept] : le code d'un genre gardé à part (#26896), jamais avec [category].
 * [detail] : pourquoi ce code se demande, tant qu'il n'y a rien de plus pressé à dire.
 */
@Composable
internal fun KernelUnlockGate(
    info: KernelLockInfo,
    statusReads: Int,
    isWorking: Boolean,
    createdWhileLeaving: Boolean,
    creationUnconfirmed: Boolean,
    onUnlock: suspend (KernelCodeTry) -> KernelUnlockOutcome?,
    onCancel: () -> Unit,
    door: KernelDoorState = KernelDoorState(),
    category: KernelCategory? = null,
    padModifier: Modifier = Modifier.fillMaxSize(),
    codeKind: KernelCodeKind? = null,
    onShown: suspend () -> Unit = {},
    now: () -> Long = System::currentTimeMillis,
    kept: KernelSeparateFolder? = null,
    detail: String? = null,
) {
    val scope = rememberCoroutineScope()
    var rejection by remember { mutableStateOf(0) }
    var warning by remember { mutableStateOf<KernelUnlockWarning?>(null) }
    var lastFailure by remember { mutableStateOf<KernelLockInfo?>(null) }
    var submitting by remember { mutableStateOf(false) }
    LaunchedEffect(statusReads) { lastFailure = null }
    LaunchedEffect(statusReads) { onShown() }

    val line = KernelUnlockLaw.lockLine(info, lastFailure)
    // Un accord ne vaut que pour l'avertissement qui l'a demandé : les essais remis à zéro ailleurs l'effacent.
    var confirmedLastChance by remember(line.nextFailureDestroys) { mutableStateOf(false) }
    if (KernelUnlockLaw.showsFinalWarning(line, confirmedLastChance)) {
        KernelFinalWarning(onContinue = { confirmedLastChance = true }, onCancel = onCancel)
        return
    }
    val wait = (warning as? KernelUnlockWarning.Wait)?.let { waitedOut(it, now, onElapsed = { warning = null }) }
    // Une porte laissée ouverte par l'ouverture précédente ne se montre pas au-dessus d'un nouveau code à saisir.
    var hasSubmitted by remember { mutableStateOf(false) }
    val fontScale = LocalDensity.current.fontScale
    BoxWithConstraints {
        val side = KernelVaultDoorLayout.side(maxHeight.value, fontScale)?.dp
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            if (side != null) UnlockDoor(if (hasSubmitted) door.above(category, kept) else KernelVaultDoor.Closed, side, rejection)
            KernelPinPad(
                title = when {
                    category != null -> stringResource(R.string.kernel_unlock_category, categoryTitle(category))
                    kept != null -> stringResource(R.string.kernel_unlock_category, stringResource(kept.title))
                    else -> stringResource(R.string.kernel_unlock_prompt)
                },
                subtitle = remainingLine(KernelUnlockLaw.remaining(line))
                    ?: createdLine(KernelUnlockLaw.createdNotice(createdWhileLeaving, creationUnconfirmed))
                    ?: detail
                    ?: RESERVED_LINE,
                warning = warning?.let { warningLine(it, wait) },
                isWorking = submitting || isWorking,
                rejection = rejection,
                modifier = padModifier,
                kind = codeKind.takeIf { category == null && kept == null },
                closed = wait != null,
                onSubmit = { code, _ ->
                    submitting = true
                    hasSubmitted = true
                    val attempt = KernelCodeTry(code, lastTryAccepted = confirmedLastChance)
                    scope.launch {
                        try {
                            val outcome = onUnlock(attempt) ?: return@launch
                            if (outcome == KernelUnlockOutcome.Opened) return@launch
                            if (outcome == KernelUnlockOutcome.LastTry) return@launch run { warning = null }
                            KernelUnlockLaw.warning(outcome)?.let { warning = it }
                            KernelUnlockLaw.failure(outcome)?.let { lastFailure = it }
                            rejection += 1
                        } finally {
                            submitting = false
                        }
                    }
                },
            )
        }
    }
}

@Composable
private fun UnlockDoor(door: KernelVaultDoor, side: Dp, rejection: Int) =
    KernelVaultDoorView(door = door, side = side, rejection = rejection, modifier = Modifier.padding(top = side * KernelVaultDoorLayout.OVERHANG))

/** L'attente qu'annonce [wait], recomposée quand son texte change ; [onElapsed] part à l'heure dite. */
@Composable
private fun waitedOut(wait: KernelUnlockWarning.Wait, now: () -> Long, onElapsed: () -> Unit): KernelWait {
    val left = timeLeftMs(wait.untilEpochMs, now, onElapsed)
    val announced by remember(left) { derivedStateOf { KernelUnlockLaw.wait(left.longValue) } }
    return announced
}

/** Ce qui reste avant [untilEpochMs], relu chaque seconde sur [now] ; [onElapsed] part une fois l'heure venue. */
@Composable
private fun timeLeftMs(untilEpochMs: Long, now: () -> Long, onElapsed: () -> Unit): LongState {
    val clock by rememberUpdatedState(now)
    val elapsed by rememberUpdatedState(onElapsed)
    val left = remember(untilEpochMs) { mutableLongStateOf(KernelUnlockLaw.pauseLeftMs(untilEpochMs, clock())) }
    LaunchedEffect(untilEpochMs) {
        while (left.longValue > 0) {
            delay(TICK_MS)
            left.longValue = KernelUnlockLaw.pauseLeftMs(untilEpochMs, clock())
        }
        elapsed()
    }
    return left
}

@Composable
private fun remainingLine(remaining: KernelRemaining?): String? = when (remaining) {
    null -> null
    is KernelRemaining.BeforeDestroy -> pluralStringResource(R.plurals.kernel_unlock_beforeDestroy, remaining.attempts, remaining.attempts)
    is KernelRemaining.BeforePause -> pluralStringResource(R.plurals.kernel_unlock_beforePause, remaining.attempts, remaining.attempts, pauseLabel(remaining.pauseMs))
}

@Composable
private fun createdLine(notice: KernelCreatedNotice?): String? = when (notice) {
    null -> null
    KernelCreatedNotice.UNCONFIRMED -> stringResource(R.string.kernel_created_unconfirmed)
    KernelCreatedNotice.LOCKED -> stringResource(R.string.kernel_created_locked)
}

@Composable
private fun warningLine(warning: KernelUnlockWarning, wait: KernelWait?): String = when (warning) {
    KernelUnlockWarning.Wrong -> stringResource(R.string.kernel_unlock_wrong)
    is KernelUnlockWarning.Problem -> problemLine(warning.problem)
    is KernelUnlockWarning.Wait -> stringResource(
        if (warning.interrupted) R.string.kernel_error_interrupted_wait else R.string.kernel_error_attemptPending,
        wait?.let { waitLabel(it) }.orEmpty(),
    )
}

/** « 2 minutes », « 3 heures », dans la langue de l'app. */
@Composable
private fun waitLabel(wait: KernelWait): String {
    val unit = if (wait.inHours) MeasureUnit.HOUR else MeasureUnit.MINUTE
    return MeasureFormat.getInstance(LocalConfiguration.current.locales[0], MeasureFormat.FormatWidth.WIDE).format(Measure(wait.amount, unit))
}

/** La durée d'une pause, dans les mots de l'assistant : 1 h, 12 h, 48 h. */
@Composable
internal fun pauseLabel(pauseMs: Long): String = when (pauseMs / HOUR_MS) {
    1L -> stringResource(R.string.kernel_setup_pause1h)
    12L -> stringResource(R.string.kernel_setup_pause12h)
    48L -> stringResource(R.string.kernel_setup_pause48h)
    else -> KernelDuration.label(pauseMs)
}

@Composable
internal fun problemLine(problem: KernelProblem): String = stringResource(problemRes(problem))

@StringRes
internal fun problemRes(problem: KernelProblem): Int = when (problem) {
    KernelProblem.UNAVAILABLE -> R.string.kernel_error_unavailable
    KernelProblem.LOCKED -> R.string.kernel_error_locked
    KernelProblem.PASSWORD -> R.string.kernel_error_password
    KernelProblem.PASSWORD_NOT_SET -> R.string.kernel_error_password_not_set
    KernelProblem.TOO_MANY_ATTEMPTS -> R.string.kernel_error_too_many_attempts
    KernelProblem.TOO_MANY_CODE_CHANGES -> R.string.kernel_error_codeChanges
    KernelProblem.CATEGORY_CLOSED -> R.string.kernel_error_categoryClosed
    KernelProblem.CODE_NOT_PROVEN -> R.string.kernel_error_codeNotProven
    KernelProblem.DESTROYED -> R.string.kernel_error_destroyed
    KernelProblem.INTERRUPTED -> R.string.kernel_error_interrupted
    KernelProblem.OPENING_IN_PROGRESS -> R.string.kernel_error_in_progress
    KernelProblem.NOT_RESPONDING -> me.meeshy.ui.R.string.bubble_failed_kernel_server_unavailable
    KernelProblem.FULL -> R.string.kernel_error_full
    KernelProblem.APART_NOT_EMPTIED -> R.string.kernel_kept_apartNotEmptied
    KernelProblem.FOLDER_NOT_RECOVERABLE -> R.string.kernel_forgot_unavailable
    KernelProblem.GENERIC -> R.string.kernel_error_generic
}

@Composable
internal fun categoryTitle(category: KernelCategory): String = stringResource(categoryTitleRes(category))

@StringRes
internal fun categoryTitleRes(category: KernelCategory): Int = when (category) {
    KernelCategory.IMAGE -> R.string.kernel_category_image
    KernelCategory.VIDEO -> R.string.kernel_category_video
    KernelCategory.DOCUMENT -> R.string.kernel_category_document
    KernelCategory.AUDIO -> R.string.kernel_category_audio
}

/** N5 — l'écran plein, rouge sombre, avant l'essai qui détruirait le Kernel. */
@Composable
internal fun KernelFinalWarning(onContinue: () -> Unit, onCancel: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MeeshyPalette.ErrorDark)
            .verticalScroll(rememberScrollState())
            .padding(MeeshySpacing.xxxl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg, Alignment.CenterVertically),
    ) {
        Icon(MeeshyIcons.WarningFilled, contentDescription = null, tint = Color.White, modifier = Modifier.size(GATE_GLYPH))
        Text(
            text = stringResource(R.string.kernel_final_title),
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            color = Color.White,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            text = stringResource(R.string.kernel_final_body),
            style = MaterialTheme.typography.bodyLarge,
            color = Color.White.copy(alpha = 0.9f),
            textAlign = TextAlign.Center,
        )
        MeeshyButton(
            title = stringResource(R.string.kernel_final_continue),
            onClick = onContinue,
            kind = MeeshyButtonKind.Glass,
            width = MeeshyButtonWidth.Fill,
        )
        MeeshyButton(
            title = stringResource(R.string.kernel_final_cancel),
            onClick = onCancel,
            kind = MeeshyButtonKind.Text,
            width = MeeshyButtonWidth.Fill,
            tint = Color.White,
        )
    }
}

/**
 * N4 — la pause imposée : un compte à rebours, puis le pavé revient, même hors ligne (#24443). L'échéance se juge sur
 * [now], l'horloge du coffre, celle-là même qui rejuge la phase quand [onElapsed] part. Effacer n'y paraît qu'aux
 * échecs où le courriel le propose aussi (#26091).
 */
@Composable
internal fun KernelLockout(
    untilEpochMs: Long,
    failures: Int,
    now: () -> Long,
    onElapsed: () -> Unit,
    onDestroyRequest: () -> Unit,
    interrupted: Boolean = false,
) {
    val left = timeLeftMs(untilEpochMs, now, onElapsed)
    val until = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(untilEpochMs))
    val untilLabel = stringResource(R.string.kernel_pause_until) + " " + until
    GateColumn {
        Icon(MeeshyIcons.Hourglass, contentDescription = null, tint = MeeshyTheme.tokens.textSecondary, modifier = Modifier.size(GATE_GLYPH))
        GateTitle(stringResource(R.string.kernel_pause_title))
        GateBody(if (interrupted) stringResource(R.string.kernel_pause_interrupted) else stringResource(R.string.kernel_pause_body, failures))
        Text(
            text = KernelDuration.label(left.longValue),
            style = MaterialTheme.typography.displaySmall,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.semantics { contentDescription = untilLabel },
        )
        if (KernelAttemptPolicy.offersDestroy(failures)) {
            MeeshyButton(
                title = stringResource(R.string.kernel_pause_notMe),
                onClick = onDestroyRequest,
                kind = MeeshyButtonKind.Danger,
                width = MeeshyButtonWidth.Fill,
            )
        }
    }
}

/** N6 — le Kernel détruit, et le chemin pour en recréer un vide. Une raison inconnue ne dit que la date. */
@Composable
internal fun KernelDestroyed(atEpochMs: Long?, cause: KernelDestroyCause, onRecreate: () -> Unit) {
    GateColumn {
        Icon(MeeshyIcons.DeleteForever, contentDescription = null, tint = MeeshyPalette.Error, modifier = Modifier.size(GATE_GLYPH))
        GateTitle(stringResource(R.string.kernel_destroyed_title))
        if (atEpochMs != null) {
            val at = DateFormat.getDateTimeInstance(DateFormat.LONG, DateFormat.SHORT).format(Date(atEpochMs))
            GateBody(
                when (cause) {
                    KernelDestroyCause.FAILURES -> stringResource(R.string.kernel_destroyed_failures, at, KernelAttemptPolicy.DESTROY_AT)
                    KernelDestroyCause.REQUEST -> stringResource(R.string.kernel_destroyed_request, at)
                    KernelDestroyCause.UNKNOWN -> stringResource(R.string.kernel_destroyed_unknown, at)
                },
            )
        }
        MeeshyButton(title = stringResource(R.string.kernel_destroyed_recreate), onClick = onRecreate, width = MeeshyButtonWidth.Fill)
    }
}

/**
 * N14 — détruire : le mot tapé est vérifié ici, le mot de passe du compte par la passerelle. Le retour système referme
 * la confirmation (la feuille d'iOS) ; pendant l'envoi, il est intercepté sans effet. Un compte sans mot de passe est
 * mené à en créer un (#26091) : [accountHasPassword] se lit à l'ouverture, puis au retour devant — la feuille de création
 * se pose au-dessus de cet écran, qui reste composé. `null` : inconnu, l'écran demande le mot de passe et la passerelle
 * tranche.
 */
@Composable
internal fun KernelDestroyConfirm(
    isWorking: Boolean,
    problem: KernelProblem?,
    onDestroy: suspend (String) -> Boolean,
    onCreatePassword: () -> Unit,
    onClose: () -> Unit,
    accountHasPassword: suspend () -> Boolean? = { null },
) {
    val scope = rememberCoroutineScope()
    val expected = stringResource(R.string.kernel_destroy_word)
    var word by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var failed by remember { mutableStateOf(false) }
    var submitting by remember { mutableStateOf(false) }
    var hasPassword by remember { mutableStateOf<Boolean?>(null) }
    val inFront = LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(inFront) {
        if (inFront || hasPassword == null) accountHasPassword()?.let { hasPassword = it }
    }
    val refusedWithout = failed && problem == KernelProblem.PASSWORD_NOT_SET
    val mayDestroy = KernelConfirmLaw.mayDestroy(word, expected, password, submitting || isWorking)
    BackHandler { if (!submitting && !isWorking) onClose() }
    if (hasPassword == false || (hasPassword == null && refusedWithout)) {
        GateColumn {
            GateTitle(stringResource(R.string.kernel_destroy_title))
            GateBody(problemLine(KernelProblem.PASSWORD_NOT_SET))
            MeeshyButton(title = stringResource(R.string.kernel_destroy_create_password), onClick = onCreatePassword, width = MeeshyButtonWidth.Fill)
            MeeshyButton(title = stringResource(R.string.kernel_close), onClick = onClose, kind = MeeshyButtonKind.Text, width = MeeshyButtonWidth.Fill)
        }
        return
    }
    GateColumn {
        GateTitle(stringResource(R.string.kernel_destroy_title))
        GateBody(stringResource(R.string.kernel_destroy_body))
        MeeshyField(
            label = stringResource(R.string.kernel_destroy_type, expected),
            text = word,
            onChange = { word = it.uppercase() },
        )
        MeeshyPasswordField(
            value = password,
            onValueChange = { password = it },
            placeholder = stringResource(R.string.kernel_destroy_password),
            role = MeeshyPasswordRole.Current,
        )
        if (failed && !refusedWithout) GateBody(problemLine(problem ?: KernelProblem.GENERIC), color = MeeshyPalette.Error)
        MeeshyButton(
            title = stringResource(R.string.kernel_destroy_confirm),
            onClick = {
                if (KernelConfirmLaw.mayDestroy(word, expected, password, submitting || isWorking)) {
                    submitting = true
                    scope.launch {
                        try {
                            if (onDestroy(password)) {
                                onClose()
                            } else {
                                hasPassword = null
                                failed = true
                            }
                        } finally {
                            submitting = false
                        }
                    }
                }
            },
            kind = MeeshyButtonKind.Danger,
            width = MeeshyButtonWidth.Fill,
            isPending = isWorking || submitting,
            enabled = mayDestroy,
            disabledReason = if (mayDestroy || submitting || isWorking) null else stringResource(R.string.kernel_destroy_incomplete),
        )
        MeeshyButton(title = stringResource(R.string.kernel_close), onClick = onClose, kind = MeeshyButtonKind.Text, width = MeeshyButtonWidth.Fill)
    }
}

/** Un message plein écran : le Kernel indisponible sur cet appareil, ou une lecture d'état ratée. */
@Composable
internal fun KernelMessage(message: String, onRetry: (() -> Unit)? = null) {
    GateColumn {
        Icon(MeeshyIcons.Lock, contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(GATE_GLYPH))
        GateBody(message)
        if (onRetry != null) {
            MeeshyButton(title = stringResource(R.string.kernel_retry), onClick = onRetry, kind = MeeshyButtonKind.Outline)
        }
    }
}

@Composable
private fun GateColumn(content: @Composable () -> Unit) {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            modifier = Modifier.verticalScroll(rememberScrollState()).padding(MeeshySpacing.xxl),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
        ) { content() }
    }
}

@Composable
private fun GateTitle(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.titleLarge,
        fontWeight = FontWeight.SemiBold,
        color = MeeshyTheme.tokens.textPrimary,
        textAlign = TextAlign.Center,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun GateBody(text: String, color: Color = MeeshyTheme.tokens.textSecondary) {
    Text(text = text, style = MaterialTheme.typography.bodyLarge, color = color, textAlign = TextAlign.Center)
}
