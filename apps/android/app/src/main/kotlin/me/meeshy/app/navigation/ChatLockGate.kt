package me.meeshy.app.navigation

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.app.conversations.ConversationLockPinSheet
import me.meeshy.ui.component.capture.SecureWindow
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Affiche la feuille de code avant tout contenu quand la conversation est verrouillee ; [content]
 * (le fil, ses ViewModels, la presence « ici ») n'est compose qu'une fois la conversation admise.
 * Fermer la feuille quitte l'ecran : rien ne reste arme ([ChatLockGateViewModel.abandon]). Un chat range dans le Kernel
 * passe par le code du Kernel, jamais par le sien ([KernelKeepsChat]).
 *
 * La feuille ne nomme pas le chat : elle s'ouvre aussi sur une banniere « Conversation protegee », un lien ou la cloche,
 * devant quelqu'un qui n'a pas encore donne le code (#26800).
 */
@Composable
fun ChatLockGate(
    conversationId: String,
    onBack: () -> Unit,
    viewModel: ChatLockGateViewModel = hiltViewModel(),
    content: @Composable () -> Unit,
) {
    val initial = remember(conversationId) { viewModel.isAdmitted(conversationId) }
    val admittedFlow = remember(conversationId) { viewModel.admitted(conversationId) }
    val admitted by admittedFlow.collectAsStateWithLifecycle(initialValue = initial)
    ProtectedChatWindow(conversationId, viewModel)
    if (admitted) {
        content()
        return
    }
    val keptFlow = remember(conversationId) { viewModel.keptInKernel(conversationId) }
    val kept by keptFlow.collectAsStateWithLifecycle(initialValue = remember(conversationId) { viewModel.isKeptInKernel(conversationId) })
    if (kept) {
        Box(modifier = Modifier.fillMaxSize().background(MeeshyTheme.tokens.backgroundPrimary))
        KernelKeepsChat(conversationId, viewModel, onBack)
        return
    }
    val prompt by viewModel.prompt.collectAsStateWithLifecycle()
    Box(modifier = Modifier.fillMaxSize().background(MeeshyTheme.tokens.backgroundPrimary))
    ConversationLockPinSheet(
        prompt = prompt ?: viewModel.promptFor(conversationId),
        onDigit = { viewModel.onDigit(conversationId, it) },
        onDelete = { viewModel.onDelete(conversationId) },
        onDismiss = {
            viewModel.abandon(conversationId)
            onBack()
        },
    )
}

/** Un chat à code reste hors des captures et des applications récentes tant qu'il est à l'écran, code donné ou non (#26785). */
@Composable
private fun ProtectedChatWindow(conversationId: String, viewModel: ChatLockGateViewModel) {
    val flow = remember(conversationId) { viewModel.protection(conversationId) }
    val isProtected by flow.collectAsStateWithLifecycle(initialValue = remember(conversationId) { viewModel.isProtected(conversationId) })
    SecureWindow(active = isProtected)
}
