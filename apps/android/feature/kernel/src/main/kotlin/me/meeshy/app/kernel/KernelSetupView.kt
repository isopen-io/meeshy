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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelCodeRejection
import me.meeshy.core.kernel.screen.KernelCodeRule
import me.meeshy.core.kernel.screen.KernelConfirmLaw
import me.meeshy.core.kernel.screen.KernelSetupStep
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelSetupAssistant
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * L'assistant de création du Kernel, miroir resserré de `KernelSetupView` d'iOS : l'accueil et ses trois promesses,
 * le code puis sa confirmation, le consentement « personne ne peut récupérer mon code », puis la création. L'état et la
 * création vivent dans [assistant], tenu par le ViewModel (#23918) : cette vue peut partir et revenir sans rien perdre.
 */
@Composable
internal fun KernelSetup(assistant: KernelSetupAssistant, onCreate: suspend (String) -> KernelCreateOutcome, onClose: () -> Unit) {
    val flow by assistant.flow.collectAsStateWithLifecycle()
    LaunchedEffect(flow.step) {
        assistant.startCreation(onCreate)
        if (flow.step == KernelSetupStep.Ready) assistant.finish()
    }
    when (flow.step) {
        KernelSetupStep.Welcome, KernelSetupStep.CodeKind -> SetupWelcome(
            onStart = { assistant.update { it.start().chooseKind(KernelCodeKind.DIGITS).continueFromKind() } },
            onClose = onClose,
        )
        KernelSetupStep.CreateCode -> SetupCreateCode(assistant)
        KernelSetupStep.ConfirmCode -> SetupConfirmCode(flow.mismatch, assistant)
        KernelSetupStep.Consent, KernelSetupStep.Categories, KernelSetupStep.Interrupted -> {
            val failed = flow.step == KernelSetupStep.Interrupted
            SetupConsent(
                failed = failed,
                onConfirm = { assistant.update { if (failed) it.retry() else it.accept(true).acceptConsent().skipCategories() } },
                onRestart = { assistant.update { it.restart() } },
            )
        }
        else -> KernelLoading(stringResource(R.string.kernel_setup_creating))
    }
}

@Composable
private fun SetupCreateCode(assistant: KernelSetupAssistant) {
    var refusal by remember { mutableStateOf<KernelCodeRejection?>(null) }
    var refusals by remember { mutableIntStateOf(0) }
    KernelPinPad(
        title = stringResource(R.string.kernel_setup_code_title),
        subtitle = stringResource(R.string.kernel_setup_code_digitsHint),
        warning = refusal?.let { rejectionLine(it) },
        rejection = refusals,
        allowsAlphanumeric = false,
        modifier = Modifier.fillMaxSize(),
        onSubmit = { code ->
            refusal = KernelCodeRule.rejection(code)
            if (refusal == null) assistant.update { it.typed(code).submitCode(emptyList()) } else refusals += 1
        },
    )
}

@Composable
private fun SetupConfirmCode(mismatch: Boolean, assistant: KernelSetupAssistant) {
    var refusals by remember { mutableIntStateOf(0) }
    KernelPinPad(
        title = stringResource(R.string.kernel_setup_confirm_title),
        subtitle = stringResource(R.string.kernel_setup_confirm_hint),
        warning = if (mismatch) stringResource(R.string.kernel_setup_mismatch) else null,
        rejection = refusals,
        allowsAlphanumeric = false,
        modifier = Modifier.fillMaxSize(),
        onSubmit = { code ->
            assistant.update { it.confirm(code) }
            if (assistant.flow.value.mismatch) refusals += 1
        },
    )
}

@Composable
internal fun rejectionLine(reason: KernelCodeRejection): String = stringResource(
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
