package me.meeshy.sdk.model

import me.meeshy.sdk.model.identity.IdentityRef
import me.meeshy.sdk.model.identity.KnownPerson

/**
 * LES MESSAGES, LE FIL ET LES COMMENTAIRES DONT LES PERSONNES SONT RÉDUITES (#26651, miroir de
 * `SurfaceIdentityHydration.swift` et de `identity-refs.ts`).
 *
 * Une page servie à un client qui annonce la capacité de SA surface réduit une personne connue à son identifiant et à sa
 * version (#23294), seulement quand ce qui serait servi EST l'identité de son compte : un surnom de conversation, un
 * invité, quelqu'un qui a bloqué le lecteur partent entiers. Ces fonctions disent qui est réduit et le complètent depuis
 * ce que le client sait, AVANT toute écriture en cache : aucune surface en aval n'a à le savoir.
 */

/** Le compte que l'auteur d'un message désigne, tel que la passerelle le compte : `userId`, sinon `id`. */
private val ApiMessageSender.identityAccount: String?
    get() = userId?.takeIf { it.isNotEmpty() } ?: id?.takeIf { it.isNotEmpty() }

/** Réduit : une version servie, et ni pseudo, ni nom, ni avatar, ni contour. */
val ApiMessageSender.identityRef: IdentityRef? get() {
    val version = identityVersion ?: return null
    if (username != null || displayName != null || avatar != null || profileDecor != null) return null
    return identityAccount?.let { IdentityRef(it, version) }
}

/** L'auteur complété par ce que le client sait de son compte ; inchangé s'il est servi entier ou inconnu. */
fun ApiMessageSender.hydrated(lookup: (String) -> KnownPerson?): ApiMessageSender {
    val known = identityRef?.let { lookup(it.id) } ?: return this
    return copy(username = known.username, displayName = known.name, avatar = known.avatarUrl, profileDecor = known.decor)
}

/**
 * Le message, son auteur complété. Un message n'APPREND rien au cache de personnes, à la différence d'une publication : le
 * nom servi avec son auteur peut être le surnom de cette conversation, alors que sa version est celle du compte.
 */
fun ApiMessage.hydratingIdentity(lookup: (String) -> KnownPerson?): ApiMessage =
    if (sender?.identityRef == null) this else copy(sender = sender.hydrated(lookup))

/** Réduit : une version servie, et ni pseudo, ni nom, ni avatar, ni contour. */
val ApiAuthor.identityRef: IdentityRef? get() {
    val version = identityVersion ?: return null
    if (username != null || displayName != null || avatar != null || profileDecor != null) return null
    return id.takeIf { it.isNotEmpty() }?.let { IdentityRef(it, version) }
}

/**
 * L'identité COMPLÈTE d'un auteur servi entier avec sa version : ce que le cache apprend de la charge. L'auteur d'une
 * publication ou d'un commentaire porte toujours l'identité de son compte, jamais un nom local.
 */
val ApiAuthor.servedIdentity: KnownPerson? get() {
    if (identityVersion == null || identityRef != null || id.isEmpty()) return null
    return KnownPerson.of(
        id = id,
        name = displayName,
        username = username,
        avatarUrl = avatar,
        ring = avatarRing?.profileDecorItem,
        identityVersion = identityVersion,
    )
}

/** L'auteur complété par ce que le client sait de lui, présence gardée ; inchangé s'il est servi entier ou inconnu. */
fun ApiAuthor.hydrated(lookup: (String) -> KnownPerson?): ApiAuthor {
    val known = identityRef?.let { lookup(it.id) } ?: return this
    return copy(
        username = known.username,
        displayName = known.name,
        avatar = known.avatarUrl,
        profileDecor = known.ring?.let { PostAuthorDecor(avatarRing = it.postServedRing) },
    )
}

/** Les personnes du commentaire : son auteur et ceux des réponses servies avec lui. */
val ApiPostComment.people: List<ApiAuthor>
    get() = listOfNotNull(author) + repliesPreview?.items.orEmpty().flatMap { it.people }

fun ApiPostComment.hydratingIdentities(lookup: (String) -> KnownPerson?): ApiPostComment {
    if (people.none { it.identityRef != null }) return this
    return copy(
        author = author?.hydrated(lookup),
        repliesPreview = repliesPreview?.let { preview -> preview.copy(items = preview.items.map { it.hydratingIdentities(lookup) }) },
    )
}

/** Les personnes de la publication : son auteur, celui de ce qu'elle republie, ceux de ses commentaires en aperçu. */
val ApiPost.people: List<ApiAuthor>
    get() = listOfNotNull(author, repostOf?.author) + comments.orEmpty().flatMap { it.people }

fun ApiPost.hydratingIdentities(lookup: (String) -> KnownPerson?): ApiPost {
    if (people.none { it.identityRef != null }) return this
    return copy(
        author = author?.hydrated(lookup),
        repostOf = repostOf?.let { source -> source.copy(author = source.author?.hydrated(lookup)) },
        comments = comments?.map { it.hydratingIdentities(lookup) },
    )
}

/** Le contour servi avec une publication, sous la forme que lisent les avatars. */
val PostServedRing.profileDecorItem: ServedProfileDecorItem
    get() = ServedProfileDecorItem(pack = pack, item = item, origin = PackOrigin.from(origin), contract = contract)

/** Le contour d'une personne, sous la forme que porte l'auteur d'une publication. */
val ServedProfileDecorItem.postServedRing: PostServedRing
    get() = PostServedRing(pack = pack, item = item, origin = origin.wire, contract = contract)
