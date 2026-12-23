package me.meeshy.sdk.model.friend

import java.util.Locale
import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.LanguageData
import me.meeshy.sdk.model.LanguageInfo
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.links.countryFlag
import me.meeshy.sdk.model.theme.HexColor
import me.meeshy.sdk.model.TolerantServedProfileDecorSerializer

/**
 * Ce qui relie le lecteur à une personne proposée (#21314), miroir de
 * `FriendSuggestionReason` (`packages/shared/types/friend-suggestions.ts`). [strength] range les
 * raisons de la plus forte (0) à la plus faible, dans l'ordre de `FRIEND_SUGGESTION_REASON_KINDS`.
 */
sealed interface FriendSuggestionReason {
    val strength: Int

    data object InYourContacts : FriendSuggestionReason {
        override val strength: Int = 0
    }

    data object HasYouInContacts : FriendSuggestionReason {
        override val strength: Int = 1
    }

    data class MutualFriends(val count: Int) : FriendSuggestionReason {
        override val strength: Int = 2
    }

    data class InAFriendsContacts(val count: Int) : FriendSuggestionReason {
        override val strength: Int = 3
    }

    /** Un Proche (ou Sang) d'un Proche d'un Proche du lecteur : trois liens d'au moins Proche. */
    data object CloseCircleChain : FriendSuggestionReason {
        override val strength: Int = 4
    }

    data class SharedCommunity(val count: Int, val communityName: String?) : FriendSuggestionReason {
        override val strength: Int = 5
    }

    data class SharedLanguage(val languages: List<String>) : FriendSuggestionReason {
        override val strength: Int = 6
    }
}

/**
 * Une raison telle qu'elle voyage : plate et tolérante. Une `kind` que ce client ne connaît pas, ou
 * une raison dont un champ requis manque, se lit `null` par [toReason] et s'ignore — une raison
 * ajoutée par la passerelle ne casse jamais le décodage d'une liste.
 */
@Serializable
data class FriendSuggestionReasonWire(
    val kind: String = "",
    val count: Int? = null,
    val communityName: String? = null,
    val languages: List<String>? = null,
) {
    fun toReason(): FriendSuggestionReason? = when (kind) {
        KIND_IN_YOUR_CONTACTS -> FriendSuggestionReason.InYourContacts
        KIND_HAS_YOU_IN_CONTACTS -> FriendSuggestionReason.HasYouInContacts
        KIND_MUTUAL_FRIENDS -> count?.takeIf { it > 0 }?.let { FriendSuggestionReason.MutualFriends(it) }
        KIND_IN_A_FRIENDS_CONTACTS -> count?.takeIf { it > 0 }?.let { FriendSuggestionReason.InAFriendsContacts(it) }
        KIND_CLOSE_CIRCLE_CHAIN -> FriendSuggestionReason.CloseCircleChain
        KIND_SHARED_COMMUNITY ->
            count?.takeIf { it > 0 }?.let { FriendSuggestionReason.SharedCommunity(it, communityName?.takeIf(String::isNotBlank)) }
        KIND_SHARED_LANGUAGE ->
            languages?.filter(String::isNotBlank)?.takeIf { it.isNotEmpty() }?.let { FriendSuggestionReason.SharedLanguage(it) }
        else -> null
    }

    companion object {
        const val KIND_IN_YOUR_CONTACTS: String = "in-your-contacts"
        const val KIND_HAS_YOU_IN_CONTACTS: String = "has-you-in-contacts"
        const val KIND_MUTUAL_FRIENDS: String = "mutual-friends"
        const val KIND_IN_A_FRIENDS_CONTACTS: String = "in-a-friends-contacts"
        const val KIND_CLOSE_CIRCLE_CHAIN: String = "close-circle-chain"
        const val KIND_SHARED_COMMUNITY: String = "shared-community"
        const val KIND_SHARED_LANGUAGE: String = "shared-language"
    }
}

/**
 * Une personne de la file des suggestions (les 100 dernières disponibles, #26118), avec de quoi dessiner sa carte : ce que sa fiche publique
 * montre déjà ([languages], [bannerUrl], [accentColor], [profileDecor]) et son pays ([countryCode])
 * SEULEMENT quand il diffère de celui du lecteur. Un champ absent (ancienne passerelle, ligne de
 * cache d'un build précédent) se lit vide ou `null`. Aucune présence ne voyage avec elle : le
 * contrat n'a pas de champ pour.
 */
@Serializable
data class FriendSuggestion(
    val id: String,
    val username: String = "",
    val displayName: String = "",
    val avatarUrl: String? = null,
    val reasons: List<FriendSuggestionReasonWire> = emptyList(),
    val languages: List<String> = emptyList(),
    val countryCode: String? = null,
    val bannerUrl: String? = null,
    val accentColor: String? = null,
    @Serializable(with = TolerantServedProfileDecorSerializer::class)
    val profileDecor: ServedProfileDecor? = null,
    /** Le jour UTC (`AAAA-MM-JJ`) où la personne a été proposée ; `null` = passerelle, ou cache, d'avant #26118. */
    val suggestedOn: String? = null,
) {
    /** Le contour d'avatar équipé, tel que la fiche publique le sert ; `null` = aucun. */
    val avatarRing: ServedProfileDecorItem? get() = profileDecor?.avatarRing

    /** Ce que la carte et la ligne dessinent autour du nom : langues, pays, bannière, accent servi. */
    val face: FriendSuggestionFace get() = FriendSuggestionFace.of(this)

    /** Le nom à afficher : le nom public, sinon l'identifiant, sinon « ? ». */
    val resolvedName: String
        get() = displayName.takeIf { it.isNotBlank() } ?: username.ifBlank { "?" }

    /** La raison à AFFICHER quand il n'y a de place que pour une : la plus forte ; `null` si aucune n'est connue. */
    val primaryReason: FriendSuggestionReason?
        get() = FriendSuggestionReasons.primary(reasons.mapNotNull { it.toReason() })
}

/** Une langue déclarée par la personne : son code normalisé et sa fiche du catalogue (`null` = code hors catalogue). */
data class FriendSuggestionLanguage(val code: String, val info: LanguageInfo?) {
    /** Ce que la puce écrit : le drapeau du catalogue, sinon le code en capitales. */
    val badge: String get() = info?.flag ?: code.uppercase()

    /** Le nom de la langue dans sa propre écriture, pour TalkBack. */
    val spokenName: String get() = LanguageData.autonym(code)

    /** La couleur de famille de la langue (hex sans `#`). */
    val colorHex: String get() = LanguageData.colorHex(code)
}

/**
 * Le visage d'une suggestion (#21346) — la projection PURE de ce que la passerelle sert, partagée
 * par la carte de la bande et la ligne de la vue Amis : [MAX_LANGUAGES] puces de langue au plus puis
 * « +n », le drapeau du pays quand il est servi (donc différent de celui du lecteur), la bannière et
 * l'accent servis. Aucune couleur n'est calculée ici : sans [accentHex], l'écran retombe sur la
 * couleur déterministe du nom.
 */
data class FriendSuggestionFace(
    val languages: List<FriendSuggestionLanguage> = emptyList(),
    val moreLanguages: Int = 0,
    val countryCode: String? = null,
    val countryFlag: String? = null,
    val bannerUrl: String? = null,
    val accentHex: String? = null,
) {
    /** Le nom du pays dans la langue de l'interface ; le code si la plateforme ne le connaît pas, `null` sans pays. */
    fun countryName(interfaceLocale: Locale): String? {
        val code = countryCode ?: return null
        return Locale.Builder().setRegion(code).build().getDisplayCountry(interfaceLocale).ifBlank { code }
    }

    companion object {
        const val MAX_LANGUAGES: Int = 2

        fun of(suggestion: FriendSuggestion): FriendSuggestionFace {
            val codes = suggestion.languages.map { it.trim().lowercase() }.filter(String::isNotEmpty).distinct()
            val country = suggestion.countryCode?.trim()?.uppercase()?.takeIf { countryFlag(it).isNotEmpty() }
            return FriendSuggestionFace(
                languages = codes.take(MAX_LANGUAGES).map { FriendSuggestionLanguage(it, LanguageData.info(it)) },
                moreLanguages = (codes.size - MAX_LANGUAGES).coerceAtLeast(0),
                countryCode = country,
                countryFlag = country?.let(::countryFlag),
                bannerUrl = suggestion.bannerUrl?.trim()?.takeIf(String::isNotEmpty),
                accentHex = suggestion.accentColor?.trim()?.takeIf { HexColor.parse(it) != null },
            )
        }
    }
}

/** La charge de `GET /directory/suggestions` : la sélection du jour, dans l'ordre servi. */
@Serializable
data class FriendSuggestionsPayload(
    val day: String = "",
    val dailyLimit: Int = 0,
    val refreshesAt: String? = null,
    val suggestions: List<FriendSuggestion> = emptyList(),
)

/** Miroir de `primarySuggestionReason` (`packages/shared/types/friend-suggestions.ts`). */
object FriendSuggestionReasons {
    fun primary(reasons: List<FriendSuggestionReason>): FriendSuggestionReason? = reasons.minByOrNull { it.strength }
}

/**
 * La pastille du bouton Amis des en-têtes Chats et Feed (#21316) : le nombre de demandes d'amis
 * reçues en attente, plafonné ; `null` = pas de pastille.
 */
object FriendRequestsBadge {
    private const val CAP = 99

    fun text(pendingReceived: Int): String? = when {
        pendingReceived <= 0 -> null
        pendingReceived > CAP -> "$CAP+"
        else -> pendingReceived.toString()
    }
}

/**
 * La bande de suggestions de la liste de conversations (#21316) : montrée au nouvel arrivant
 * seulement, et jamais vide. Les cartes suivent l'ordre servi ; une personne écartée, devenue amie
 * ou qui m'a écrit la première quitte la bande, une demande envoyée y reste « En attente ».
 */
object FriendSuggestionStrip {
    /** Au-delà de ce nombre de conversations, le lecteur n'est plus un nouvel arrivant (iso iOS). */
    const val NEWCOMER_MAX_CONVERSATIONS: Int = 10

    enum class CardState { Addable, Pending }

    data class Card(val suggestion: FriendSuggestion, val state: CardState)

    fun isNewcomer(conversationCount: Int): Boolean = conversationCount <= NEWCOMER_MAX_CONVERSATIONS

    fun cards(
        suggestions: List<FriendSuggestion>,
        dismissedIds: Set<String>,
        statusOf: (String) -> FriendshipStatus,
    ): List<Card> = suggestions
        .filter { it.id.isNotBlank() && it.id !in dismissedIds }
        .mapNotNull { suggestion ->
            when (statusOf(suggestion.id)) {
                FriendshipStatus.None -> Card(suggestion, CardState.Addable)
                is FriendshipStatus.PendingSent -> Card(suggestion, CardState.Pending)
                FriendshipStatus.Friend, is FriendshipStatus.PendingReceived -> null
            }
        }

    fun shows(conversationCount: Int, cards: List<Card>): Boolean = isNewcomer(conversationCount) && cards.isNotEmpty()
}
