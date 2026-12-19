package me.meeshy.app.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerOneLineGeometry
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.R as UiR

/**
 * (+) devenu × pendant la prise (iOS `ComposerRecordingCancelDoor`, I3) : toucher annule la prise ; l'appui long ajoute une
 * image de la photothèque (I5), avec son action TalkBack nommée. C'est une porte à deux gestes du kit de la ligne, posée sur
 * le verre et à la taille de (+).
 */
@Composable
internal fun ComposerRecordingCancelDoor(onCancel: () -> Unit, onLibrary: (() -> Unit)?) {
    ComposerHoldDoor(
        icon = MeeshyIcons.Close,
        label = stringResource(UiR.string.composer_recording_cancel),
        tint = MeeshyTheme.tokens.error,
        onTap = onCancel,
        modifier = Modifier
            .size(ComposerOneLineGeometry.SIDE_DOOR_DP.dp)
            .composerInnerGlass(CircleShape),
        holdLabel = stringResource(R.string.composer_recording_add_image),
        onHold = onLibrary,
    )
}

/**
 * La rangée d'une prise dans un composeur FERMÉ (conversation terminée, E2EE, lecture seule) : le × seul, à la place de
 * (+), pour jeter la prise. Ni champ, ni @, ni baguette, ni photothèque, ni Envoyer : l'avis en dessous dit que rien ne
 * part, et la ligne ne le contredit pas.
 */
@Composable
internal fun ComposerClosedRecordingRow(onCancel: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = ComposerOneLineGeometry.ROW_INSET_DP.dp, vertical = MeeshySpacing.smPlus),
    ) {
        ComposerRecordingCancelDoor(onCancel = onCancel, onLibrary = null)
    }
}
