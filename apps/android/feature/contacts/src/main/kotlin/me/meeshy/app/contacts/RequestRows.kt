package me.meeshy.app.contacts

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.friend.avatarRing
import me.meeshy.sdk.model.friend.resolvedName
import me.meeshy.sdk.model.friend.servedPresence
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.requestedLevel
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.people.RequestAnswerPills
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.circles.tint
import me.meeshy.ui.format.RelativeTimeLongText
import me.meeshy.ui.format.rememberRelativeTimeLongStrings
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/** Cible tactile du bouton rond d'une demande envoyée (« annuler »). */
internal val RequestActionSize = 48.dp

private const val NEUTRAL_ALPHA = 0.15f

/** Le repère de test d'une ligne de demande, suivi de l'identifiant de la demande. */
internal const val REQUEST_ROW_TAG = "friends.request.row."

/**
 * Une demande REÇUE (iso `FriendRequestRow` iOS, #22108), en ligne plate comme celle d'un ami : avatar
 * dans le contour qu'elle a équipé, nom, @identifiant, message de la demande (2 lignes) ou
 * l'intention par défaut, ancienneté relative longue, et, sous le texte, ses deux réponses EN TOUTES LETTRES (vue Amis
 * v3, O2) : « Refuser » en pastille douce puis « Accepter » en pastille principale ([RequestAnswerPills]).
 * Un appui long, où que le doigt se pose, ouvre l'aperçu de la personne ([onPreview], K1).
 */
@Composable
internal fun ReceivedRequestRow(
    request: FriendRequest,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onOpenProfile: () -> Unit,
    modifier: Modifier = Modifier,
    onPreview: (() -> Unit)? = null,
) {
    val name = request.sender.displayLabel()
    RequestRowFrame(
        requestId = request.id,
        user = request.sender,
        userId = request.senderId,
        name = name,
        createdAt = request.createdAt,
        subtitle = request.personalMessage(),
        level = request.raisedLevel(),
        levelCaption = R.string.circles_requests_incoming,
        onOpenProfile = onOpenProfile,
        modifier = modifier,
        onPreview = onPreview,
        below = {
            RequestAnswerPills(
                acceptLabel = stringResource(R.string.circles_requests_accept),
                declineLabel = stringResource(R.string.circles_requests_decline),
                acceptDescription = stringResource(R.string.contacts_requests_accept_a11y, name),
                declineDescription = stringResource(R.string.contacts_requests_reject_a11y, name),
                onAccept = onAccept,
                onDecline = onDecline,
            )
        },
    )
}

/**
 * Une demande ENVOYÉE (iso `FriendRequestRow` iOS, #22108) : avatar, nom, @identifiant, ancienneté, et UN rond « annuler ».
 * Aucune pastille « En attente » : le sous-titre de la section le dit déjà.
 */
@Composable
internal fun SentRequestRow(
    request: FriendRequest,
    onCancel: () -> Unit,
    onOpenProfile: () -> Unit,
    modifier: Modifier = Modifier,
    onPreview: (() -> Unit)? = null,
) {
    val name = request.receiver.displayLabel()
    RequestRowFrame(
        requestId = request.id,
        user = request.receiver,
        userId = request.receiverId,
        name = name,
        createdAt = request.createdAt,
        subtitle = null,
        level = request.raisedLevel(),
        levelCaption = R.string.circles_requests_outgoing,
        onOpenProfile = onOpenProfile,
        modifier = modifier,
        onPreview = onPreview,
    ) {
        RoundRequestAction(
            icon = MeeshyIcons.Close,
            description = stringResource(R.string.contacts_requests_cancel_a11y, name),
            background = Modifier.background(MeeshyTheme.tokens.textMuted.copy(alpha = NEUTRAL_ALPHA)),
            tint = MeeshyTheme.tokens.textMuted,
            onClick = onCancel,
        )
    }
}

@Composable
private fun RoundRequestAction(
    icon: ImageVector,
    description: String,
    background: Modifier,
    tint: Color,
    onClick: () -> Unit,
) {
    IconButton(
        onClick = onClick,
        modifier = Modifier
            .size(RequestActionSize)
            .clip(CircleShape)
            .then(background),
    ) {
        Icon(icon, contentDescription = description, tint = tint, modifier = Modifier.size(18.dp))
    }
}

/**
 * Le cadre d'une ligne de demande : la ligne entière ouvre le profil, un appui long ouvre l'aperçu ([onPreview]) — y
 * compris tenu sur un de ses boutons ([PreviewOnLongPress]). [actions] se pose au bout de la ligne, [below] sous le texte.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RequestRowFrame(
    requestId: String,
    user: FriendRequestUser?,
    userId: String,
    name: String,
    createdAt: String?,
    subtitle: String?,
    level: RelationLevel?,
    levelCaption: Int,
    onOpenProfile: () -> Unit,
    modifier: Modifier = Modifier,
    onPreview: (() -> Unit)? = null,
    below: (@Composable () -> Unit)? = null,
    actions: @Composable () -> Unit = {},
) {
    val age = requestAge(createdAt)
    val accent = remember(userId, name) {
        hexColor(DynamicColorGenerator.colorForName(userId.ifBlank { name }), MeeshyPalette.Indigo500)
    }
    val ring = remember(user) { user?.avatarRing }
    val presence = rememberPresence(userId, user?.servedPresence())
    val previewLabel = stringResource(R.string.contacts_preview_a11y)
    val haptics = rememberMeeshyHaptics()
    Row(
        modifier = modifier
            .fillMaxWidth()
            .testTag(REQUEST_ROW_TAG + requestId)
            .combinedClickable(
                enabled = userId.isNotBlank(),
                onLongClickLabel = previewLabel.takeIf { onPreview != null },
                onLongClick = onPreview?.let { preview ->
                    {
                        haptics.medium()
                        preview()
                    }
                },
                onClick = onOpenProfile,
            )
            .padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        MeeshyAvatar(
            name = name,
            context = AvatarContext.UserListItem,
            containerColor = accent,
            presence = presence,
            imageUrl = user?.avatar,
            decorRing = ring,
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            user?.username?.takeIf { it.isNotBlank() }?.let {
                Text(
                    text = "@$it",
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            subtitle?.let {
                Text(
                    text = it,
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            level?.let {
                Text(
                    text = stringResource(levelCaption, levelTitle(it, null)),
                    style = MaterialTheme.typography.labelMedium,
                    color = it.tint(),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            age?.let {
                Text(
                    text = it,
                    style = MaterialTheme.typography.labelSmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 1,
                )
            }
            below?.let { answers ->
                PreviewOnLongPress(onPreview = onPreview, modifier = Modifier.padding(top = 4.dp)) { answers() }
            }
        }
        Spacer(Modifier.width(12.dp))
        PreviewOnLongPress(onPreview = onPreview) {
            Row(horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                actions()
            }
        }
    }
}

/** L'ancienneté relative LONGUE (« il y a 5 min », « hier »…) ; `null` quand la date n'est pas lisible. */
@Composable
private fun requestAge(createdAt: String?): String? {
    val strings = rememberRelativeTimeLongStrings()
    val locale: Locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    return remember(createdAt, strings, locale) {
        val millis = createdAt?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: return@remember null
        RelativeTimeLongText.long(millis, System.currentTimeMillis(), ZoneId.systemDefault(), locale, strings)
    }
}

/** Le cran que vise une demande de montée (#13938) ; une demande d'Ami (sens historique) ou illisible reste simple. */
private fun FriendRequest.raisedLevel(): RelationLevel? = requestedLevel?.takeUnless { it == RelationLevel.FRIEND }

private fun FriendRequestUser?.displayLabel(): String = this?.resolvedName?.takeIf { it.isNotBlank() } ?: "?"
