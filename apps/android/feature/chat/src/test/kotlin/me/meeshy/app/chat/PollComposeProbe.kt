package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import me.meeshy.sdk.model.poll.PollComposition

/** Le vrai formulaire de sondage sur un brouillon de test, pour les témoins du panneau qui ouvrent l'onglet Sondage. */
@Composable
internal fun PollComposeProbe(onSend: () -> Unit) {
    var composition by remember { mutableStateOf(PollComposition(clientMessageId = "cid_1")) }
    PollComposeForm(composition = composition, accent = Color.Blue, onEdit = { composition = composition.edited(it) }, onSend = onSend)
}
