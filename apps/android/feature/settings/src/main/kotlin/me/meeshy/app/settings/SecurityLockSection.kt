package me.meeshy.app.settings

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.lock.LockPinCopy
import me.meeshy.sdk.model.lock.LockPinError
import me.meeshy.sdk.model.lock.LockPinState
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.lock.LockPinSheet
import me.meeshy.ui.component.lock.LockPinSheetTexts
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Section « Conversations verrouillées » de Sécurité (iOS `SecurityConversationLockSection`, teinte F87171 =
 * [MeeshyPalette.Error]). Au repos, elle dit seulement si un code PIN principal existe ; le reste se règle derrière lui.
 */
@Composable
internal fun SecurityLockSection(viewModel: SecurityLockViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    SecurityLockSectionContent(hasMasterPin = state.hasMasterPin, onManage = { viewModel.onEvent(SecurityLockUiEvent.Manage) })
    state.protections?.let { protections ->
        ConversationProtectionSheet(
            protections = protections,
            removalRefused = state.removalRefused,
            onEvent = viewModel::onEvent,
            onSetCode = viewModel::setProtectedCode,
            onRemoveCode = viewModel::removeProtectedCode,
        )
    }
    state.prompt?.let { prompt ->
        SecurityLockPinSheet(
            prompt = prompt,
            onDigit = { viewModel.onEvent(SecurityLockUiEvent.Digit(it)) },
            onDelete = { viewModel.onEvent(SecurityLockUiEvent.Delete) },
            onDismiss = { viewModel.onEvent(SecurityLockUiEvent.DismissPrompt) },
        )
    }
}

@Composable
internal fun SecurityLockSectionContent(hasMasterPin: Boolean, onManage: () -> Unit) {
    val tint = MeeshyPalette.Error
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.semantics { heading() }) {
            Icon(MeeshyIcons.LockFilled, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
            Spacer(Modifier.size(MeeshySpacing.sm))
            Text(
                text = stringResource(R.string.security_lock_section).uppercase(),
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Bold,
                color = tint,
            )
        }
        SettingsOrientation(stringResource(R.string.security_lock_orientation))
        MeeshyGlassSurface(
            shape = RoundedCornerShape(MeeshyRadius.lg),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(MeeshySpacing.lg), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                LockStatusRow(hasMasterPin, tint)
                LockActionCapsule(hasMasterPin, onManage)
            }
        }
    }
}

@Composable
private fun LockStatusRow(hasMasterPin: Boolean, tint: Color) {
    val stateText = stringResource(if (hasMasterPin) R.string.security_lock_configured else R.string.security_lock_not_configured)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { stateDescription = stateText },
    ) {
        Icon(MeeshyIcons.LockFilled, contentDescription = null, tint = tint, modifier = Modifier.size(28.dp))
        Spacer(Modifier.size(MeeshySpacing.sm))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                stringResource(R.string.security_lock_master_pin),
                style = MaterialTheme.typography.labelSmall,
                color = MeeshyTheme.tokens.textMuted,
            )
            Text(
                stateText,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = if (hasMasterPin) MeeshyPalette.Success else MeeshyTheme.tokens.textMuted,
            )
        }
        if (hasMasterPin) {
            Icon(MeeshyIcons.CheckCircleFilled, contentDescription = null, tint = MeeshyPalette.Success, modifier = Modifier.size(20.dp))
        }
    }
}

@Composable
private fun LockActionCapsule(hasMasterPin: Boolean, onManage: () -> Unit) {
    if (hasMasterPin) {
        MeeshyButton(
            stringResource(R.string.security_protections_manage),
            onClick = onManage,
            icon = MeeshyIcons.EditFilled,
            kind = MeeshyButtonKind.Tinted,
            size = MeeshyButtonSize.S36,
            tint = MeeshyPalette.Error,
            modifier = Modifier.testTag(SECURITY_MANAGE_TAG),
        )
    } else {
        MeeshyButton(
            stringResource(R.string.security_lock_configure),
            onClick = onManage,
            icon = MeeshyIcons.AddCircleFilled,
            kind = MeeshyButtonKind.Accent,
            size = MeeshyButtonSize.S36,
            tint = MeeshyPalette.Error,
            modifier = Modifier.testTag(SECURITY_MANAGE_TAG),
        )
    }
}

internal const val SECURITY_MANAGE_TAG = "security-protections-manage"

@Composable
private fun SecurityLockPinSheet(
    prompt: LockPinState,
    onDigit: (Int) -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
) {
    val copy = prompt.copy
    val texts = LockPinSheetTexts(
        title = stringResource(copy.lockTitleRes()),
        subtitle = stringResource(copy.lockSubtitleRes()),
        errorText = prompt.error?.let { stringResource(it.lockMessageRes()) },
        dotsDescription = stringResource(R.string.security_lock_dots_a11y, prompt.filledCount, prompt.pinLength),
        deleteDescription = stringResource(R.string.security_lock_delete_digit),
        retryInSeconds = prompt.retryInSeconds,
    )
    LockPinSheet(
        texts = texts,
        filledCount = prompt.filledCount,
        pinLength = prompt.pinLength,
        opensLock = copy == LockPinCopy.UNLOCK_ALL || copy == LockPinCopy.REMOVE_MASTER_PIN,
        onDigit = onDigit,
        onDelete = onDelete,
        onDismiss = onDismiss,
        accent = MeeshyPalette.Error,
    )
}

@StringRes
internal fun LockPinCopy.lockTitleRes(): Int = when (this) {
    LockPinCopy.CREATE_MASTER_PIN -> R.string.security_lock_title_create_master
    LockPinCopy.CONFIRM_MASTER_PIN -> R.string.security_lock_title_confirm_master
    LockPinCopy.CHANGE_VERIFY_MASTER_PIN, LockPinCopy.VERIFY_MASTER_PIN -> R.string.security_lock_title_verify_master
    LockPinCopy.NEW_MASTER_PIN -> R.string.security_lock_title_new_master
    LockPinCopy.CONFIRM_NEW_MASTER_PIN -> R.string.security_lock_title_confirm_new
    LockPinCopy.REMOVE_MASTER_PIN -> R.string.security_lock_title_remove_master
    LockPinCopy.OPEN_PROTECTIONS -> R.string.security_protections_title
    LockPinCopy.UNLOCK_ALL, LockPinCopy.ENTER_CODE, LockPinCopy.CONFIRM_CODE, LockPinCopy.UNLOCK, LockPinCopy.OPEN,
    LockPinCopy.MOVE_TO_KERNEL,
    ->
        R.string.security_lock_title_unlock_all
}

@StringRes
internal fun LockPinCopy.lockSubtitleRes(): Int = when (this) {
    LockPinCopy.CREATE_MASTER_PIN -> R.string.security_lock_subtitle_create_master
    LockPinCopy.CONFIRM_MASTER_PIN -> R.string.security_lock_subtitle_confirm_master
    LockPinCopy.CHANGE_VERIFY_MASTER_PIN, LockPinCopy.VERIFY_MASTER_PIN -> R.string.security_lock_subtitle_change_verify
    LockPinCopy.NEW_MASTER_PIN -> R.string.security_lock_subtitle_new_master
    LockPinCopy.CONFIRM_NEW_MASTER_PIN -> R.string.security_lock_subtitle_confirm_new
    LockPinCopy.REMOVE_MASTER_PIN -> R.string.security_lock_subtitle_remove_master
    LockPinCopy.OPEN_PROTECTIONS -> R.string.security_protections_enter_pin
    LockPinCopy.UNLOCK_ALL, LockPinCopy.ENTER_CODE, LockPinCopy.CONFIRM_CODE, LockPinCopy.UNLOCK, LockPinCopy.OPEN,
    LockPinCopy.MOVE_TO_KERNEL,
    ->
        R.string.security_lock_subtitle_unlock_all
}

@StringRes
internal fun LockPinError.lockMessageRes(): Int = when (this) {
    LockPinError.MASTER_PIN_INCORRECT, LockPinError.CODE_INCORRECT -> R.string.security_lock_error_master_incorrect
    LockPinError.PIN_MISMATCH, LockPinError.CODE_MISMATCH -> R.string.security_lock_error_pin_mismatch
    LockPinError.CODE_NOT_SAVED -> UiR.string.protected_chats_code_not_saved
    LockPinError.KEPT_BY_ANOTHER_ACCOUNT -> UiR.string.lock_pin_kept_by_another_account
}
