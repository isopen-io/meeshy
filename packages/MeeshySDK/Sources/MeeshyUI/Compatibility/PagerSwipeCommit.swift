import CoreGraphics

// MARK: - Pager swipe commit law

/// **La loi qui décide, au relâché, sur quelle page un glissement horizontal se
/// pose** (#21750, demande du porteur : « annulation possible à 60 % du glissement »).
///
/// Le `.paging` du système et la `TabView` en page tranchent à mi-page : un
/// doigt qui hésite au milieu du geste voit le média basculer. Ici :
/// - le média SUIT le doigt (`displayedOffset`) — un pour un dans la
///   collection, avec résistance au-delà du premier et du dernier ;
/// - relâché avant `distanceFraction` de la largeur, il REVIENT ; au-delà, il
///   passe à la voisine dans le sens du doigt ;
/// - un balayage franc (`flickVelocity`) passe même court, s'il va dans le
///   sens du doigt ; une vitesse CONTRAIRE annule, même loin ;
/// - un geste ne franchit jamais plus d'une page.
///
/// Fonction PURE : elle se joue hors de toute vue (`PagerSwipeCommitTests`).
/// `translation` et `velocity` suivent la convention de `DragGesture` : une
/// valeur négative est un doigt qui part vers la gauche, donc vers la page
/// SUIVANTE.
public nonisolated enum PagerSwipeCommit {
    /// Part de la largeur de page au-delà de laquelle un relâché lent passe.
    public static let distanceFraction: CGFloat = 0.6

    /// Vitesse (pt/s) au-delà de laquelle un balayage passe quelle que soit
    /// la distance parcourue. Ordre de grandeur d'un balayage franc du pouce
    /// sur iPhone ; un glissement posé reste en dessous.
    public static let flickVelocity: CGFloat = 650

    /// Part de la traction conservée au-delà d'un bord : le média résiste au
    /// lieu de dévoiler le vide qui suit la dernière pièce.
    public static let edgeResistance: CGFloat = 0.3

    /// Distance minimale (pt) avant que le pager ne prenne le doigt — en deçà,
    /// un toucher reste un toucher.
    public static let minimumDistance: CGFloat = 10

    public static func targetIndex(current: Int, count: Int, translation: CGFloat,
                                   velocity: CGFloat, pageWidth: CGFloat) -> Int {
        guard pageWidth > 0, count > 0 else { return current }
        let step = direction(translation: translation, velocity: velocity, pageWidth: pageWidth)
        return min(max(current + step, 0), count - 1)
    }

    /// Le décalage MONTRÉ pour une traction donnée : le doigt, un pour un, sauf
    /// au-delà d'un bord où il est amorti — et jamais plus d'une page.
    public static func displayedOffset(translation: CGFloat, current: Int, count: Int,
                                       pageWidth: CGFloat) -> CGFloat {
        let pullsPastFirst = current <= 0 && translation > 0
        let pushesPastLast = current >= count - 1 && translation < 0
        let damped = pullsPastFirst || pushesPastLast ? translation * edgeResistance : translation
        guard pageWidth > 0 else { return damped }
        return min(max(damped, -pageWidth), pageWidth)
    }

    /// Le geste est HORIZONTAL quand le doigt va strictement plus de côté que
    /// vers le bas : la fermeture verticale garde la diagonale.
    public static func isHorizontal(_ translation: CGSize) -> Bool {
        abs(translation.width) > abs(translation.height)
    }

    /// `+1` page suivante, `-1` précédente, `0` annulation.
    private static func direction(translation: CGFloat, velocity: CGFloat,
                                  pageWidth: CGFloat) -> Int {
        let toward = translation < 0 ? 1 : -1
        guard translation != 0 else { return 0 }
        let flicksBack = abs(velocity) >= flickVelocity && (velocity < 0) != (translation < 0)
        if flicksBack { return 0 }
        let flicksForward = abs(velocity) >= flickVelocity
        let travelledEnough = abs(translation) >= distanceFraction * pageWidth
        return flicksForward || travelledEnough ? toward : 0
    }
}
