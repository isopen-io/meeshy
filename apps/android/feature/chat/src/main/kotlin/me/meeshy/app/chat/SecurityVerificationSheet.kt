package me.meeshy.app.chat

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.e2ee.PeerVerificationStanding
import me.meeshy.sdk.model.e2ee.SafetyNumber
import me.meeshy.sdk.model.e2ee.SafetyNumberLoad
import me.meeshy.sdk.model.e2ee.SafetyNumberScanNotice
import me.meeshy.sdk.model.e2ee.SafetyNumberScreen
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyCodeCard
import me.meeshy.ui.component.kit.MeeshyCodeCardStyle
import me.meeshy.ui.component.kit.MeeshyCodeCardTilt
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.component.qr.QrScannerSheet
import me.meeshy.ui.component.qr.QrScannerTexts
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val GROUPS_PER_ROW = 4

/**
 * Le numéro de sécurité d'un contact (#12520, #24451), comme `SecurityVerificationView` (iOS) : pour chaque appareil du
 * contact avec lequel ce téléphone a une session, le QR et les 12 groupes de 5 chiffres calculés sur la clé du coffre,
 * et « Lire son code », qui compare le QR de l'autre écran. Rien n'est dit vérifié sans un code lu qui correspond.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SecurityVerificationSheet(
    peerUserId: String,
    conversationName: String,
    onDismiss: () -> Unit,
    viewModel: SafetyNumberVerificationViewModel = hiltViewModel(),
) {
    val screen by viewModel.screen.collectAsStateWithLifecycle()
    var isReading by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(peerUserId) { viewModel.follow(peerUserId) }
    LaunchedEffect(screen.notice) { if (screen.notice?.endsReading == true) isReading = false }

    MeeshyModalSheet(onDismissRequest = onDismiss, containerColor = MeeshyTheme.tokens.backgroundPrimary) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MeeshySpacing.lg)
                .padding(bottom = MeeshySpacing.xxl)
                .testTag("security.verify"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            SheetHeader(stringResource(R.string.security_verify_safety_number_label), onDismiss)
            SafetyNumberBody(screen, conversationName, onRead = { isReading = true })
        }
    }
    if (isReading) {
        QrScannerSheet(
            texts = safetyNumberScannerTexts(),
            isPaused = !screen.acceptsScan,
            onRead = viewModel::scanned,
            onDismiss = { isReading = false },
        )
    }
    screen.notice?.let { SafetyNumberNoticeDialog(it, onRead = viewModel::dismissNotice) }
}

@Composable
private fun SafetyNumberBody(screen: SafetyNumberScreen, conversationName: String, onRead: () -> Unit) {
    when (screen.load) {
        SafetyNumberLoad.LOADING -> Unit
        SafetyNumberLoad.UNAVAILABLE -> SafetyNumberUnavailable()
        SafetyNumberLoad.LOADED -> {
            Text(
                stringResource(R.string.security_verify_description, conversationName),
                style = MaterialTheme.typography.bodyMedium,
                color = MeeshyTheme.tokens.textSecondary,
                textAlign = TextAlign.Center,
            )
            StandingBadge(screen.standing)
            screen.numbers.forEach { SafetyNumberCard(it, namesDevice = screen.namesDevices) }
            MeeshyButton(
                title = stringResource(R.string.security_verify_scan),
                onClick = onRead,
                icon = MeeshyIcons.QrCode,
                width = MeeshyButtonWidth.Fill,
                modifier = Modifier.testTag("security.verify.scan"),
            )
        }
    }
}

@Composable
private fun SafetyNumberUnavailable() {
    Icon(MeeshyIcons.Hourglass, contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(40.dp))
    Text(
        stringResource(R.string.security_verify_unavailable_title),
        style = MaterialTheme.typography.titleSmall,
        color = MeeshyTheme.tokens.textSecondary,
        modifier = Modifier.semantics { heading() }.testTag("security.verify.unavailable"),
    )
    Text(
        stringResource(R.string.security_verify_unavailable_description),
        style = MaterialTheme.typography.bodySmall,
        color = MeeshyTheme.tokens.textMuted,
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun StandingBadge(standing: PeerVerificationStanding) {
    val label = standing.labelRes() ?: return
    val tint = standing.tint()
    Row(
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.semantics(mergeDescendants = true) {}.testTag("security.verify.standing"),
    ) {
        Icon(
            if (standing == PeerVerificationStanding.VERIFIED) MeeshyIcons.VerifiedUser else MeeshyIcons.Shield,
            contentDescription = null,
            tint = tint,
            modifier = Modifier.size(18.dp),
        )
        Text(stringResource(label), style = MaterialTheme.typography.labelLarge, color = tint)
    }
}

@StringRes
private fun PeerVerificationStanding.labelRes(): Int? = when (this) {
    PeerVerificationStanding.UNAVAILABLE -> null
    PeerVerificationStanding.UNVERIFIED -> R.string.security_verify_standing_unverified
    PeerVerificationStanding.PARTIALLY_VERIFIED -> R.string.security_verify_standing_partial
    PeerVerificationStanding.VERIFIED -> R.string.security_verify_standing_verified
}

@Composable
private fun PeerVerificationStanding.tint(): Color = when (this) {
    PeerVerificationStanding.VERIFIED -> MeeshyPalette.Success
    PeerVerificationStanding.PARTIALLY_VERIFIED -> MeeshyPalette.Warning
    PeerVerificationStanding.UNVERIFIED, PeerVerificationStanding.UNAVAILABLE -> MeeshyTheme.tokens.textSecondary
}

@Composable
private fun SafetyNumberCard(number: SafetyNumber, namesDevice: Boolean) {
    Column(
        modifier = Modifier.fillMaxWidth().testTag("security.verify.device.${number.deviceId}"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        if (namesDevice) {
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.security_verify_device_numbered, number.deviceId),
                    style = MaterialTheme.typography.titleSmall,
                    color = MeeshyTheme.tokens.textPrimary,
                )
                if (number.isVerified) {
                    Icon(
                        MeeshyIcons.VerifiedUser,
                        contentDescription = stringResource(R.string.security_verify_standing_verified),
                        tint = MeeshyPalette.Success,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }
        MeeshyCodeCard(
            payload = number.qrPayload,
            label = stringResource(R.string.security_verify_qr_a11y),
            style = MeeshyCodeCardStyle.Plain,
            tilt = MeeshyCodeCardTilt.None,
        )
        SafetyNumberDigits(number.groups)
    }
}

@Composable
private fun SafetyNumberDigits(groups: List<String>) {
    val spoken = stringResource(R.string.security_verify_digits_a11y, groups.joinToString(" "))
    Column(
        modifier = Modifier.clearAndSetSemantics { contentDescription = spoken }.testTag("security.verify.digits"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        groups.chunked(GROUPS_PER_ROW).forEach { row ->
            Text(
                row.joinToString("  "),
                style = MaterialTheme.typography.bodyLarge,
                fontFamily = FontFamily.Monospace,
                color = MeeshyTheme.tokens.textPrimary,
            )
        }
    }
}

@Composable
private fun safetyNumberScannerTexts() = QrScannerTexts(
    title = stringResource(R.string.security_verify_scan),
    instruction = null,
    cameraLabel = stringResource(R.string.security_verify_scanner_camera_a11y),
    denied = stringResource(R.string.security_verify_scanner_denied),
    noCamera = stringResource(R.string.security_verify_scanner_no_camera),
    emulatorField = stringResource(R.string.security_verify_scanner_emulator),
    emulatorSubmit = stringResource(R.string.security_verify_scanner_emulator_submit),
)

@StringRes
private fun SafetyNumberScanNotice.titleRes(): Int = when (this) {
    SafetyNumberScanNotice.VERIFIED -> R.string.security_verify_result_match
    SafetyNumberScanNotice.DIFFERENT -> R.string.security_verify_result_mismatch
    SafetyNumberScanNotice.UNSUPPORTED_VERSION -> R.string.security_verify_result_version
    SafetyNumberScanNotice.UNREADABLE -> R.string.security_verify_result_unreadable
    SafetyNumberScanNotice.FAILED -> R.string.security_verify_result_failed
}

@Composable
private fun SafetyNumberNoticeDialog(notice: SafetyNumberScanNotice, onRead: () -> Unit) {
    AlertDialog(
        onDismissRequest = onRead,
        title = { Text(stringResource(notice.titleRes())) },
        confirmButton = {
            TextButton(onClick = onRead, modifier = Modifier.testTag("security.verify.result.ok")) {
                Text(stringResource(R.string.security_verify_ok))
            }
        },
        modifier = Modifier.testTag("security.verify.result.${notice.name.lowercase()}"),
    )
}
