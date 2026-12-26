package me.meeshy.app.contacts.circles

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapDistance
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize

/**
 * La taille des actions d'une fiche de la carte : l'action libellée du kit à sa taille DENSE (K32, #26590, iso
 * `UnifiedMapSizing.action`) — disque de 36 dp, mot en 11 sp dessous, cible de 48 × 56 dp.
 */
public val MAP_CARD_ACTION_SIZE: MeeshyLabeledActionSize = MeeshyLabeledActionSize.S36

/**
 * Une tuile posée par l'hôte (Talkie se tient, Bring se confirme) : la carte n'en connaît que la place, et lui passe la taille
 * de sa grille ([MAP_CARD_ACTION_SIZE] sur la fiche de la carte).
 */
public typealias PersonCardTile = @Composable (MeeshyLabeledActionSize) -> Unit

/** Le fond que l'hôte pose derrière TOUTE la fiche (le spectre de ma voix pendant le Talkie, #24075) : la carte n'en connaît que la place. */
public typealias PersonCardBackdrop = @Composable (Modifier) -> Unit

/** Ce que l'hôte de la fiche sait faire pour une personne ; une action absente n'est pas offerte. */
public data class LocationMapActions(
    val onShareMine: (() -> Unit)? = null,
    val onWrite: (() -> Unit)? = null,
    val onCall: (() -> Unit)? = null,
    val talkie: PersonCardTile? = null,
    val bring: PersonCardTile? = null,
    /** « Demander à prolonger » (#22569), offert seulement si la demande l'est ; une fois partie, l'entrée dit « Demandé ». */
    val onAskExtend: (() -> Unit)? = null,
    val hasAskedExtend: Boolean = false,
    /** Le champ spectral du Talkie, en fond de la fiche entière tant que je parle à cette personne. */
    val talkieField: PersonCardBackdrop? = null,
    /** « Tu vas bien ? » (#25270), offert seulement si le cercle ouvre le Bring et en ligne ([RelationCheckOffer]). */
    val onAskWellbeing: (() -> Unit)? = null,
    /** « Dispo pour un appel ? » (#25270), offert seulement si le cercle ouvre la dispo d'appel et en ligne. */
    val onAskCall: (() -> Unit)? = null,
) {
    public companion object {
        /**
         * La fiche d'une personne (#22546) : sans règle propre à l'hôte, ce que l'application fournit pour elle
         * ([LocalLocationMapPersonActions]) ; avec une règle (le profil d'origine), l'hôte tranche Écrire, Appeler et
         * Partager la mienne, et les tuiles Talkie et Bring qu'il ne pose pas viennent de l'application, comme les demandes
         * « Tu vas bien ? » et « Dispo pour un appel ? » (#25270), qui ne dépendent que du cercle.
         */
        public fun resolve(host: LocationMapActions?, provided: LocationMapActions): LocationMapActions =
            host?.copy(
                talkie = host.talkie ?: provided.talkie,
                bring = host.bring ?: provided.bring,
                talkieField = host.talkieField ?: provided.talkieField,
                onAskWellbeing = host.onAskWellbeing ?: provided.onAskWellbeing,
                onAskCall = host.onAskCall ?: provided.onAskCall,
            ) ?: provided
    }
}

/** Les actions sous le pouce, dans l'ordre d'iOS (`UnifiedMapCardLaw.visibleActions`). */
public enum class PersonCardAction { CALL, WRITE, TALKIE, BRING }

/**
 * Ce qui vit derrière ⋯, dans l'ordre du menu d'iOS (`UnifiedMapCardOverflow`). « Itinéraire » n'y vit que si la ligne de
 * distance, qui le lance d'un toucher, n'est pas là (#24046). « Tu vas bien ? » et « Dispo pour un appel ? » suivent
 * (#25270). « Historique » et « Charge de la batterie » n'existent pas encore sur Android (#22569).
 */
internal enum class PersonCardMore { DIRECTIONS, SHARE_MINE, ASK_EXTEND, ASK_WELLBEING, ASK_CALL }

/** La ligne sous l'en-tête : la distance à moi (elle lance l'itinéraire), ou l'invitation à autoriser ma position, ou rien. */
internal sealed interface PersonCardDistance {
    data class Known(val meters: Double, val isApproximate: Boolean) : PersonCardDistance
    data object Invite : PersonCardDistance
    data object Unknown : PersonCardDistance
}

/**
 * LA FICHE D'UNE PERSONNE SUR LA CARTE (#22517), la part PURE : iso `UnifiedMapPersonCardModel` (iOS). Sous le pouce,
 * Appeler · Écrire · Talkie · Bring, chacun seulement s'il est offert ; « Partager la mienne » derrière ⋯. L'itinéraire
 * part de la ligne de distance ; sans elle (ma position inconnue), il reste derrière ⋯ : il ne se perd jamais.
 */
internal data class PersonCardLayout(val actions: List<PersonCardAction>, val more: List<PersonCardMore>) {
    companion object {
        val VISIBLE: List<PersonCardAction> = PersonCardAction.entries

        fun of(actions: LocationMapActions, distance: PersonCardDistance = PersonCardDistance.Unknown): PersonCardLayout = PersonCardLayout(
            actions = VISIBLE.filter { actions.offers(it) },
            more = PersonCardMore.entries.filter { item ->
                when (item) {
                    PersonCardMore.DIRECTIONS -> distance !is PersonCardDistance.Known
                    PersonCardMore.SHARE_MINE -> actions.onShareMine != null
                    PersonCardMore.ASK_EXTEND -> actions.onAskExtend != null
                    PersonCardMore.ASK_WELLBEING -> actions.onAskWellbeing != null
                    PersonCardMore.ASK_CALL -> actions.onAskCall != null
                }
            },
        )

        /**
         * La distance à moi, dite à la maille de la position servie (#22644, iso `UnifiedMapDistance`) : un partage flou ne
         * rend jamais un chiffre qui affinerait ce que la personne a choisi d'arrondir. Sans ma position, la distance
         * devient une invitation — seulement si l'hôte sait la demander.
         */
        fun distance(meters: Double?, precision: SharedLocationPrecision, canAuthorize: Boolean): PersonCardDistance =
            when (val said = UnifiedMapDistance.ofMeters(meters, precision)) {
                is UnifiedMapDistance.Exact -> PersonCardDistance.Known(said.meters, isApproximate = false)
                is UnifiedMapDistance.Approximate -> PersonCardDistance.Known(said.meters, isApproximate = true)
                UnifiedMapDistance.Unknown -> if (canAuthorize) PersonCardDistance.Invite else PersonCardDistance.Unknown
            }

        private fun LocationMapActions.offers(action: PersonCardAction): Boolean = when (action) {
            PersonCardAction.CALL -> onCall != null
            PersonCardAction.WRITE -> onWrite != null
            PersonCardAction.TALKIE -> talkie != null
            PersonCardAction.BRING -> bring != null
        }
    }
}
