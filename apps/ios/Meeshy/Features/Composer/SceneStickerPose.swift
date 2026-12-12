import UIKit
import os
import MeeshySDK
import MeeshyUI

// MARK: - L'image d'un sticker de pack (#9190)

/// **Les octets d'un sticker de pack, servis par le cache des images.**
///
/// Un sticker de tiers voyage par son image de REPLI (`StickerPackItem.fileUrl`,
/// que le web joint aussi) : le fichier tel quel — un WebP ou un GIF animé le
/// reste sur la scène, qui reçoit ses octets. Le cache des images sert les
/// suivants sans réseau.
enum StickerPackItemImages {
    struct Loaded {
        let image: UIImage
        let data: Data
        /// Un sticker CINÉMATIQUE : ses octets suivent l'image sur la scène.
        let isAnimated: Bool
        /// Le type du fichier du pack — celui qui part avec ses octets.
        var mimeType: String = "image/png"

        /// **Ce qui part dans une conversation** (#9210) : le fichier du pack
        /// TEL QUEL quand il anime — réencodé en PNG depuis sa première image,
        /// il arrivait figé chez tout le monde. `nil` ⇒ le PNG d'hier.
        var outgoingFile: StickerSendPipeline.OriginalFile? {
            isAnimated ? StickerSendPipeline.OriginalFile(data: data, mimeType: mimeType) : nil
        }
    }

    static func load(_ item: StickerPackItem) async -> Loaded? {
        let resolved = MeeshyConfig.resolveMediaURL(item.fileUrl)?.absoluteString ?? item.fileUrl
        guard let data = try? await CacheCoordinator.shared.images.data(for: resolved),
              let image = UIImage(data: data) else {
            Logger.media.error("Sticker pack image unavailable: \(item.key, privacy: .public)")
            return nil
        }
        return Loaded(image: image, data: data, isAnimated: item.isAnimated, mimeType: item.mimeType)
    }
}

// MARK: - Poser un choix de la feuille sur la scène (#9189)

/// **Chaque famille de la feuille se POSE sur la scène**, par le viewmodel —
/// `currentEffects` est la seule source de vérité de la scène, et c'est ce qui
/// garde publication, reader et export d'accord.
///
/// La scène ne savait poser ni un Mee (film animé), ni un Instant, ni un
/// sticker de pack : la feuille ne lui montrait donc pas leurs onglets. Ils se
/// posent en sticker IMAGE — la première image du film, et ses octets animés
/// sous le même id (#3956), que la publication téléverse comme ceux d'un GIF
/// de « Mes stickers ».
@MainActor
enum SceneStickerPose {

    /// Provenance écrite dans `StorySticker.provider` — métadonnée, elle ne
    /// pilote aucun chargement.
    static let meeProvider = "mee"
    static let packProvider = "pack"
    static let catalogueProvider = "catalogue"
    static let vivantProvider = "vivant"

    /// Pose `choice` et rend l'id de l'objet posé. `nil` pour un sticker de
    /// pack, dont les octets se chargent d'abord (`posePackSticker`).
    @discardableResult
    static func pose(_ choice: StickerSheetChoice, on viewModel: StoryComposerViewModel) -> String? {
        posed(choice, on: viewModel)
    }

    private static func posed(_ choice: StickerSheetChoice, on viewModel: StoryComposerViewModel) -> String? {
        switch choice {
        case .emoji(let emoji):
            return viewModel.addSticker(emoji: emoji, scale: StorySticker.posedScale)?.id
        case .library(let item):
            return viewModel.addSticker(image: item.thumbnail,
                                        provider: StoryStickerLibraryItem.provider,
                                        scale: StorySticker.posedScale,
                                        animatedData: item.animatedData)?.id
        case .template(let gabarit, let emplacements):
            // L'échelle vient du GABARIT : `posedScale` ferait déborder un
            // cartouche qui mesure déjà son contenu.
            return viewModel.addSticker(template: gabarit, slots: emplacements)?.id
        case .locationTemplate(let lieu, let gabarit):
            // Un lieu décoré reste un `StoryLocationObject` : lui seul porte
            // les coordonnées que la plateforme LIT.
            return viewModel.addLocation(place: lieu, styleId: gabarit.id).id
        case .mee(let mee):
            return poseMee(mee, on: viewModel)
        case .instant(let instant, let slots, _):
            guard let image = instant.stillImage(slots: slots) else {
                return viewModel.addSticker(emoji: instant.emoji, scale: StorySticker.posedScale)?.id
            }
            return viewModel.addSticker(image: image, provider: meeProvider,
                                        scale: StorySticker.posedScale)?.id
        case .vivant(let vivant, let slots):
            guard let image = vivant.stillImage(slots: slots) else {
                return viewModel.addSticker(emoji: vivant.emoji, scale: StorySticker.posedScale)?.id
            }
            return viewModel.addSticker(image: image, provider: vivantProvider, scale: StorySticker.posedScale)?.id
        case .packItem, .gif:
            return nil
        case .catalogue(let pick):
            return viewModel.addSticker(image: pick.image, provider: catalogueProvider,
                                        scale: StorySticker.posedScale)?.id
        }
    }

    /// Ce qui attend ses octets avant de se poser : un sticker de pack (cache des images) ou un GIF de KLIPY
    /// (son CDN). `nil` pour tout le reste, posé sur-le-champ.
    static func deferredPose(of choice: StickerSheetChoice) -> ((StoryComposerViewModel) async -> String?)? {
        switch choice {
        case .packItem(_, let item):
            return { viewModel in
                guard let loaded = await StickerPackItemImages.load(item) else { return nil }
                return SceneStickerPose.posePackSticker(loaded, on: viewModel)
            }
        case .gif(let media):
            return { viewModel in
                guard let data = await KlipyGifPayload.data(of: media) else { return nil }
                return SceneStickerPose.poseKlipyGif(data, on: viewModel)
            }
        default:
            return nil
        }
    }

    /// Un GIF de KLIPY (#22998) : son fichier animé, posé tel quel, comme un sticker de pack animé.
    static let klipyProvider = "klipy"

    @discardableResult
    static func poseKlipyGif(_ data: Data, on viewModel: StoryComposerViewModel) -> String? {
        guard let image = UIImage(data: data) else { return nil }
        return viewModel.addSticker(image: image, provider: klipyProvider, scale: StorySticker.posedScale,
                                    animatedData: AnimatedImageDecoder.animates(data) ? data : nil)?.id
    }

    @discardableResult
    static func posePackSticker(_ loaded: StickerPackItemImages.Loaded,
                                on viewModel: StoryComposerViewModel) -> String? {
        viewModel.addSticker(image: loaded.image, provider: packProvider,
                             scale: StorySticker.posedScale,
                             animatedData: loaded.isAnimated ? loaded.data : nil)?.id
    }

    private static func poseMee(_ mee: MeeSticker, on viewModel: StoryComposerViewModel) -> String? {
        guard let still = MeeStickerCatalog.stillImage(mee) else {
            return viewModel.addSticker(emoji: mee.emoji, scale: StorySticker.posedScale)?.id
        }
        guard let id = viewModel.addSticker(image: still, provider: meeProvider,
                                            scale: StorySticker.posedScale)?.id else { return nil }
        if mee.animated { attachFilm(of: mee, to: id, on: viewModel) }
        return id
    }

    /// **Le film d'un Mee rejoint son sticker APRÈS le toucher** (#17040).
    /// Les octets animés partent tels quels dans la story publiée : un PNG
    /// animé, que les trois clients lisent — jamais le `.lottie` (#10639).
    /// Le rasteriser dans le toucher tenait le fil principal jusqu'à 1,09 s
    /// sur iPhone ; la scène montre la première image le temps qu'il arrive,
    /// et un film arrivé après le retrait de son sticker est ignoré.
    @discardableResult
    static func attachFilm(of mee: MeeSticker, to id: String,
                           on viewModel: StoryComposerViewModel) -> Task<Void, Never> {
        Task { [weak viewModel] in
            guard let film = await MeeStickerCatalog.animatedImageData(for: mee),
                  !Task.isCancelled else { return }
            guard let viewModel else { return }
            LateStickerAnimation.attach(film, to: id, on: viewModel)
        }
    }
}
