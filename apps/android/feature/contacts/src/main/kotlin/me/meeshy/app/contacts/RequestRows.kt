package me.meeshy.app.contacts

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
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
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.circles.tint
import me.meeshy.ui.format.RelativeTimeLongText
import me.meeshy.ui.format.rememberRelativeTimeLongStrings
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/** Cible tactile des boutons ronds d'une demande : refuser, accepter, annuler. */
internal val RequestActionSize = 48.dp

private const val ACTION_ALPHA = 0.15f

/**
 * Une demande REÇUE (iso `FriendRequestRow` iOS, #22117) : la ligne plate d'un ami — avatar dans le contour qu'elle a
 * équipé et sa présence servie, nom, @identifiant, message de la demande (2 lignes), cran visé, ancienneté — et deux
 * ronds de 48 dp : croix neutre (refuser) puis coche verte (accepter).
 */
@Composable
internal fun ReceivedRequestRow(
    request: FriendRequest,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onOpenProfile: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val name = request.sender.displayLabel()
    RequestRowFrame(
        user = request.sender,
        userId = request.senderId,
        name = name,
        createdAt = request.createdAt,
        subtitle = request.personalMessage(),
        level = request.raisedLevel(),
        levelCaption = R.string.circles_requests_incoming,
        onOpenProfile = onOpenProfile,
        modifier = modifier,
    ) {
        RoundRequestAction(
            icon = MeeshyIcons.Close,
            description = stringResource(R.string.contacts_requests_reject_a11y, name),
            tint = MeeshyTheme.tokens.textSecondary,
            onClick = onDecline,
        )
        RoundRequestAction(
            icon = MeeshyIcons.Check,
            description = stringResource(R.string.contacts_requests_accept_a11y, name),
            tint = MeeshyPalette.Success,
            onClick = onAccept,
        )
    }
}

/**
 * Une demande ENVOYÉE (#22117) : la même ligne plate, et un seul rond de 48 dp — la croix qui annule. Aucune capsule
 * « En attente » : le sous-titre de la section le dit déjà.
 */
@Composable
internal fun SentRequestRow(
    request: FriendRequest,
    onCancel: () -> Unit,
    onOpenProfile: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val name = request.receiver.displayLabel()
    RequestRowFrame(
        user = request.receiver,
        userId = request.receiverId,
        name = name,
        createdAt = request.createdAt,
        subtitle = null,
        level = request.raisedLevel(),
        levelCaption = R.string.circles_requests_outgoing,
        onOpenProfile = onOpenProfile,
        modifier = modifier,
    ) {
        RoundRequestAction(
            icon = MeeshyIcons.Close,
            description = stringResource(R.string.contacts_requests_cancel_a11y, name),
            tint = MeeshyTheme.tokens.textSecondary,
            onClick = onCancel,
        )
    }
}

/** Un rond de 48 dp à glyphe, voilé de sa propre teinte (iso `roundButton` iOS). */
@Composable
private fun RoundRequestAction(icon: ImageVector, description: String, tint: Color, onClick: () -> Unit) {
    IconButton(
        onClick = onClick,
        modifier = Modifier
            .size(RequestActionSize)
            .clip(CircleShape)
            .background(tint.copy(alpha = ACTION_ALPHA)),
    ) {
        Icon(icon, contentDescription = description, tint = tint, modifier = Modifier.size(18.dp))
    }
}

/**
 * La coque de `FriendRow` (#22117) : l'identité tactile ouvre le profil (avatar sous son contour et sa présence, les
 * lignes de texte), les ronds d'action à droite. Aucun verre : la ligne se pose à plat, comme mes amis au-dessus.
 */
@Composable
private fun RequestRowFrame(
    user: FriendRequestUser?,
    userId: String,
    name: String,
    createdAt: String?,
    subtitle: String?,
    level: RelationLevel?,
    levelCaption: Int,
    onOpenProfile: () -> Unit,
    modifier: Modifier = Modifier,
    actions: @Composable () -> Unit,
) {
    val age = requestAge(createdAt)
    val accent = remember(userId, name) {
        hexColor(DynamicColorGenerator.colorForName(userId.ifBlank { name }), MeeshyPalette.Indigo500)
    }
    val ring = remember(user) { user?.avatarRing }
    val presence = rememberPresence(userId.ifBlank { null }, user?.servedPresence())
    Row(modifier = modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(
            modifier = Modifier
                .weight(1f)
                .clickable(enabled = userId.isNotBlank(), role = Role.Button, onClick = onOpenProfile)
                .padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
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
            RequestTexts(user = user, name = name, subtitle = subtitle, level = level, levelCaption = levelCaption, age = age)
        }
        Row(
            modifier = Modifier.padding(end = MeeshySpacing.sm),
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            actions()
        }
    }
}

@Composable
private fun RowScope.RequestTexts(
    user: FriendRequestUser?,
    name: String,
    subtitle: String?,
    level: RelationLevel?,
    levelCaption: Int,
    age: String?,
) {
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
                color = MeeshyTheme.tokens.textMuted,
                maxLines = 1,
            )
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
