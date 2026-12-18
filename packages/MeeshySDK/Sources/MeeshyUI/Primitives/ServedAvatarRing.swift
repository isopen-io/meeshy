import MeeshySDK

/// Le contour d'un pack non embarqué, résolu APRÈS le montage de l'avatar (#16264), avec le décor
/// pour lequel il a été résolu. Une cellule recyclée garde l'état SwiftUI de son avatar : sans cette
/// clé, le contour d'Awa restait posé sur Bob, ou sur « Moi », qui n'en porte aucun (#24678).
nonisolated struct ServedAvatarRing: Equatable, Sendable {
    let item: ServedProfileDecorItem
    let design: AvatarRingDesign

    /// Le dessin, seulement si l'avatar porte encore le décor pour lequel il a été résolu.
    func design(for current: ServedProfileDecorItem?) -> AvatarRingDesign? {
        current == item ? design : nil
    }
}
