package me.meeshy.app.contacts.circles

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import me.meeshy.sdk.model.relation.RelationFeature
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationPin

/**
 * CE QUE LA CARTE UNIFIÉE OFFRE POUR UNE PERSONNE (#22546), iso `UnifiedMapPersonActions.offered` (iOS) : écrire toujours
 * (hors ligne, il part en file), appeler en ligne, Talkie dès Proche, Bring dès Ami quand la passerelle l'offre. Ce que
 * le cercle n'ouvre pas est ABSENT, sans cadenas ; un cercle non servi n'ouvre que ce qui ne dépend pas de lui.
 */
public object PersonCardOffer {
    public fun offered(circle: SharedLocationCircle?, isOffline: Boolean, bringIsAvailable: Boolean): List<PersonCardAction> =
        PersonCardAction.entries.filter { action ->
            when (action) {
                PersonCardAction.WRITE -> true
                PersonCardAction.CALL -> !isOffline
                PersonCardAction.TALKIE -> !isOffline && opens(RelationFeature.TALKIE, circle)
                PersonCardAction.BRING -> !isOffline && bringIsAvailable && opens(RelationFeature.BRING, circle)
            }
        }

    private fun opens(feature: RelationFeature, circle: SharedLocationCircle?): Boolean =
        circle != null && circle.level >= feature.minimumLevel
}

/**
 * Les actions que l'APPLICATION sait poser pour une personne de la carte — ouvrir le direct, appeler, tenir le Talkie,
 * confirmer un Bring — pour TOUTE personne touchée, pas seulement celle du profil d'origine. [close] referme la carte
 * avant de quitter l'écran. Fournie une fois à la racine de l'app ; absente (aperçus, témoins), la fiche n'offre rien.
 */
public typealias LocationMapPersonActions = @Composable (pin: SharedLocationPin, close: () -> Unit) -> LocationMapActions

public val LocalLocationMapPersonActions = staticCompositionLocalOf<LocationMapPersonActions?> { null }

/** La fiche de [pin] : ce que l'application fournit, sous la règle de l'hôte quand il en a une. */
@Composable
internal fun personCardActions(pin: SharedLocationPin, host: LocationMapActions?, close: () -> Unit): LocationMapActions {
    val provided = LocalLocationMapPersonActions.current?.invoke(pin, close) ?: LocationMapActions()
    return LocationMapActions.resolve(host, provided)
}
