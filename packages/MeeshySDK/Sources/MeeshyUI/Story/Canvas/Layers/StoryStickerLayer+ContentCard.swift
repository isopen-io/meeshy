import QuartzCore
import UIKit
import MeeshySDK

// MARK: - La carte vivante d'une publication (#26806)

/// **Un sticker `link.card` dont l'adresse est une publication Meeshy en montre
/// la carte.** Le gabarit a déjà posé la carte neutre, à la même taille : la
/// face lue par l'app la remplace sans que rien ne bouge.
extension StoryStickerLayer {

    /// - Parameter live: `false` pour un rendu EN UN COUP (couverture, miniature,
    ///   export). Son image part vers tout le monde : il ne lance aucune lecture,
    ///   et ne peint une publication que si elle est publique.
    @MainActor
    func showContentCard(for sticker: StorySticker, live: Bool) {
        guard sticker.kind == .template, let ref = SceneContentRef(sticker: sticker) else {
            contentCard = nil
            return
        }
        guard live else {
            if let face = SceneContentCards.provider?.remembered(ref), face.mayTravel { paintContentCard(face) }
            return
        }
        let follower = contentCard.flatMap { $0.ref == ref ? $0 : nil } ?? SceneContentCardFollower(ref: ref)
        contentCard = follower
        if let face = follower.latest { paintContentCard(face) }
        follower.follow { [weak self, weak follower] face in
            guard let self, let follower, self.contentCard === follower else { return }
            self.paintContentCard(face)
        }
    }

    /// `trilinear` : la carte se dessine une fois, en grand, et se réduit ; un
    /// filtre linéaire y ferait scintiller le texte.
    @MainActor
    private func paintContentCard(_ face: SceneContentCardFace) {
        guard let image = SceneContentCardRenderer.image(face) else { return }
        contents = image
        contentsGravity = .resize
        minificationFilter = .trilinear
    }
}

/// **La lecture d'une publication posée**, une par couche : la dernière face
/// connue, et UNE relecture, quel que soit le nombre de rendus de la couche.
@MainActor
final class SceneContentCardFollower {
    let ref: SceneContentRef
    private var face: SceneContentCardFace?
    private var reading: Task<Void, Never>?

    init(ref: SceneContentRef) { self.ref = ref }

    nonisolated deinit { reading?.cancel() }

    /// La meilleure face connue : celle de l'app, sinon la dernière reçue.
    var latest: SceneContentCardFace? { SceneContentCards.provider?.remembered(ref) ?? face }

    /// Relit la publication la première fois ; les rendus suivants ne redemandent rien.
    func follow(show: @escaping @MainActor (SceneContentCardFace) -> Void) {
        guard reading == nil, let provider = SceneContentCards.provider else { return }
        reading = Task { @MainActor [weak self, ref] in
            await provider.refresh(ref) { [weak self] face in
                guard let self else { return }
                self.face = face
                show(face)
            }
        }
    }
}
