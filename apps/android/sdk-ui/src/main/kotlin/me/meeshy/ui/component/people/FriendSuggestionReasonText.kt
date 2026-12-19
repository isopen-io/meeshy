package me.meeshy.ui.component.people

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import java.util.Locale
import me.meeshy.sdk.model.friend.FriendSuggestionReason
import me.meeshy.ui.R

/**
 * La phrase d'une raison de suggestion (#21314), dans la langue de l'interface : la SEULE traduction
 * des raisons, partagée par la bande de la liste de conversations et par la vue Amis.
 */
@Composable
public fun friendSuggestionReasonText(reason: FriendSuggestionReason): String = when (reason) {
    FriendSuggestionReason.InYourContacts -> stringResource(R.string.friend_suggestion_reason_in_your_contacts)
    FriendSuggestionReason.HasYouInContacts -> stringResource(R.string.friend_suggestion_reason_has_you_in_contacts)
    is FriendSuggestionReason.MutualFriends ->
        pluralStringResource(R.plurals.friend_suggestion_reason_mutual_friends, reason.count, reason.count)
    is FriendSuggestionReason.InAFriendsContacts ->
        pluralStringResource(R.plurals.friend_suggestion_reason_in_a_friends_contacts, reason.count, reason.count)
    FriendSuggestionReason.CloseCircleChain -> stringResource(R.string.friend_suggestion_reason_close_circle_chain)
    is FriendSuggestionReason.SharedCommunity -> {
        val name = reason.communityName
        if (name != null) {
            stringResource(R.string.friend_suggestion_reason_shared_community_named, name)
        } else {
            pluralStringResource(R.plurals.friend_suggestion_reason_shared_communities, reason.count, reason.count)
        }
    }
    is FriendSuggestionReason.SharedLanguage -> {
        val interfaceLocale: Locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
        stringResource(
            R.string.friend_suggestion_reason_shared_language,
            sharedLanguageName(reason.languages.firstOrNull().orEmpty(), interfaceLocale),
        )
    }
}

/** Le nom d'une langue partagée, dit dans la langue de l'interface ; le code brut si la plateforme ne le connaît pas. */
internal fun sharedLanguageName(code: String, interfaceLocale: Locale): String =
    Locale.forLanguageTag(code).getDisplayLanguage(interfaceLocale).ifBlank { code }
