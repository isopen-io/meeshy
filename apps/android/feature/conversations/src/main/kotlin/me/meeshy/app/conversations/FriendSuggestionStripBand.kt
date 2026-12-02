package me.meeshy.app.conversations

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.People
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.model.friend.FriendSuggestionStrip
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
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal const val FRIEND_SUGGESTION_BAND_TAG = "friend-suggestion-band"

private val CARD_WIDTH = 164.dp
private val CARD_HEIGHT = 240.dp
private val CARD_BANNER = 60.dp
private val CARD_AVATAR = 56.dp
private val CARD_HEADER = CARD_BANNER + CARD_AVATAR / 2
private val DISMISS_DISC = 24.dp

/** Les gestes d'une carte de la bande ; chacun reçoit l'identifiant de la personne. */
data class FriendSuggestionStripActions(
    val onAdd: (String) -> Unit = {},
    val onCancel: (String) -> Unit = {},
    val onDismiss: (String) -> Unit = {},
    val onOpenProfile: (String) -> Unit = {},
    val onSeeAll: () -> Unit = {},
)

/**
 * La bande de suggestions d'amis du nouvel arrivant (#21316) : un titre, puis une rangée de cartes
 * de verre que ferme la carte « Voir tout ». L'hôte ne la monte que si [cards] n'est pas vide.
 */
@Composable
fun FriendSuggestionStripBand(
    cards: List<FriendSuggestionStrip.Card>,
    actions: FriendSuggestionStripActions,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(vertical = MeeshySpacing.md).testTag(FRIEND_SUGGESTION_BAND_TAG),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Text(
            text = stringResource(R.string.conversations_suggestions_title),
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.padding(horizontal = MeeshySpacing.lg).semantics { heading() },
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = MeeshySpacing.lg),
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            items(cards, key = { it.suggestion.id }, contentType = { "suggestion" }) { card ->
                SuggestionCard(card = card, actions = actions, modifier = Modifier.animateItem())
            }
            item(key = "friend-suggestions-see-all", contentType = "see-all") {
                SeeAllCard(onClick = actions.onSeeAll)
            }
        }
    }
}

/**
 * La carte d'une personne proposée (#21346) : verre teinté de son accent, sa bannière (ou le dégradé
 * de l'accent) en en-tête, le drapeau de son pays quand il diffère de celui du lecteur, sa photo
 * dans le contour qu'elle a équipé, son nom, ses langues, la raison la plus forte, puis Ajouter ou
 * « En attente ». Un toucher ouvre le profil ; la croix écarte. Aucune présence n'y figure.
 */
@Composable
private fun SuggestionCard(
    card: FriendSuggestionStrip.Card,
    actions: FriendSuggestionStripActions,
    modifier: Modifier = Modifier,
) {
    val suggestion = card.suggestion
    val name = suggestion.resolvedName
    val face = remember(suggestion) { suggestion.face }
    val accent = remember(face, name) { friendSuggestionAccent(face, name) }
    val reason = suggestion.primaryReason?.let { friendSuggestionReasonText(it) }
        ?: suggestion.username.takeIf { it.isNotBlank() }?.let { "@$it" }.orEmpty()
    MeeshyGlass(
        tone = MeeshyGlassTone.Theme,
        modifier = modifier.width(CARD_WIDTH).height(CARD_HEIGHT),
        shape = RoundedCornerShape(MeeshyRadius.lg),
        tint = accent,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .clickable(
                    role = Role.Button,
                    onClickLabel = stringResource(R.string.conversations_suggestions_open_profile),
                    onClick = { actions.onOpenProfile(suggestion.id) },
                )
                .padding(bottom = MeeshySpacing.sm),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(modifier = Modifier.fillMaxWidth().height(CARD_HEADER)) {
                FriendSuggestionBanner(face = face, accent = accent, modifier = Modifier.fillMaxWidth().height(CARD_BANNER))
                FriendSuggestionCountryFlag(face = face, modifier = Modifier.align(Alignment.TopStart).padding(MeeshySpacing.sm))
                MeeshyAvatar(
                    name = name,
                    modifier = Modifier.align(Alignment.BottomCenter).decorative(),
                    size = CARD_AVATAR,
                    containerColor = accent,
                    imageUrl = suggestion.avatarUrl,
                    decorRing = suggestion.avatarRing,
                )
            }
            Column(
                modifier = Modifier.fillMaxWidth().weight(1f).padding(horizontal = MeeshySpacing.sm),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
            ) {
                Text(
                    text = name,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                FriendSuggestionLanguageBadges(face = face)
                Text(
                    text = reason,
                    style = MaterialTheme.typography.labelSmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    textAlign = TextAlign.Center,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            ConnectControl(
                action = if (card.state == FriendSuggestionStrip.CardState.Pending) ConnectAction.Pending else ConnectAction.Connect,
                userName = name,
                onAdd = { actions.onAdd(suggestion.id) },
                onAccept = {},
                onDecline = {},
                onCancel = { actions.onCancel(suggestion.id) },
                accent = accent,
            )
        }
        IconButton(
            onClick = { actions.onDismiss(suggestion.id) },
            modifier = Modifier.align(Alignment.TopEnd),
        ) {
            Box(
                modifier = Modifier
                    .size(DISMISS_DISC)
                    .clip(CircleShape)
                    .background(MeeshyTheme.tokens.backgroundPrimary.copy(alpha = MeeshyOpacity.heavy)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = MeeshyIcons.Close,
                    contentDescription = stringResource(R.string.conversations_suggestions_dismiss_a11y, name),
                    tint = MeeshyTheme.tokens.textPrimary,
                    modifier = Modifier.size(MeeshyIconSize.xs),
                )
            }
        }
    }
}

@Composable
private fun SeeAllCard(onClick: () -> Unit) {
    MeeshyGlass(
        tone = MeeshyGlassTone.Theme,
        modifier = Modifier.width(CARD_WIDTH).height(CARD_HEIGHT),
        shape = RoundedCornerShape(MeeshyRadius.lg),
        tint = MeeshyPalette.Indigo500,
    ) {
        Column(
            modifier = Modifier
                .matchParentSize()
                .clickable(role = Role.Button, onClick = onClick)
                .padding(MeeshySpacing.md),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm, Alignment.CenterVertically),
        ) {
            Icon(
                imageVector = Icons.Filled.People,
                contentDescription = null,
                tint = MeeshyPalette.Indigo500,
                modifier = Modifier.size(MeeshyIconSize.xxxl),
            )
            Text(
                text = stringResource(R.string.conversations_suggestions_see_all),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyPalette.Indigo500,
                textAlign = TextAlign.Center,
            )
        }
    }
}
