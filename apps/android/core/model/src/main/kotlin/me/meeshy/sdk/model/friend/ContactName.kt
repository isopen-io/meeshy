package me.meeshy.sdk.model.friend

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.MeeshyUser

/**
 * Le nom personnel d'un contact (#21419) : ce que LE LECTEUR appelle une personne, servi
 * avec elle (`contactName`) et écrit par `PUT /directory/people/{userId}/contact-name`.
 * Site unique de ce qu'un nom saisi devient et du corps qui le porte.
 */
object ContactName {

    /** La longueur que la passerelle accepte. */
    const val MAX_LENGTH: Int = 80

    /** Un nom saisi ou servi, rogné et borné ; `null` quand il ne reste rien : aucun nom personnel. */
    fun normalized(input: String?): String? =
        input?.trim()?.take(MAX_LENGTH)?.trim()?.takeIf { it.isNotEmpty() }

    /**
     * Valider le dialogue avec [input] change-t-il le nom [current] ? Un champ laissé tel quel, ou
     * vide quand aucun nom n'existe, n'écrit rien.
     */
    fun changes(current: String?, input: String?): Boolean = normalized(input) != normalized(current)

    /**
     * Le corps de l'écriture : `{"name":"…"}` pour changer, `{"name":null}` pour vider. La clé
     * est obligatoire côté passerelle et le `Json` du projet omet les `null` d'une classe
     * (`explicitNulls = false`) : le corps est donc un objet JSON qui porte son `null`.
     */
    fun body(name: String?): JsonObject =
        JsonObject(mapOf(BODY_KEY to (normalized(name)?.let { JsonPrimitive(it) } ?: JsonNull)))

    private const val BODY_KEY = "name"
}

/** La même personne sous le nom personnel [name] ; un nom vide le retire. */
fun FriendRequestUser.withContactName(name: String?): FriendRequestUser =
    copy(contactName = ContactName.normalized(name))

/**
 * Le nom sous lequel la fiche d'une personne se titre : le nom personnel que le lecteur lui donne,
 * sinon son nom de profil ([MeeshyUser.effectiveDisplayName]).
 */
val MeeshyUser.resolvedName: String
    get() = ContactName.normalized(contactName) ?: effectiveDisplayName

/** La même fiche sous le nom personnel [name] ; un nom vide le retire. */
fun MeeshyUser.withContactName(name: String?): MeeshyUser =
    copy(contactName = ContactName.normalized(name))
