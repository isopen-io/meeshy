package me.meeshy.ui.component.bubble

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import me.meeshy.ui.R
import me.meeshy.ui.icons.MeeshyIcons

/**
 * **Pourquoi un envoi échoué ne se renvoie pas** : le lieu d'un fichier ne peut pas être retiré (#13550), ou son média s'est
 * perdu sur l'appareil (#13554). Dans les deux cas la bulle le DIT, et son geste n'est plus « renvoyer » — le même échec
 * reviendrait à chaque essai — mais « retirer », pour que l'auteur choisisse de nouveau le fichier. Partagé par la bulle
 * standard et la rangée plate. Le droit de joindre ce type de pièce manque (#16053) : la bulle le DIT aussi, mais son geste reste
 * « renvoyer », car le droit peut venir. De même une pièce du Kernel que le réseau a coupée (#26549) : elle n'attend pas en
 * file, l'auteur la renvoie quand il a du réseau ; si c'est le serveur qui ne l'a pas prise (#26580), la bulle parle du serveur,
 * pas du réseau ; s'il la refuse, elle dit pourquoi et son geste est « retirer ». Le compte a déjà son maximum d'appareils chiffrés (#18976) : la bulle dit
 * où en retirer un (« Mes appareils chiffrés »), et son geste reste « renvoyer ».
 */
internal enum class BubbleFailure {
    RETRY,
    LOCATION_REFUSED,
    MEDIA_LOST,
    MEDIA_REFUSED,
    MEDIA_TOO_LARGE,
    ATTACHMENT_RIGHT,
    ONLINE_ONLY,
    SERVER_UNAVAILABLE,
    ENCRYPTED_DEVICE_LIMIT,
    ;

    val removes: Boolean
        get() = this == LOCATION_REFUSED || this == MEDIA_LOST || this == MEDIA_REFUSED || this == MEDIA_TOO_LARGE

    /** La bulle dit pourquoi elle n'est pas partie : tout échec sauf celui qu'un essai répare. */
    val explains: Boolean get() = this != RETRY

    companion object {
        fun of(content: BubbleContent): BubbleFailure = when {
            content.isLocationRefused -> LOCATION_REFUSED
            content.isMediaLost -> MEDIA_LOST
            content.isMediaTooLarge -> MEDIA_TOO_LARGE
            content.isMediaRefused -> MEDIA_REFUSED
            content.isAttachmentRightRefused -> ATTACHMENT_RIGHT
            content.isOnlineOnly -> ONLINE_ONLY
            content.isServerUnavailable -> SERVER_UNAVAILABLE
            content.isEndToEndDeviceLimit -> ENCRYPTED_DEVICE_LIMIT
            else -> RETRY
        }
    }
}

internal object BubbleFailedTap {
    fun icon(failure: BubbleFailure): ImageVector = if (failure.removes) MeeshyIcons.Close else MeeshyIcons.Refresh

    @Composable
    fun label(failure: BubbleFailure): String =
        stringResource(if (failure.removes) R.string.bubble_failed_location_remove else R.string.bubble_failed_retry)
}

/** La phrase qui dit pourquoi le message n'est pas parti et ce qu'il reste à faire ; rien pour un échec qu'un essai répare. */
@Composable
internal fun BubbleFailureCaption(failure: BubbleFailure, color: Color, modifier: Modifier = Modifier) {
    val text = when (failure) {
        BubbleFailure.RETRY -> return
        BubbleFailure.LOCATION_REFUSED -> R.string.bubble_failed_location_refused
        BubbleFailure.MEDIA_LOST -> R.string.bubble_failed_media_lost
        BubbleFailure.MEDIA_REFUSED -> R.string.bubble_failed_media_refused
        BubbleFailure.MEDIA_TOO_LARGE -> R.string.bubble_failed_media_too_large
        BubbleFailure.ATTACHMENT_RIGHT -> R.string.bubble_failed_attachment_right
        BubbleFailure.ONLINE_ONLY -> R.string.bubble_failed_kernel_online_only
        BubbleFailure.SERVER_UNAVAILABLE -> R.string.bubble_failed_kernel_server_unavailable
        BubbleFailure.ENCRYPTED_DEVICE_LIMIT -> R.string.bubble_failed_e2ee_device_limit
    }
    Text(
        text = stringResource(text),
        style = MaterialTheme.typography.labelSmall,
        color = color,
        modifier = modifier,
    )
}
