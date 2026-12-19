package me.meeshy.sdk.model.game.photo

import me.meeshy.sdk.model.game.FlameFormKey
import me.meeshy.sdk.model.game.FlameStatus
import me.meeshy.sdk.model.game.GameFlame

/** Ce que l'APERÇU de la carte montre à la place du carré QR. */
public sealed interface PhotoReferralBanner {
    /** Aucun jeton encore : un emplacement vide en pointillé, dans l'aperçu seulement. */
    public data object Placeholder : PhotoReferralBanner

    /** Le vrai lien, en carré QR. */
    public data class Ready(val link: String) : PhotoReferralBanner
}

/** La Flamme que le bandeau montre à côté du lien : sa forme et ses jours (iOS `ReferralCard.Flame`). */
public data class PhotoReferralFlame(val form: FlameFormKey, val days: Int) {
    public companion object {
        /** Une Flamme éteinte, sans série ou sans forme ne se montre pas. */
        public fun of(flame: GameFlame): PhotoReferralFlame? {
            val form = flame.form ?: return null
            if (flame.days <= 0 || flame.status == FlameStatus.Out) return null
            return PhotoReferralFlame(form, flame.days)
        }
    }
}

/**
 * LE LIEN D'INVITATION DE LA CARTE DU MOMENT (iOS `GamePhotoSession`, #9554, #17392) — loi pure, sans réseau :
 *
 *  - le lien se montre et part en texte tant que l'utilisateur ne l'a pas retiré (conformité H-2) ;
 *  - sans jeton, l'aperçu montre son EMPLACEMENT, et seul le toucher de « Partager » crée le jeton ;
 *  - rien ne sort de l'app avec un emplacement, ni avec un lien retiré (H-8) : [outgoingLink] est le vrai lien ou rien ;
 *  - un refus de création retire le bandeau et ne se retente pas ; retirer le lien ne crée rien ;
 *  - la Flamme vivante de l'utilisateur se montre à côté du lien tant qu'il ne l'a pas retirée (H-2 : elle révèle un
 *    rythme d'usage) ; sans bandeau, elle part avec lui.
 */
public data class PhotoReferralChoice(
    val link: String? = null,
    val prepared: Boolean = false,
    val unavailable: Boolean = false,
    val linkOnCard: Boolean = true,
    val flame: PhotoReferralFlame? = null,
    val flameOnCard: Boolean = true,
) {
    /** « Mon lien d'invitation sur la carte » ne se propose que s'il y a un lien, ou un jeton que Partager peut créer. */
    val offersLinkChoice: Boolean get() = link != null || (prepared && !unavailable)

    val preview: PhotoReferralBanner?
        get() = when {
            !linkOnCard -> null
            link != null -> PhotoReferralBanner.Ready(link)
            prepared && !unavailable -> PhotoReferralBanner.Placeholder
            else -> null
        }

    /** Le lien que porte ce qui SORT de l'app (partage, galerie, carnet) : jamais un emplacement. */
    val outgoingLink: String? get() = link?.takeIf { linkOnCard }

    /** Le toucher de « Partager » doit-il créer un jeton ? */
    val needsCreation: Boolean get() = linkOnCard && link == null && !unavailable

    /** La recette du carnet retient si le lien était sur la carte. */
    val showsLink: Boolean get() = outgoingLink != null

    /** « Ma Flamme sur la carte » ne se propose que si une Flamme brûle et que le bandeau existe. */
    val offersFlameChoice: Boolean get() = flame != null && preview != null

    /** La Flamme que le bandeau porte maintenant : retirée, éteinte ou sans bandeau ⇒ rien. */
    val shownFlame: PhotoReferralFlame? get() = flame?.takeIf { flameOnCard && preview != null }

    /** La lecture d'un jeton EXISTANT (jamais une création) : un lien déjà obtenu n'est pas remplacé. */
    public fun read(existing: String?): PhotoReferralChoice = copy(prepared = true, link = link ?: existing)

    /** Le résultat de la création au toucher de « Partager » : `null` ⇒ la carte part sans bandeau. */
    public fun created(created: String?): PhotoReferralChoice =
        if (created == null) copy(prepared = true, unavailable = link == null) else copy(prepared = true, link = created)

    public fun withLinkOnCard(shown: Boolean): PhotoReferralChoice = copy(linkOnCard = shown)

    public fun withFlameOnCard(shown: Boolean): PhotoReferralChoice = copy(flameOnCard = shown)
}
