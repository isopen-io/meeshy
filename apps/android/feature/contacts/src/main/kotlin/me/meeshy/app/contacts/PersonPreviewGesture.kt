package me.meeshy.app.contacts

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.model.friend.FriendPreviewRelation
import me.meeshy.sdk.model.friend.FriendsOrder
import me.meeshy.sdk.model.relation.CirclePerson
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.net.api.UserSearchResult
import me.meeshy.ui.haptics.rememberMeeshyHaptics

/**
 * LA PERSONNE DONT L'APERÇU S'OUVRE (vue Amis v3, K1, #22741) : qui elle est, et ce qu'elle est pour moi — son menu en
 * dépend ([FriendPreviewRelation]) : une amie a tout le menu, une personne qui ne l'est pas encore n'a que ses gestes.
 */
internal data class PreviewSubject(
    val person: FriendRequestUser,
    val relation: FriendPreviewRelation = FriendPreviewRelation.FRIEND,
)

/** Une personne de l'annuaire (suggestion, résultat de recherche), telle que l'aperçu la lit. */
internal fun UserSearchResult.previewPerson(): FriendRequestUser = FriendRequestUser(
    id = id,
    username = username,
    displayName = displayName,
    avatar = avatar,
    isOnline = isOnline,
    lastActiveAt = lastActiveAt,
)

/** Ce que la personne est pour moi d'après le contrôle de connexion de sa ligne ; `null` : pas d'aperçu (moi-même). */
internal fun ConnectAction.previewRelation(): FriendPreviewRelation? = when (this) {
    is ConnectAction.Hidden, is ConnectAction.Blocked -> null
    is ConnectAction.Contact -> FriendPreviewRelation.FRIEND
    is ConnectAction.Accept -> FriendPreviewRelation.RECEIVED
    is ConnectAction.Pending -> FriendPreviewRelation.SENT
    else -> FriendPreviewRelation.STRANGER
}

/** L'aperçu d'une ligne de l'annuaire, ou `null` quand elle n'en a pas (moi-même, identifiant absent). */
internal fun DiscoverRow.previewSubject(): PreviewSubject? {
    if (user.id.isBlank()) return null
    return connect.previewRelation()?.let { PreviewSubject(user.previewPerson(), it) }
}

/**
 * La personne d'un lien de cercle, telle que l'aperçu la lit : une amie dès qu'un de mes cercles nous lie ; sinon (lien
 * public ou de communauté) elle n'a que ses gestes. Rien n'est inventé : le décor que la fiche du lien ne sert pas n'y est pas.
 */
internal fun circlePreviewSubject(link: RelationLink, person: CirclePerson?): PreviewSubject = PreviewSubject(
    person = FriendRequestUser(
        id = link.userId,
        username = person?.username.orEmpty(),
        displayName = person?.name,
        avatar = person?.avatarUrl,
    ),
    relation = if (link.effectiveLevel in FriendsOrder.CIRCLES) FriendPreviewRelation.FRIEND else FriendPreviewRelation.STRANGER,
)

/**
 * L'APPUI LONG OUVRE L'APERÇU OÙ QUE LE DOIGT SE POSE (vue Amis v3, K1) : autour des boutons d'une ligne (écrire, photo,
 * accepter, refuser…), un appui long tenu sur l'un d'eux ouvre la carte de la personne au lieu de lancer le bouton.
 *
 * Le geste se lit AVANT les boutons (passe initiale) et ne s'intéresse qu'à un appui qu'un bouton a pris : hors d'un
 * bouton, la ligne garde son propre appui long. Une fois l'aperçu ouvert, la fin du geste est consommée — le bouton sous
 * le doigt ne se déclenche pas au relâcher. Un appui court ou un glissé passent tels quels.
 */
@Composable
internal fun PreviewOnLongPress(
    onPreview: (() -> Unit)?,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val latest by rememberUpdatedState(onPreview)
    val haptics = rememberMeeshyHaptics()
    Box(
        modifier = modifier.pointerInput(Unit) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                val preview = latest ?: return@awaitEachGesture
                val settled = awaitPointerEvent(PointerEventPass.Main)
                if (settled.changes.none { it.id == down.id && it.isConsumed }) return@awaitEachGesture
                val slop = viewConfiguration.touchSlop
                val ended = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                    var held = true
                    while (held) {
                        val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id }
                        held = change != null && change.pressed && (change.position - down.position).getDistance() <= slop
                    }
                    true
                }
                if (ended != null) return@awaitEachGesture
                haptics.medium()
                preview()
                do {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    event.changes.forEach { it.consume() }
                } while (event.changes.any { it.pressed })
            }
        },
    ) {
        content()
    }
}
