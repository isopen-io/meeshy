package me.meeshy.sdk.model

import me.meeshy.sdk.model.identity.IdentityRef
import me.meeshy.sdk.model.identity.KnownPerson

/**
 * UNE PAGE DE PUBLICATIONS OU DE COMMENTAIRES DONT LES AUTEURS SONT RÉDUITS (#23294, miroir de
 * `SurfaceIdentityHydration.swift`). La passerelle ne réduit que ce qui EST l'identité du compte, et garde présence et
 * identifiant. Ces fonctions disent qui est réduit et le complètent, AVANT toute conversion ou écriture en cache.
 */

/** Réduit : une version servie, et ni pseudo, ni nom, ni avatar, ni contour. */
val ApiAuthor.identityRef: IdentityRef? get() {
    val version = identityVersion ?: return null
    if (id.isEmpty() || username != null || displayName != null || avatar != null || profileDecor != null) return null
    return IdentityRef(id, version)
}

/** L'identité servie ENTIÈRE avec sa version : ce que le cache de personnes apprend de la page. */
val ApiAuthor.servedIdentity: KnownPerson? get() {
    if (identityVersion == null || id.isEmpty() || identityRef != null) return null
    return KnownPerson.of(
        id = id,
        name = displayName,
        username = username,
        avatarUrl = avatar,
        ring = avatarRing?.let { ServedProfileDecorItem(it.pack, it.item, PackOrigin.from(it.origin), it.contract) },
        identityVersion = identityVersion,
    )
}

fun ApiAuthor.hydrated(lookup: (String) -> KnownPerson?): ApiAuthor {
    val known = identityRef?.let { lookup(it.id) } ?: return this
    return copy(
        username = known.username,
        displayName = known.name,
        avatar = known.avatarUrl,
        profileDecor = known.ring?.let { PostAuthorDecor(PostServedRing(it.pack, it.item, it.origin.wire, it.contract)) },
    )
}

/** Les personnes d'un commentaire : son auteur, et ceux des réponses servies avec lui. */
val ApiPostComment.people: List<ApiAuthor>
    get() = listOfNotNull(author) + repliesPreview?.items.orEmpty().flatMap { it.people }

/** Les personnes d'une publication : son auteur, ceux de ses commentaires en aperçu, et l'auteur de ce qu'elle republie. */
val ApiPost.people: List<ApiAuthor>
    get() = listOfNotNull(author, repostOf?.author) + comments.orEmpty().flatMap { it.people }

fun ApiPostComment.hydratingAuthors(lookup: (String) -> KnownPerson?): ApiPostComment =
    if (people.none { it.identityRef != null }) {
        this
    } else {
        copy(
            author = author?.hydrated(lookup),
            repliesPreview = repliesPreview?.let { replies -> replies.copy(items = replies.items.map { it.hydratingAuthors(lookup) }) },
        )
    }

fun ApiPost.hydratingAuthors(lookup: (String) -> KnownPerson?): ApiPost =
    if (people.none { it.identityRef != null }) {
        this
    } else {
        copy(
            author = author?.hydrated(lookup),
            comments = comments?.map { it.hydratingAuthors(lookup) },
            repostOf = repostOf?.let { it.copy(author = it.author?.hydrated(lookup)) },
        )
    }
