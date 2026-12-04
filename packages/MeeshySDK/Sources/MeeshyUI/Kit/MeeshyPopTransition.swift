import SwiftUI

/// **LE REBOND D'APPARITION ET DE DISPARITION** — un composant (bouton, pastille,
/// badge, carte, bandeau) qui entre dans la hiérarchie grandit depuis
/// `scale` en dépassant légèrement sa taille, puis se pose ; il en sort en se
/// rétractant. Le mouvement ne crée aucun jeton : l'entrée lit `morph`
/// (ressort amorti à 0,7, le seul qui dépasse), la sortie lit `rise` (ressort
/// amorti à 0,86, plus sec), tous deux dans `MeeshyMotionRecipe`.
///
/// Sous « Réduire les animations » (système OU préférence de l'app), le rebond
/// devient le fondu court du kit : passer par `View.meeshyPopTransition(...)`,
/// jamais par `.transition(.meeshyPop)` en direct, qui ne lit pas la préférence.
public extension AnyTransition {

    /// L'échelle de départ par défaut : assez loin pour que le dépassement se
    /// voie, assez près pour qu'un petit composant ne « jaillisse » pas.
    static var meeshyPopDefaultScale: CGFloat { 0.86 }

    /// Le rebond complet : entrée `morph`, sortie `rise`, chacune avec son
    /// propre ressort, quelle que soit l'animation de la transaction qui
    /// monte ou démonte la vue.
    static func meeshyPop(
        scale: CGFloat = meeshyPopDefaultScale,
        anchor: UnitPoint = .center
    ) -> AnyTransition {
        let shape = AnyTransition.scale(scale: scale, anchor: anchor).combined(with: .opacity)
        let insertion = MeeshyMotion.animation(.morph, reduce: false) ?? .default
        let removal = MeeshyMotion.animation(.rise, reduce: false) ?? .default
        return .asymmetric(
            insertion: shape.animation(insertion),
            removal: shape.animation(removal)
        )
    }

    /// `meeshyPop()` à l'échelle et à l'ancre par défaut.
    static var meeshyPop: AnyTransition { meeshyPop() }
}

public extension View {
    /// L'apparition et la disparition en rebond (`AnyTransition.meeshyPop`),
    /// remplacée par le fondu court sous « Réduire les animations ».
    func meeshyPopTransition(
        scale: CGFloat = AnyTransition.meeshyPopDefaultScale,
        anchor: UnitPoint = .center
    ) -> some View {
        meeshyTransition(
            .meeshyPop(scale: scale, anchor: anchor),
            reduced: AnyTransition.opacity.animation(MeeshyMotion.reducedFade)
        )
    }
}
