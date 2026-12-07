package me.meeshy.ui.component.battery

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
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
private const val SNACKBAR_MILLIS = 4_000L
private const val NUB_RATIO = 0.09f
private const val STROKE_RATIO = 0.11f
private const val CORNER_RATIO = 0.3f

/**
 * La pile posée sur un avatar : un fond sombre pour le contraste, le remplissage à la teinte du niveau, le contour, et le
 * niveau écrit DANS l'icône en encre claire cernée d'ombre — jamais à côté, jamais de « % ». En charge, l'éclair se
 * dessine d'abord, le chiffre par-dessus. Sans chiffre ([BatteryAvatarGlyph.number] nul, sous la taille minimale), le
 * remplissage seul. Le dessin ne se mire pas en RTL (les coordonnées du canevas sont absolues). Décoratif : l'hôte porte
 * le libellé accessible.
 */
@Composable
fun BatteryLevelGlyph(glyph: BatteryAvatarGlyph, width: Dp, modifier: Modifier = Modifier) {
    val height = width * BatteryAvatarGlyph.HEIGHT_RATIO
    val tint = glyph.tone.color()
    val numberSize = with(LocalDensity.current) { (height * BatteryAvatarGlyph.NUMBER_HEIGHT_RATIO).toSp() }
    Box(modifier.size(width, height), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(width, height)) {
            val stroke = size.height * STROKE_RATIO
            val nub = size.width * NUB_RATIO
            val body = Size(size.width - nub - stroke, size.height - stroke)
            val origin = Offset(stroke / 2, stroke / 2)
            val radius = CornerRadius(size.height * CORNER_RATIO)
            drawRoundRect(Color.Black.copy(alpha = 0.6f), origin, body, radius)
            val inner = stroke * 1.3f
            val innerWidth = (body.width - 2 * inner).coerceAtLeast(0f) * glyph.fill.coerceIn(0f, 1f)
            if (innerWidth > 0f) {
                drawRoundRect(tint, Offset(origin.x + inner, origin.y + inner), Size(innerWidth, body.height - 2 * inner), CornerRadius(radius.x / 2))
            }
            drawRoundRect(Color.White, origin, body, radius, style = Stroke(width = stroke))
            drawRect(Color.White, Offset(size.width - nub, size.height * 0.32f), Size(nub, size.height * 0.36f))
            if (glyph.bolt) {
                val cx = origin.x + body.width / 2
                val top = origin.y + body.height * 0.12f
                val bottom = origin.y + body.height * 0.88f
                val half = body.height * 0.32f
                val bolt = Path().apply {
                    moveTo(cx + half * 0.35f, top)
                    lineTo(cx - half, (top + bottom) / 2 + body.height * 0.06f)
                    lineTo(cx, (top + bottom) / 2 + body.height * 0.06f)
                    lineTo(cx - half * 0.35f, bottom)
                    lineTo(cx + half, (top + bottom) / 2 - body.height * 0.06f)
                    lineTo(cx, (top + bottom) / 2 - body.height * 0.06f)
                    close()
                }
                drawPath(bolt, Color.White.copy(alpha = if (glyph.number == null) 0.95f else 0.5f))
            }
        }
        glyph.number?.let { number ->
            Text(
                text = number,
                color = Color.White,
                textAlign = TextAlign.Center,
                maxLines = 1,
                style = TextStyle(
                    fontSize = numberSize,
                    lineHeight = numberSize,
                    fontWeight = FontWeight.Black,
                    shadow = Shadow(Color.Black, blurRadius = 3f),
                ),
                modifier = Modifier.offset(x = -(width * NUB_RATIO / 2)),
            )
        }
    }
}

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

/** L'avatar du demandeur et, en haut à gauche par-dessus, le glyphe de SON niveau quand il l'a joint. */
@Composable
private fun AskerFace(ask: BatteryAsk) {
    val avatar = 72.dp
    val glyphWidth = BatteryAvatarGlyph.widthFor(avatar.value).dp
    Box(Modifier.size(avatar)) {
        MeeshyAvatar(name = ask.asker.name, size = avatar, imageUrl = ask.asker.avatar)
        ask.askerBattery?.let { level ->
            val description = if (level.charging) {
                stringResource(R.string.battery_a11y_charging, ask.asker.name, level.level)
            } else {
                stringResource(R.string.battery_a11y, ask.asker.name, level.level)
            }
            BatteryLevelGlyph(
                glyph = BatteryAvatarGlyph.of(level, glyphWidth.value),
                width = glyphWidth,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .offset(x = -(glyphWidth * 0.12f), y = -(glyphWidth * 0.08f))
                    .clearAndSetSemantics { contentDescription = description },
            )
        }
    }
}
