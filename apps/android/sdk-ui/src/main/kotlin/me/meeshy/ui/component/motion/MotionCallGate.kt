package me.meeshy.ui.component.motion

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import me.meeshy.sdk.model.motion.MotionCallWarning
import me.meeshy.ui.R

/**
 * « Awa est peut-être au volant » (ACT-02, #18754) : la porte du geste d'appel vers [userId]. Quand son état servi et non
 * expiré est `automotive`, l'appel attend un second geste — « Appeler quand même » / « Annuler » ; sinon il part tout de
 * suite. Jamais « conduit », jamais un blocage. Rend la fonction à appeler à la place du lancement direct ; la boîte se
 * dessine là où la porte est retenue.
 */
@Composable
fun rememberMotionCallGate(userId: String?, name: String): (proceed: () -> Unit) -> Unit {
    val state by rememberUpdatedState(rememberMotion(userId))
    var pending by remember(userId) { mutableStateOf<(() -> Unit)?>(null) }
    pending?.let { proceed -> MotionCallWarningDialog(name = name, proceed = proceed, dismiss = { pending = null }) }
    return remember(userId) {
        { proceed: () -> Unit ->
            if (MotionCallWarning.shouldWarn(state, System.currentTimeMillis())) {
                pending = proceed
            } else {
                proceed()
            }
        }
    }
}

/**
 * La même porte, pour un hôte qui appelle des pairs DIFFÉRENTS (la liste des conversations, #21148) : le pair n'est connu
 * qu'au geste, son état servi se lit donc à cet instant dans le magasin. Sans magasin, l'appel part tout de suite.
 */
@Composable
fun rememberPeerMotionCallGate(): (userId: String?, name: String, proceed: () -> Unit) -> Unit {
    val store = LocalMotionStore.current
    var pending by remember { mutableStateOf<Pair<String, () -> Unit>?>(null) }
    pending?.let { (name, proceed) -> MotionCallWarningDialog(name = name, proceed = proceed, dismiss = { pending = null }) }
    return remember(store) {
        { userId: String?, name: String, proceed: () -> Unit ->
            val warns = store != null && MotionCallWarning.shouldWarnBeforeCalling(
                roster = store.roster.value,
                viewerId = store.viewerId,
                userId = userId,
                nowMillis = System.currentTimeMillis(),
            )
            if (warns) pending = name to proceed else proceed()
        }
    }
}

@Composable
private fun MotionCallWarningDialog(name: String, proceed: () -> Unit, dismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(stringResource(R.string.motion_call_warning_title, name)) },
        text = { Text(stringResource(R.string.motion_call_warning_body)) },
        confirmButton = {
            TextButton(onClick = {
                dismiss()
                proceed()
            }) { Text(stringResource(R.string.motion_call_anyway), fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text(stringResource(R.string.motion_call_cancel)) } },
    )
}
