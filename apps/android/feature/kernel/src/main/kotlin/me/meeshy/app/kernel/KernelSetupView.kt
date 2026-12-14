package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelCodeRejection
import me.meeshy.core.kernel.screen.KernelConfirmLaw
import me.meeshy.core.kernel.screen.KernelNewCodeFlow
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Les étapes de la création (N0 → N2d), dans l'ordre où elles se suivent. */
private enum class SetupStep { WELCOME, CODE, CONSENT, CREATING }

/**
 * L'assistant de création du Kernel, miroir resserré de `KernelSetupView` d'iOS : l'accueil et ses trois promesses,
 * le code puis sa confirmation ([KernelNewCodeFlow]), le consentement « personne ne peut récupérer mon code », puis la
 * création. Rien n'est créé avant la dernière étape ; le code ne vit qu'en mémoire de composition, jamais sur le disque.
 */
@Composable
internal fun KernelSetup(onCreate: suspend (String) -> KernelCreateOutcome, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var step by remember { mutableStateOf(SetupStep.WELCOME) }
    var flow by remember { mutableStateOf(KernelNewCodeFlow()) }
    var confirming by remember { mutableStateOf(false) }
    var rejection by remember { mutableStateOf<KernelCodeRejection?>(null) }
    var rejections by remember { mutableStateOf(0) }
    var chosen by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }

    when (step) {
        SetupStep.WELCOME -> SetupWelcome(onStart = { step = SetupStep.CODE }, onClose = onClose)
        SetupStep.CODE -> KernelPinPad(
            title = stringResource(if (confirming) R.string.kernel_setup_confirm_title else R.string.kernel_setup_code_title),
            subtitle = stringResource(if (confirming) R.string.kernel_setup_confirm_hint else R.string.kernel_setup_code_digitsHint),
            warning = rejection?.let { rejectionLine(it) },
            rejection = rejections,
            modifier = Modifier.fillMaxSize(),
            onSubmit = { code ->
                val received = flow.receive(code)
                flow = received.flow
                when (val next = received.step) {
                    KernelNewCodeFlow.Step.Confirm -> {
                        rejection = null
                        confirming = true
                    }
                    is KernelNewCodeFlow.Step.Rejected -> {
                        rejection = next.reason
                        confirming = next.reason != KernelCodeRejection.MISMATCH && confirming
                        rejections += 1
                    }
                    is KernelNewCodeFlow.Step.Save -> {
                        chosen = next.code
                        rejection = null
                        step = SetupStep.CONSENT
                    }
                }
            },
        )
        SetupStep.CONSENT -> SetupConsent(
            failed = failed,
            onConfirm = {
                if (step != SetupStep.CONSENT) return@SetupConsent
                val code = chosen ?: return@SetupConsent
                step = SetupStep.CREATING
                scope.launch {
                    val outcome = onCreate(code)
                    if (outcome == KernelCreateOutcome.FAILED) {
                        failed = true
                        step = SetupStep.CONSENT
                    } else {
                        chosen = null
                    }
                }
            },
            onRestart = {
                chosen = null
                flow = KernelNewCodeFlow()
                confirming = false
                failed = false
                step = SetupStep.CODE
            },
        )
        SetupStep.CREATING -> KernelLoading(stringResource(R.string.kernel_setup_creating))
    }
}

@Composable
private fun rejectionLine(reason: KernelCodeRejection): String = stringResource(
    when (reason) {
        KernelCodeRejection.TOO_SHORT -> R.string.kernel_code_tooShort
        KernelCodeRejection.REPEATED -> R.string.kernel_code_repeated
        KernelCodeRejection.SEQUENCE -> R.string.kernel_code_sequence
        KernelCodeRejection.DATE -> R.string.kernel_code_date
        KernelCodeRejection.MISMATCH -> R.string.kernel_setup_mismatch
    },
)

@Composable
private fun SetupWelcome(onStart: () -> Unit, onClose: () -> Unit) {
    SetupColumn {
        Icon(MeeshyIcons.LockFilled, contentDescription = null, tint = MeeshyPalette.Indigo500, modifier = Modifier.size(56.dp))
        SetupTitle(stringResource(R.string.kernel_setup_welcome_title))
        SetupBody(stringResource(R.string.kernel_setup_welcome_body))
        Promise(MeeshyIcons.Lock, stringResource(R.string.kernel_setup_promise_device), stringResource(R.string.kernel_setup_promise_device_detail))
        Promise(MeeshyIcons.LockOpen, stringResource(R.string.kernel_setup_promise_key), stringResource(R.string.kernel_setup_promise_key_detail))
        Promise(MeeshyIcons.Warning, stringResource(R.string.kernel_setup_promise_attempts), stringResource(R.string.kernel_setup_promise_attempts_detail))
        MeeshyButton(title = stringResource(R.string.kernel_setup_createMine), onClick = onStart, width = MeeshyButtonWidth.Fill)
        MeeshyButton(title = stringResource(R.string.kernel_setup_close), onClick = onClose, kind = MeeshyButtonKind.Text, width = MeeshyButtonWidth.Fill)
    }
}

@Composable
internal fun SetupConsent(failed: Boolean, onConfirm: () -> Unit, onRestart: () -> Unit) {
    var understood by remember { mutableStateOf(false) }
    var submitted by remember { mutableStateOf(false) }
    val mayCreate = KernelConfirmLaw.mayCreate(understood, submitted)
    SetupColumn {
        SetupTitle(stringResource(R.string.kernel_setup_consent_title))
        Promise(MeeshyIcons.Warning, stringResource(R.string.kernel_setup_forgot_title), stringResource(R.string.kernel_setup_forgot_detail))
        SetupBody(stringResource(R.string.kernel_setup_info_consent))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            modifier = Modifier
                .fillMaxWidth()
                .toggleable(value = understood, role = Role.Checkbox, onValueChange = { understood = it })
                .padding(vertical = MeeshySpacing.sm),
        ) {
            Icon(
                if (understood) MeeshyIcons.CheckBoxChecked else MeeshyIcons.CheckBoxBlank,
                contentDescription = null,
                tint = if (understood) MeeshyPalette.Indigo500 else MeeshyTheme.tokens.textMuted,
            )
            Text(text = stringResource(R.string.kernel_setup_noRecovery), style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textPrimary)
        }
        if (failed) {
            SetupBody(stringResource(R.string.kernel_setup_interrupted_title), color = MeeshyPalette.Error)
            SetupBody(stringResource(R.string.kernel_setup_interrupted_body))
        }
        MeeshyButton(
            title = stringResource(if (failed) R.string.kernel_setup_retry else R.string.kernel_setup_continue),
            onClick = {
                if (KernelConfirmLaw.mayCreate(understood, submitted)) {
                    submitted = true
                    onConfirm()
                }
            },
            width = MeeshyButtonWidth.Fill,
            enabled = mayCreate,
            disabledReason = if (understood) null else stringResource(R.string.kernel_setup_consent_required),
        )
        MeeshyButton(title = stringResource(R.string.kernel_setup_restart), onClick = onRestart, kind = MeeshyButtonKind.Text, width = MeeshyButtonWidth.Fill)
    }
}

@Composable
private fun Promise(icon: ImageVector, title: String, detail: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md), modifier = Modifier.fillMaxWidth()) {
        Icon(icon, contentDescription = null, tint = MeeshyPalette.Indigo500)
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
            Text(text = title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary)
            Text(text = detail, style = MaterialTheme.typography.bodySmall, color = MeeshyTheme.tokens.textSecondary)
        }
    }
}

@Composable
private fun SetupColumn(content: @Composable () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(MeeshySpacing.xxl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
    ) { content() }
}

@Composable
private fun SetupTitle(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.headlineSmall,
        fontWeight = FontWeight.Bold,
        color = MeeshyTheme.tokens.textPrimary,
        textAlign = TextAlign.Center,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun SetupBody(text: String, color: androidx.compose.ui.graphics.Color = MeeshyTheme.tokens.textSecondary) {
    Text(text = text, style = MaterialTheme.typography.bodyMedium, color = color, textAlign = TextAlign.Center)
}
