// apps/ios/Meeshy/Features/Main/Views/MessageListViewController+Insets.swift

import UIKit

/// La façon dont un inset de liste REJOINT sa nouvelle valeur.
///
/// `nil` (ou l'API sans transition) = pose SÈCHE, à l'ancienne : l'inset saute
/// en une frame. C'est juste quand la cause du changement est elle-même sèche
/// (rotation, montage). Ça ne l'est plus quand la cause est ANIMÉE — le
/// composeur qui grandit d'une ligne, le clavier qui monte : la barre bouge sur
/// sa courbe pendant que le flux, lui, s'est déjà téléporté. Deux mouvements
/// pour un seul événement, c'est exactement ce que l'œil lit comme un à-coup.
///
/// La durée et la courbe viennent donc de l'APPELANT — lui seul connaît
/// l'animation qu'il est en train de jouer (la notification clavier porte les
/// deux, un `withAnimation` SwiftUI les impose). Aucune cote n'est décidée ici.
struct ListInsetTransition: Equatable {
    let duration: TimeInterval
    let curve: UIView.AnimationOptions

    init(duration: TimeInterval, curve: UIView.AnimationOptions) {
        self.duration = duration
        self.curve = curve
    }
}

// MARK: - Insets de la liste

extension MessageListViewController {

    /// Marge horizontale de la section : les rangées ne touchent pas le bord de
    /// l'écran. Identique dans tous les modes de lecture.
    static let sectionHorizontalInset: CGFloat = 12

    /// La largeur qu'une rangée REÇOIT réellement : la liste moins ses deux
    /// marges de section. `nil` tant que la liste n'a pas de largeur posée.
    var rowAvailableWidth: CGFloat? {
        guard let collectionView, collectionView.bounds.width > 0 else { return nil }
        return collectionView.bounds.width - 2 * Self.sectionHorizontalInset
    }

    /// Reserves vertical clearance at the visual bottom of the list. Because
    /// the collection view is transformed with `scaleY: -1`, what looks like
    /// the bottom on screen is `contentInset.top` in the underlying scroll
    /// view's coordinate space. Same flip applies to the scroll indicator
    /// inset so the bar isn't hidden under the composer.
    func applyBottomInset(_ inset: CGFloat) {
        applyBottomInset(inset, transition: nil)
    }

    /// La MÊME réserve, posée SUR la courbe de l'appelant (#4944), avec la place du clavier (#26168).
    ///
    /// `transition == nil` pose en un pas sec. Sinon la variation appartient à
    /// la MÊME animation que ce qui l'a causée : le fil et la barre arrivent
    /// ensemble. `beginFromCurrentState` : deux changements qui se chevauchent
    /// (le clavier qui monte pendant que le composeur gagne une ligne)
    /// reprennent depuis la valeur PRÉSENTÉE, et `allowUserInteraction` laisse
    /// le doigt garder la main sur le fil.
    ///
    /// Le fil court derrière le clavier : quand celui-ci paraît ou part, ce
    /// qu'on lisait se déplace de sa hauteur, comme avant quand la liste entière
    /// rétrécissait. Sous le doigt, rien ne bouge : seule la réserve change, et
    /// ce que le clavier découvre était déjà là.
    func applyBottomInset(_ inset: CGFloat, keyboard: CGFloat = 0, transition: ListInsetTransition?) {
        MessageListBottomReserve.apply(composer: inset, keyboard: keyboard, to: collectionView as? MessageListCollectionView, transition: transition)
    }
}
