package me.meeshy.ui.component.battery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Snackbar
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.battery.BatteryAskGateway
import me.meeshy.sdk.model.battery.BatteryAsk
import me.meeshy.sdk.model.battery.BatteryAskAnswer
import me.meeshy.sdk.model.battery.BatteryAskAnswered
import me.meeshy.sdk.model.battery.BatteryAskOutcome
import me.meeshy.sdk.model.battery.BatteryAvatarGlyph
import me.meeshy.ui.R
import me.meeshy.ui.component.MeeshyAvatar

/** « Tu as la charge ? » de la session, fourni à la racine (`MainActivity`) ; absent, ni bouton ni modale. */
val LocalBatteryAsk = staticCompositionLocalOf<BatteryAskGateway?> { null }

private val MinTouch = 48.dp
private val AskerAvatar = 72.dp
private const val SNACKBAR_MILLIS = 4_000L

/** « Tu as la charge ? », au Sang : mon niveau part avec la demande ; l'issue que la passerelle rend se dit dessous. */
@Composable
fun BatteryAskRow(userId: String, name: String, modifier: Modifier = Modifier) {
    val gateway = LocalBatteryAsk.current ?: return
    val scope = rememberCoroutineScope()
    var outcome by remember(userId) { mutableStateOf<BatteryAskOutcome?>(null) }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        TextButton(onClick = { scope.launch { outcome = gateway.ask(userId, name) } }, modifier = Modifier.heightIn(min = MinTouch)) {
            Text(stringResource(R.string.battery_ask))
        }
        outcome?.let {
            Text(askOutcomeText(it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun askOutcomeText(outcome: BatteryAskOutcome): String = when (outcome) {
    BatteryAskOutcome.SENT -> stringResource(R.string.battery_ask_sent)
    BatteryAskOutcome.TOO_SOON -> stringResource(R.string.battery_pull_too_soon)
    BatteryAskOutcome.FORBIDDEN -> stringResource(R.string.battery_ask_forbidden)
    BatteryAskOutcome.UNAVAILABLE -> stringResource(R.string.battery_pull_unavailable)
}

/**
 * La racine de « Tu as la charge ? », montée une fois à la racine de l'app : la modale du destinataire (avatar du
 * demandeur avec SON glyphe batterie, « X demande si tu as la charge », Oui / Non) et, chez le demandeur, le snackbar
 * de la réponse. Fermer la modale n'envoie RIEN. Ne dessine que des fenêtres (dialogue, popup) : aucune place prise dans
 * la mise en page de l'hôte.
 */
@Composable
fun BatteryAskHost() {
    val gateway = LocalBatteryAsk.current ?: return
    val scope = rememberCoroutineScope()
    val pending by gateway.pending.collectAsStateWithLifecycle()
    pending?.let { ask ->
        BatteryAskDialog(
            ask = ask,
            onAnswer = { answer -> scope.launch { gateway.answer(ask.askId, answer) } },
            onDismiss = { gateway.dismiss(ask.askId) },
        )
    }
    var shown by remember { mutableStateOf<BatteryAskAnswered?>(null) }
    LaunchedEffect(gateway) { gateway.answers.collect { shown = it } }
    shown?.let { answered ->
        LaunchedEffect(answered) {
            delay(SNACKBAR_MILLIS)
            shown = null
        }
        val name = gateway.nameOf(answered.userId) ?: stringResource(R.string.avatar_fallback)
        val text = stringResource(
            if (answered.answer == BatteryAskAnswer.YES) R.string.battery_ask_answered_yes else R.string.battery_ask_answered_no,
            name,
        )
        Popup(alignment = Alignment.BottomCenter) {
            Snackbar(modifier = Modifier.padding(16.dp)) { Text("$text · ${stringResource(R.string.battery_level, answered.battery.level)}") }
        }
    }
}

@Composable
private fun BatteryAskDialog(ask: BatteryAsk, onAnswer: (BatteryAskAnswer) -> Unit, onDismiss: () -> Unit) {
    val name = ask.asker.name
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { AskerFace(ask) },
        title = { Text(stringResource(R.string.battery_ask_question, name), textAlign = TextAlign.Center) },
        confirmButton = {
            TextButton(onClick = { onAnswer(BatteryAskAnswer.YES) }, modifier = Modifier.heightIn(min = MinTouch)) {
                Text(stringResource(R.string.battery_ask_yes))
            }
        },
        dismissButton = {
            TextButton(onClick = { onAnswer(BatteryAskAnswer.NO) }, modifier = Modifier.heightIn(min = MinTouch)) {
                Text(stringResource(R.string.battery_ask_no))
            }
        },
    )
}

/**
 * L'avatar du demandeur et, en haut côté début, dans SA couche de badges, le glyphe de SON niveau quand il l'a joint :
 * la pile prend la taille et le débord que la loi des ornements donne à l'empreinte de l'avatar.
 */
@Composable
private fun AskerFace(ask: BatteryAsk) {
    val level = ask.askerBattery
    val description = level?.let {
        if (it.charging) {
            stringResource(R.string.battery_a11y_charging, ask.asker.name, it.level)
        } else {
            stringResource(R.string.battery_a11y, ask.asker.name, it.level)
        }
    }
    MeeshyAvatar(
        name = ask.asker.name,
        size = AskerAvatar,
        imageUrl = ask.asker.avatar,
        badges = {
            if (level != null && description != null) {
                BatteryLevelGlyph(
                    glyph = BatteryAvatarGlyph.of(level, layout.nominal),
                    modifier = Modifier.clearAndSetSemantics { contentDescription = description },
                )
            }
        },
    )
}
