package me.meeshy.ui.component.lock

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.lock.ProtectedChatsCodeDraft
import me.meeshy.ui.R
import me.meeshy.ui.component.auth.MeeshyPasswordField
import me.meeshy.ui.component.auth.MeeshyPasswordRole
import me.meeshy.ui.component.feedback.LocalFeedbackToastCenter
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyGroupCard
import me.meeshy.ui.component.kit.MeeshyGroupCardLayout
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.component.kit.MeeshyToggleRow
import me.meeshy.ui.component.kit.MeeshyToggleRowAccessory
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.modifier.DiscreetKeyboard
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

public const val PROTECTED_CODE_TOGGLE_TAG: String = "protected-code-toggle"
public const val PROTECTED_CODE_CHANGE_TAG: String = "protected-code-change"
public const val PROTECTED_CODE_CONFIRM_TAG: String = "protected-code-confirm"

/**
 * **Comment on arrive aux chats protégés** (#26798, #26785, miroir de `ProtectedChatsAccessEditor` d'iOS) : en tirant la
 * liste, ou par un code tapé dans la recherche. Le code se tape deux fois, puis se valide ; rien n'est posé avant. Le même
 * réglage sert la roue dentée de leur liste et Réglages, Sécurité, derrière le code PIN principal. La saisie ne vit qu'en
 * mémoire de composition.
 *
 * [onSetCode] rend `false` quand le coffre refuse. [saysWhereToRecover] : inutile là où l'on y est déjà.
 */
@Composable
public fun ProtectedChatsAccessEditor(
    asksCode: Boolean,
    onSetCode: (String) -> Boolean,
    onRemoveCode: () -> Unit,
    modifier: Modifier = Modifier,
    saysWhereToRecover: Boolean = false,
    onDone: () -> Unit = {},
) {
    var isChoosing by remember { mutableStateOf(false) }
    val isOn = isChoosing || asksCode
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg)) {
        MeeshyGroupCard(layout = MeeshyGroupCardLayout.Group) {
            MeeshyToggleRow(
                title = stringResource(R.string.protected_chats_code_access),
                subtitle = stringResource(if (isOn) R.string.protected_chats_code_on else R.string.protected_chats_code_off),
                accessory = MeeshyToggleRowAccessory.Toggle(isOn),
                showsDivider = asksCode && !isChoosing,
                onClick = {
                    if (isOn) {
                        isChoosing = false
                        onRemoveCode()
                    } else {
                        isChoosing = true
                    }
                },
                modifier = Modifier.testTag(PROTECTED_CODE_TOGGLE_TAG),
            )
            if (asksCode && !isChoosing) {
                MeeshyToggleRow(
                    title = stringResource(R.string.protected_chats_code_change),
                    accessory = MeeshyToggleRowAccessory.Chevron,
                    onClick = { isChoosing = true },
                    modifier = Modifier.testTag(PROTECTED_CODE_CHANGE_TAG),
                )
            }
        }
        if (isChoosing) {
            ProtectedChatsCodeChoice(onSetCode) {
                isChoosing = false
                onDone()
            }
        }
        if (saysWhereToRecover && isOn) MeeshyNote(stringResource(R.string.protected_chats_code_forgotten))
    }
}

@Composable
private fun ProtectedChatsCodeChoice(onSetCode: (String) -> Boolean, onChosen: () -> Unit) {
    var draft by remember { mutableStateOf(ProtectedChatsCodeDraft()) }
    var isRefused by remember { mutableStateOf(false) }
    val first = remember { FocusRequester() }
    val second = remember { FocusRequester() }
    val toasts = LocalFeedbackToastCenter.current
    val haptics = rememberMeeshyHaptics()
    val done = stringResource(R.string.protected_chats_code_done)
    fun edit(next: ProtectedChatsCodeDraft) {
        draft = next
        isRefused = false
    }
    fun confirm() {
        if (!draft.isReady) return
        if (!onSetCode(draft.first)) {
            isRefused = true
            return
        }
        haptics.success()
        onChosen()
        toasts?.show(done)
    }
    LaunchedEffect(Unit) { first.requestFocus() }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        DiscreetKeyboard {
            Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                CodeEntry(draft.first, stringResource(R.string.protected_chats_code_first), first, ImeAction.Next, { second.requestFocus() }) {
                    edit(draft.copy(first = it))
                }
                CodeEntry(draft.second, stringResource(R.string.protected_chats_code_second), second, ImeAction.Done, { confirm() }) {
                    edit(draft.copy(second = it))
                }
            }
        }
        when {
            isRefused -> MeeshyNote(stringResource(R.string.protected_chats_code_not_saved), kind = MeeshyNoteKind.Warn, announces = true)
            draft.diverges -> MeeshyNote(stringResource(R.string.protected_chats_code_mismatch), kind = MeeshyNoteKind.Warn, announces = true)
            else -> MeeshyNote(stringResource(R.string.protected_chats_code_rule))
        }
        MeeshyButton(
            stringResource(R.string.protected_chats_code_confirm),
            onClick = { confirm() },
            width = MeeshyButtonWidth.Fill,
            enabled = draft.isReady,
            modifier = Modifier.testTag(PROTECTED_CODE_CONFIRM_TAG),
        )
    }
}

@Composable
private fun CodeEntry(
    value: String,
    placeholder: String,
    focus: FocusRequester,
    imeAction: ImeAction,
    onImeAction: () -> Unit,
    onValueChange: (String) -> Unit,
) {
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    Box(
        Modifier
            .fillMaxWidth()
            .background(MeeshyTheme.tokens.surfaceFill, shape)
            .border(1.dp, MeeshyTheme.tokens.hairline, shape)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
    ) {
        MeeshyPasswordField(
            value = value,
            onValueChange = onValueChange,
            placeholder = placeholder,
            modifier = Modifier.focusRequester(focus),
            role = MeeshyPasswordRole.Secret,
            imeAction = imeAction,
            onImeAction = onImeAction,
        )
    }
}
