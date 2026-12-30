package me.meeshy.app.conversations

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.model.lock.LockPinEffect
import me.meeshy.sdk.model.lock.LockPinMode
import me.meeshy.sdk.model.lock.LockPinOracle
import me.meeshy.sdk.model.lock.LockPinReducer
import me.meeshy.sdk.model.lock.LockPinState
import me.meeshy.ui.component.lock.ProtectedChatsAccessEditor
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Où en est la feuille de la roue dentée : fermée, derrière le code PIN principal, ou ouverte. */
internal sealed interface ProtectedChatsSettingsState {
    data object Closed : ProtectedChatsSettingsState

    data class Guarded(val prompt: LockPinState) : ProtectedChatsSettingsState

    data object Open : ProtectedChatsSettingsState
}

/**
 * La roue dentée de « Chats protégés » (#26798, #26785, miroir de `ProtectedChatsCodeSheet` d'iOS). Poser un code se fait
 * d'ici ; en changer ou le retirer passe d'abord par le code PIN principal. Chaque écriture relit l'état : la feuille
 * fermée, ou gardée, n'écrit rien.
 */
internal class ProtectedChatsSettings(private val lockStore: ConversationLockStore) {
    private val mutableState = MutableStateFlow<ProtectedChatsSettingsState>(ProtectedChatsSettingsState.Closed)
    val state: StateFlow<ProtectedChatsSettingsState> = mutableState.asStateFlow()

    val asksCode: StateFlow<Boolean> get() = lockStore.asksProtectedCode

    private val reducer = LockPinReducer(object : LockPinOracle {
        override fun verifyMasterPin(pin: String): Boolean = lockStore.verifyMasterPin(pin)
        override fun verifyLock(conversationId: String, pin: String): Boolean = false
    })

    fun open() {
        mutableState.value = if (lockStore.guardsProtectedCode()) {
            ProtectedChatsSettingsState.Guarded(LockPinState(LockPinMode.OPEN_PROTECTIONS, conversationId = null))
        } else {
            ProtectedChatsSettingsState.Open
        }
    }

    fun close() {
        mutableState.value = ProtectedChatsSettingsState.Closed
    }

    fun onDigit(digit: Int) {
        val guarded = mutableState.value as? ProtectedChatsSettingsState.Guarded ?: return
        val result = reducer.onDigit(guarded.prompt, digit)
        mutableState.value =
            if (LockPinEffect.Completed in result.effects) ProtectedChatsSettingsState.Open else guarded.copy(prompt = result.state)
    }

    fun onDelete() = mutableState.update { current ->
        if (current is ProtectedChatsSettingsState.Guarded) current.copy(prompt = reducer.onDelete(current.prompt)) else current
    }

    fun setCode(code: String): Boolean = isOpen && lockStore.setProtectedCode(code)

    fun removeCode() {
        if (isOpen) lockStore.removeProtectedCode()
    }

    private val isOpen: Boolean get() = mutableState.value == ProtectedChatsSettingsState.Open
}

@Composable
internal fun ProtectedChatsSettingsHost(settings: ProtectedChatsSettings) {
    val state by settings.state.collectAsStateWithLifecycle()
    when (val current = state) {
        ProtectedChatsSettingsState.Closed -> Unit
        is ProtectedChatsSettingsState.Guarded -> ConversationLockPinSheet(
            prompt = current.prompt,
            conversationName = "",
            onDigit = settings::onDigit,
            onDelete = settings::onDelete,
            onDismiss = settings::close,
        )
        ProtectedChatsSettingsState.Open -> ProtectedChatsSettingsSheet(settings)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProtectedChatsSettingsSheet(settings: ProtectedChatsSettings) {
    val asksCode by settings.asksCode.collectAsStateWithLifecycle()
    MeeshyModalSheet(onDismissRequest = settings::close, containerColor = MeeshyTheme.tokens.backgroundPrimary) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, bottom = MeeshySpacing.xxl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
        ) {
            Text(
                text = stringResource(R.string.conversations_shelf_protected),
                style = MaterialTheme.typography.titleMedium,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            ProtectedChatsAccessEditor(
                asksCode = asksCode,
                onSetCode = settings::setCode,
                onRemoveCode = settings::removeCode,
                saysWhereToRecover = true,
                onDone = settings::close,
            )
        }
    }
}
