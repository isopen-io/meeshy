import CoreGraphics

/// **Une page du pager vertical a la hauteur du PAGER — jamais celle de la
/// fenêtre** (#24944).
///
/// `containerRelativeFrame(.vertical)` ne mesurait pas le pager : sous un
/// bandeau qui comprime son cadre (pilule d'appel, mini-lecteur audio,
/// bannière du joueur), il rendait une page de la hauteur de la FENÊTRE
/// (874 pt) pendant que le défilement en avait 764 et que le paging avançait
/// de 764. Chaque balayage ajoutait l'écart : deux réels plus loin, le repos
/// tombait 220 pt dans la page — la vidéo en haut, le réel suivant à 75 %.
/// La page se mesure donc sur le cadre du pager lui-même, et le repos se
/// réancre quand ce cadre change de hauteur.
public nonisolated enum VerticalPagerGeometry {

    /// La taille d'une page : le cadre que le pager occupe. `.zero` tant qu'il
    /// n'est pas mesuré.
    public static func pageSize(pagerFrame: CGSize) -> CGSize {
        guard pagerFrame.width > 0, pagerFrame.height > 0 else { return .zero }
        return pagerFrame
    }

    /// La page à garder à l'écran quand la hauteur du pager change : celle
    /// qu'il affiche, si elle est encore dans la suite. Sans elle, rien à
    /// réancrer — le défilement garde sa place.
    public static func anchorAfterResize(currentId: String?, ids: [String]) -> String? {
        guard let currentId, ids.contains(currentId) else { return nil }
        return currentId
    }
}
