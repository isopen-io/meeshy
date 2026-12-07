package me.meeshy.app.contacts

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.friend.FriendSuggestionFace
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.people.ConnectControl
import me.meeshy.ui.component.people.FriendSuggestionBanner
import me.meeshy.ui.component.people.FriendSuggestionCountryFlag
import me.meeshy.ui.component.people.FriendSuggestionLanguageBadges
import me.meeshy.ui.component.people.friendSuggestionAccent
import me.meeshy.ui.component.people.friendSuggestionReasonText
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Une personne proposée (#21346), sur UNE ligne de verre teintée de son accent, comme `FriendSuggestionRow` iOS
 * (#21930) : sa photo dans le contour qu'elle a équipé, son nom, le drapeau de son pays quand il diffère de celui du
 * lecteur, la raison la plus forte et ses langues sous le nom, puis « Écrire », le contrôle de connexion et « écarter ». Toucher
 * l'identité ouvre le profil ; un appui long, sur l'identité comme sur ses boutons, ouvre l'aperçu de la personne (vue
 * Amis v3, K1). Aucune présence n'y figure : le contrat n'en sert pas.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun SuggestionRow(row: DiscoverRow, actions: FriendsTabActions, modifier: Modifier = Modifier) {
    val user = row.user
    val previewLabel = stringResource(R.string.contacts_preview_a11y)
    val haptics = rememberMeeshyHaptics()
    val onPreview: (() -> Unit)? = row.previewSubject()?.let { subject -> { actions.onPreview(subject) } }
    val name = user.displayName?.takeIf { it.isNotBlank() } ?: user.username.ifBlank { "?" }
    val face = remember(row.suggestion) { row.suggestion?.face ?: FriendSuggestionFace() }
    val accent = remember(face, name) { friendSuggestionAccent(face, name) }
    val reason = row.reason?.let { friendSuggestionReasonText(it) }
    MeeshyGlass(
        modifier = modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg),
        shape = RoundedCornerShape(MeeshyRadius.lg),
        tint = accent,
        tone = MeeshyGlassTone.Theme,
    ) {
        FriendSuggestionBanner(face = face, accent = accent, modifier = Modifier.matchParentSize().alpha(MeeshyOpacity.medium))
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.md, top = MeeshySpacing.xs, bottom = MeeshySpacing.xs),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .combinedClickable(
                        enabled = user.id.isNotBlank(),
                        role = Role.Button,
                        onClickLabel = stringResource(R.string.contacts_discover_view_profile),
                        onLongClickLabel = previewLabel.takeIf { onPreview != null },
                        onLongClick = onPreview?.let { preview ->
                            {
                                haptics.medium()
                                preview()
                            }
                        },
                        onClick = { actions.onOpenProfile(user.id) },
                    )
                    .padding(vertical = MeeshySpacing.xs),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            ) {
                MeeshyAvatar(
                    name = name,
                    context = AvatarContext.UserListItem,
                    modifier = Modifier.decorative(),
                    containerColor = accent,
                    imageUrl = user.avatar,
                    userId = user.id.ifBlank { null },
                    decorRing = row.suggestion?.avatarRing,
                )
                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
                    ) {
                        Text(
                            text = name,
                            fontSize = MeeshyFontSize.label,
                            fontWeight = FontWeight.SemiBold,
                            color = MeeshyTheme.tokens.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        FriendSuggestionCountryFlag(face = face)
                    }
                    Text(
                        text = reason ?: "@${user.username}",
                        fontSize = MeeshyFontSize.small,
                        color = MeeshyTheme.tokens.textSecondary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    FriendSuggestionLanguageBadges(face = face)
                }
            }
            PreviewOnLongPress(onPreview = onPreview) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    WriteButton(name = name, accent = accent, enabled = user.id.isNotBlank(), onClick = { actions.onWrite(user.id) })
                    ConnectControl(
                        action = row.connect,
                        userName = name,
                        accent = accent,
                        onAdd = { actions.onAdd(user.id) },
                        onAccept = { actions.onAcceptUser(user.id) },
                        onDecline = { actions.onDeclineUser(user.id) },
                        onCancel = { actions.onCancelUser(user.id) },
                    )
                    IconButton(onClick = { actions.onDismissSuggestion(user.id) }) {
                        Icon(
                            imageVector = MeeshyIcons.Close,
                            contentDescription = stringResource(R.string.contacts_friends_dismiss_a11y, name),
                            tint = MeeshyTheme.tokens.textSecondary,
                            modifier = Modifier.size(MeeshyIconSize.md),
                        )
                    }
                }
            }
        }
    }
}

/** « Écrire » (#21341) : ouvre la conversation directe avec la personne, sans attendre qu'elle soit une amie. */
@Composable
private fun WriteButton(name: String, accent: Color, enabled: Boolean, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled) {
        Box(
            modifier = Modifier.size(WRITE_DISC).clip(CircleShape).background(accent.copy(alpha = MeeshyOpacity.light)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = MeeshyIcons.Chat,
                contentDescription = stringResource(R.string.contacts_friends_write_a11y, name),
                tint = accent,
                modifier = Modifier.size(MeeshyIconSize.md),
            )
        }
    }
}

private val WRITE_DISC = 32.dp
