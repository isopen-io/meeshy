package me.meeshy.sdk.model.profile

import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.relation.RelationLevel

/** Le titre d'une adresse tient en 24 caractères (`ADDRESS_TITLE_MAX_LENGTH`, `packages/shared/utils/profile-addresses.ts`). */
const val MY_ADDRESS_TITLE_MAX_LENGTH: Int = 24

/** Au plus douze adresses (`ADDRESS_MAX_COUNT`). */
const val MY_ADDRESS_MAX_COUNT: Int = 12

/** Ce que l'utilisateur est en train de saisir : une adresse neuve s'ouvre au public, glyphe site, affichée. */
data class MyAddressDraft(
    val title: String = "",
    val url: String = "",
    val glyph: MyAddressGlyph = MyAddressGlyph.SITE,
    val circle: RelationLevel = RelationLevel.PUBLIC,
    val isShown: Boolean = true,
) {
    /** Le verdict local, AVANT le réseau : la même règle que la passerelle (`normalizeAddressTitle`, `normalizeAddressUrl`). */
    fun check(): MyAddressDraftCheck = MyAddressDraftCheck(
        title = MyAddresses.normalizeTitle(title),
        url = MyAddresses.normalizeUrl(url),
    )

    companion object {
        fun of(address: MyAddress): MyAddressDraft = MyAddressDraft(
            title = address.title,
            url = address.url,
            glyph = address.glyph,
            circle = address.circle,
            isShown = address.isShown,
        )
    }
}

/** Un champ `null` est refusé ; sinon sa valeur telle qu'elle partira. */
data class MyAddressDraftCheck(val title: String?, val url: String?) {
    val isValid: Boolean get() = title != null && url != null
}

/** Le corps de `POST` / `PATCH /users/me/addresses` : toujours les cinq champs, le cercle choisi voyage tel quel. */
@Serializable
data class MyAddressBody(
    val title: String,
    val url: String,
    val glyph: String,
    val circle: String,
    val isShown: Boolean,
) {
    companion object {
        /** `null` tant que le brouillon n'est pas valide : aucun corps douteux ne part. */
        fun of(draft: MyAddressDraft): MyAddressBody? {
            val check = draft.check()
            val title = check.title ?: return null
            val url = check.url ?: return null
            return MyAddressBody(title = title, url = url, glyph = draft.glyph.wire, circle = draft.circle.wire, isShown = draft.isShown)
        }
    }
}

/** Le corps de `PUT /users/me/addresses/order` : chaque identifiant exactement une fois, dans le nouvel ordre. */
@Serializable
data class MyAddressOrderBody(val ids: List<String>)

/** La réponse de `DELETE /users/me/addresses/:id`. */
@Serializable
data class MyAddressDeleted(val deleted: Boolean = true)
