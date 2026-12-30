package me.meeshy.app.conversations

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.lock.LockPinCopy
import me.meeshy.sdk.model.lock.LockPinError
import me.meeshy.sdk.model.lock.LockPinState
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.lock.LockPinSheet
import me.meeshy.ui.component.lock.LockPinSheetTexts


/** Title string resource for a [LockPinCopy] — pure mapping the sheet renders. */
@StringRes
internal fun LockPinCopy.titleRes(): Int = when (this) {
    LockPinCopy.CREATE_MASTER_PIN -> R.string.conversations_lock_title_create_master
    LockPinCopy.CONFIRM_MASTER_PIN -> R.string.conversations_lock_title_confirm_master
    LockPinCopy.VERIFY_MASTER_PIN -> R.string.conversations_lock_title_verify_master
    LockPinCopy.ENTER_CODE -> R.string.conversations_lock_title_enter_code
    LockPinCopy.CONFIRM_CODE -> R.string.conversations_lock_title_confirm_code
    LockPinCopy.UNLOCK -> R.string.conversations_lock_title_unlock
    LockPinCopy.OPEN -> R.string.conversations_lock_title_open
    LockPinCopy.MOVE_TO_KERNEL -> R.string.conversations_kernel_action
    LockPinCopy.UNLOCK_ALL -> R.string.conversations_lock_title_unlock_all
    LockPinCopy.CHANGE_VERIFY_MASTER_PIN -> R.string.conversations_lock_title_verify_master
    LockPinCopy.NEW_MASTER_PIN -> R.string.conversations_lock_title_new_master
    LockPinCopy.CONFIRM_NEW_MASTER_PIN -> R.string.conversations_lock_title_confirm_new
    LockPinCopy.REMOVE_MASTER_PIN -> R.string.conversations_lock_title_remove_master
    LockPinCopy.OPEN_PROTECTIONS -> R.string.conversations_lock_title_protections
}

/** Whether a [LockPinCopy]'s subtitle interpolates the conversation name. */
internal fun LockPinCopy.subtitleTakesName(): Boolean = when (this) {
    LockPinCopy.ENTER_CODE, LockPinCopy.CONFIRM_CODE, LockPinCopy.UNLOCK, LockPinCopy.OPEN,
    LockPinCopy.MOVE_TO_KERNEL,
    -> true
    else -> false
}

/** Un titre qui dit déjà tout (« Confirmer… », « Supprimer… », « Vérifier le code PIN principal ») n'a pas de sous-titre ; « Tout déverrouiller » garde le sien, qui dit quel code saisir. */
@StringRes
internal fun LockPinCopy.subtitleRes(): Int? = when (this) {
    LockPinCopy.CREATE_MASTER_PIN -> R.string.conversations_lock_subtitle_create_master
    LockPinCopy.ENTER_CODE -> R.string.conversations_lock_subtitle_enter_code
    LockPinCopy.CONFIRM_CODE -> R.string.conversations_lock_subtitle_confirm_code
    LockPinCopy.UNLOCK -> R.string.conversations_lock_subtitle_unlock
    LockPinCopy.OPEN -> R.string.conversations_lock_subtitle_open
    LockPinCopy.MOVE_TO_KERNEL -> R.string.conversations_lock_subtitle_move_to_kernel
    LockPinCopy.NEW_MASTER_PIN -> R.string.conversations_lock_subtitle_new_master
    LockPinCopy.UNLOCK_ALL -> R.string.conversations_lock_subtitle_unlock_all
    LockPinCopy.OPEN_PROTECTIONS -> R.string.conversations_lock_subtitle_protections
    LockPinCopy.CONFIRM_MASTER_PIN, LockPinCopy.CONFIRM_NEW_MASTER_PIN, LockPinCopy.REMOVE_MASTER_PIN,
    LockPinCopy.VERIFY_MASTER_PIN, LockPinCopy.CHANGE_VERIFY_MASTER_PIN -> null
}

@StringRes
private fun LockPinError.messageRes(): Int = when (this) {
    LockPinError.MASTER_PIN_INCORRECT -> R.string.conversations_lock_error_master_incorrect
    LockPinError.PIN_MISMATCH -> R.string.conversations_lock_error_pin_mismatch
    LockPinError.CODE_MISMATCH -> R.string.conversations_lock_error_code_mismatch
    LockPinError.CODE_INCORRECT -> R.string.conversations_lock_error_code_incorrect
    LockPinError.CODE_NOT_SAVED -> UiR.string.protected_chats_code_not_saved
    LockPinError.KEPT_BY_ANOTHER_ACCOUNT -> UiR.string.lock_pin_kept_by_another_account
}

/**
 * La feuille de code de verrou de conversation : resout les libelles de [prompt] puis delegue le rendu a la feuille
 * partagee [LockPinSheet] (:sdk-ui). Publique pour que la porte du fil (:app) la reutilise telle quelle.
 *
 * [conversationName] ne se donne que là où le nom se lit déjà (la liste). La porte du fil n'en donne pas : la phrase qui le
 * porterait disparaît alors entière.
 */
@Composable
fun ConversationLockPinSheet(
    prompt: LockPinState,
    onDigit: (Int) -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
    conversationName: String = "",
) {
    val copy = prompt.copy
    val texts = LockPinSheetTexts(
        title = stringResource(copy.titleRes()),
        subtitle = copy.subtitleRes()?.takeUnless { copy.subtitleTakesName() && conversationName.isBlank() }?.let { res ->
            if (copy.subtitleTakesName()) stringResource(res, conversationName) else stringResource(res)
        }.orEmpty(),
        errorText = prompt.error?.let { stringResource(it.messageRes()) },
        dotsDescription = stringResource(R.string.conversations_lock_dots_a11y, prompt.filledCount, prompt.pinLength),
        deleteDescription = stringResource(R.string.conversations_lock_delete_digit),
        retryInSeconds = prompt.retryInSeconds,
    )
    LockPinSheet(
        texts = texts,
        filledCount = prompt.filledCount,
        pinLength = prompt.pinLength,
        opensLock = copy == LockPinCopy.UNLOCK || copy == LockPinCopy.UNLOCK_ALL || copy == LockPinCopy.REMOVE_MASTER_PIN,
        onDigit = onDigit,
        onDelete = onDelete,
        onDismiss = onDismiss,
    )
}
