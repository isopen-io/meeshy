package me.meeshy.sdk.model.identity

import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.TolerantServedProfileDecorSerializer

/**
 * Ce que le client SAIT d'une personne, appris d'une charge qui la servait (#23241, miroir de `KnownPerson` iOS) : son
 * nom, son pseudo, son avatar et son contour équipé. Une surface qui n'a qu'un identifiant s'en sert au lieu d'attendre
 * que le serveur renvoie la personne entière.
 *
 * [identityVersion] est l'empreinte que la passerelle pose sur chaque personne servie (#23242) ; `null` quand la charge
 * ne la portait pas (ancien serveur, entrée écrite avant les versions).
 */
@Serializable
data class KnownPerson(
    val id: String,
    val name: String? = null,
    val username: String? = null,
    val avatarUrl: String? = null,
    @Serializable(with = TolerantServedProfileDecorSerializer::class)
    val decor: ServedProfileDecor? = null,
    val identityVersion: String? = null,
) {
    /** Le contour équipé tel que la dernière charge l'a servi ; `null` : aucun contour. */
    val ring: ServedProfileDecorItem? get() = decor?.avatarRing

    /**
     * Une nouvelle observation sur une ancienne. VERSIONNÉE, elle est complète (la passerelle ne pose une version que sur les
     * quatre champs réunis) : elle remplace entière une entrée d'une autre version, ou gardée sans version, photo et contour
     * retirés compris. Sinon, ce qu'elle ne porte pas garde ce qu'on connaissait : un modèle décodé ne distingue pas « servi
     * sans contour » de « non servi ».
     */
    fun mergedOver(previous: KnownPerson?): KnownPerson {
        if (previous == null) return this
        if (identityVersion != null && identityVersion != previous.identityVersion) return this
        return KnownPerson(
            id = id,
            name = name ?: previous.name,
            username = username ?: previous.username,
            avatarUrl = avatarUrl ?: previous.avatarUrl,
            decor = ring?.let { decor } ?: previous.decor,
            identityVersion = identityVersion ?: previous.identityVersion,
        )
    }

    companion object {
        fun of(
            id: String,
            name: String?,
            username: String?,
            avatarUrl: String?,
            ring: ServedProfileDecorItem?,
            identityVersion: String?,
        ): KnownPerson = KnownPerson(
            id = id,
            name = name,
            username = username,
            avatarUrl = avatarUrl,
            decor = ring?.let { ServedProfileDecor(avatarRing = it) },
            identityVersion = identityVersion,
        )
    }
}

/** Ce qu'une liste sert d'une personne au client qui annonce `identity-ref` : son identifiant et sa version (#23242). */
data class IdentityRef(val id: String, val identityVersion: String)
