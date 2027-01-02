// apps/ios/Meeshy/Features/Main/Views/MessageListViewController+CollectionSetup.swift

import UIKit

/// La collection inversée du fil : son montage et la hauteur de rangée que son layout suppose.
extension MessageListViewController {

    /// Estimations de layout — voir `configureCollectionView` pour le
    /// raisonnement. Rangée plate : en-tête + une ligne de texte + marges.
    /// Bulle : la valeur historique, inchangée.
    /// 150 — le point de fonctionnement PROUVÉ stable du solveur self-sizing
    /// (un abaissement à 120 densifierait la
    /// réalisation de cellules par frame au fling, pression en plus sur la
    /// cascade de compensations).
    private static let estimatedFlatRowLayoutHeight: CGFloat = 150
    private static let estimatedBubbleRowLayoutHeight: CGFloat = 80

    /// L'estimation servie au provider de section en cet instant.
    var currentRowHeightEstimate: CGFloat {
        readingMode.usesFlatRow
            ? (learnedFlatRowHeight ?? Self.estimatedFlatRowLayoutHeight)
            : (learnedBubbleRowHeight ?? Self.estimatedBubbleRowLayoutHeight)
    }

    /// Point d'accès de test — `internal`, lu par `@testable import
    /// Meeshy`, jamais par une autre cible app.
    var rowHeightEstimateForTesting: CGFloat { currentRowHeightEstimate }

    // MARK: - CollectionView Setup

    func configureCollectionView() {
        // **L'estimation doit coller au mode rendu.**
        //
        // `.estimated(h)` est la hauteur que le layout SUPPOSE avant qu'une
        // cellule ne se mesure. Chaque écart entre cette supposition et la
        // hauteur réelle produit une correction de `contentSize` au moment où
        // la cellule se réalise — et dans une liste INVERSÉE, une correction
        // au-dessus de la zone visible fait RECULER le contenu sous le doigt.
        //
        // Mesuré sur un film utilisateur : au milieu d'un geste régulier
        // (−7, −7, −6, −6, −5…), le contenu repart à +9, +3, +3, +4 avant de
        // reprendre. Ce n'est pas une saccade de rendu, c'est le contenu qui
        // recule.
        //
        // `80` convient à la bulle. La rangée Focal, elle, réserve
        // en permanence la hauteur d'en-tête focale (34) ET le créneau de la
        // barre de contrôles (28), plus ses marges : elle tourne autour de
        // 150. Supposer 80 garantissait donc une correction de ~70 pt par
        // cellule réalisée, à chaque fois qu'on remonte le fil.
        //
        // Le provider est rappelé à chaque invalidation de layout, il peut
        // donc lire le mode courant — `applyReadingModeChange` invalide déjà.
        // `MessageListLayout` (et pas le compositionnel nu) : les corrections
        // de self-sizing sous la fenêtre et les insertions en tête sont
        // absorbées par `contentOffset` dans la même transaction de layout —
        // sans quoi la scène visible saute (et l'échelle Focal avec elle,
        // `visualMidY` étant fonction de `center.y − offset`).
        let layout = MessageListLayout { [weak self] _, _ in
            // L'estimation est APPRISE du fil courant dès que la liste a
            // posé assez de cellules — la constante n'est que le
            // point de départ. Repli sur la cote de bulle quand l'hôte est
            // parti.
            let estimate = self?.currentRowHeightEstimate ?? Self.estimatedBubbleRowLayoutHeight
            return MessageListSectionLayout.section(
                estimate: estimate,
                horizontalInset: Self.sectionHorizontalInset
            )
        }
        // Même règle « près du bas » que `isCurrentlyNearBottom` : sous ce
        // seuil la poussée naturelle d'un message entrant reste le
        // comportement historique (auto-scroll RC2.1 compris).
        layout.nearBottomThreshold = Self.nearBottomFollowThreshold

        collectionView = MessageListCollectionView(frame: view.bounds, collectionViewLayout: layout)
        collectionView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        collectionView.backgroundColor = .clear
        // La liste est inversée (transform ci-dessous) : l'ajustement
        // automatique poserait la safe area du mauvais côté du flux. Les deux
        // gardes sont donc explicites — `applyBottomInset` (composer, côté
        // `contentInset.top`) et `applyTopInset` (bande îlot, côté
        // `contentInset.bottom`).
        collectionView.contentInsetAdjustmentBehavior = .never
        collectionView.keyboardDismissMode = .none
        // Inverted axis: newest messages appear at the bottom while data flows
        // from top of the array. The cell's contentView is counter-flipped in
        // the SwiftUI host so visual content stays right-side-up.
        collectionView.transform = CGAffineTransform(scaleX: 1, y: -1)
        // Disable native status-bar-tap scroll-to-top: with the inverted
        // transform it would scroll to the newest (visual bottom) instead of
        // the oldest (visual top). We handle status-bar taps manually if needed.
        collectionView.scrollsToTop = false
        collectionView.delegate = self
        // LE FIL N'EST PAS VOILÉ. Un masque plein écran pour estomper le fil sous
        // l'en-tête et le composeur cacherait tout ce qui se trouve À CÔTÉ des
        // PASTILLES FLOTTANTES qui font le chrome, et un texte masqué ne se lit ni
        // ne se touche : le fil se manipule de l'en-tête à la frontière de
        // l'universal composer bar.
        view.addSubview(collectionView)
    }
}
