// apps/ios/Meeshy/Features/Main/Components/StickerCataloguePick.swift

import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Un sticker du catalogue, choisi (#22810).**
///
/// Ce que la feuille remet à sa destination : l'entrée, et l'image qui part — l'image de repos du film, rendue avant
/// le choix pour que chaque destination la lise sans attendre. Ce qu'il complète ne voyage pas avec lui : la
/// conversation le lit au moment où il part (`StickerComplementReply`).
struct StickerCataloguePick {
    let entry: StickerCatalogueEntry
    let image: UIImage
    /// Ce qu'un Instant du catalogue écrit (#23591) : `ligne.N`, et le marqueur du direct s'il part en direct.
    /// Vide pour un sticker qui n'écrit rien.
    var slots: [String: String] = [:]

    /// Le descripteur qui voyage : le même que celui du web (`catalogueMessageSticker`). Un lecteur qui connaît
    /// le catalogue rejoue le film, et réécrit la donnée d'un Instant ; les autres voient l'image jointe, qui la
    /// porte déjà.
    var messageSticker: MessageSticker {
        MessageSticker(templateId: entry.templateId, slots: slots, emoji: entry.emoji)
    }
}

/// **Ce que l'endroit où s'ouvre la feuille sait, et que le catalogue lit (#22810).**
///
/// Deux lectures, faites à l'ouverture de la feuille seulement : le message en cours d'écriture, pour les stickers
/// que son sens appelle, et la moitié de sticker à deux qu'une autre personne a laissée ouverte. Sans contexte
/// (une scène, un commentaire), le catalogue se parcourt et se cherche, c'est tout.
struct StickerCatalogueContext {
    var draft: () -> String = { "" }
    var invitation: () -> StickerComplementInvitation? = { nil }
}

private struct StickerCatalogueContextKey: EnvironmentKey {
    static let defaultValue: StickerCatalogueContext? = nil
}

extension EnvironmentValues {
    var stickerCatalogueContext: StickerCatalogueContext? {
        get { self[StickerCatalogueContextKey.self] }
        set { self[StickerCatalogueContextKey.self] = newValue }
    }
}

/// La langue dans laquelle le catalogue se lit : celle de l'interface.
nonisolated enum StickerCatalogueInterface {
    static var language: String {
        Bundle.main.preferredLocalizations.first ?? StickerCatalogueLanguages.fallback
    }
}

/// **L'image d'un sticker du catalogue qui part.**
protocol StickerCatalogueStillProviding {
    /// L'image de repos du sticker, carrée. `nil` quand son film ne se lit pas (hors ligne sans copie, film
    /// retiré) : le sticker ne part pas, et la page le dit.
    func image(of entry: StickerCatalogueEntry) async -> UIImage?
}

/// L'image de repos, rendue depuis le film du sticker : la même image que celle où sa boucle commence, à la
/// définition que le web joint (512 px).
struct StickerCatalogueFilmStills: StickerCatalogueStillProviding {
    static let sentPixelSide = 512

    let store: any StickerFilmStoreProviding
    /// Les langues de l'EXPÉDITEUR : l'image qui part est écrite dans la sienne (#22995).
    let readerLanguages: @MainActor () -> [String]

    init(
        store: any StickerFilmStoreProviding = StickerFilmStore.shared,
        readerLanguages: @escaping @MainActor () -> [String] = { ReaderPrism.resolve(for: AuthManager.shared.currentUser) }
    ) {
        self.store = store
        self.readerLanguages = readerLanguages
    }

    func image(of entry: StickerCatalogueEntry) async -> UIImage? {
        let languages = readerLanguages()
        guard let file = await store.film(forTemplateId: entry.templateId, readerLanguages: languages),
              let source = await LottieFilm.load(url: file.url),
              let still = LottieFilm.restStill(source, loopFrom: file.loopFrom, pixelSize: Self.sentPixelSide) else {
            return nil
        }
        return UIImage(cgImage: still)
    }
}

/// **Un complément part en RÉPONSE à la moitié qu'il complète (`docs/product/stickers-a-deux.md`)** — la règle,
/// pure.
///
/// La loi d'appariement réunit d'abord une moitié et le message auquel elle répond : la fusion tient alors même si
/// un autre message s'est glissé entre les deux. Une réponse que l'auteur a déjà posée lui-même garde la main.
///
/// Ce qu'un sticker complète se lit dans son DESCRIPTEUR, au moment où il part (#23048) : la page où on l'a pris
/// n'y change rien — catalogue, onglet d'un pack de créateur, Récents ou Favoris du panneau — et l'invitation est
/// celle de cet instant, pas celle de l'ouverture de la feuille (#23007).
nonisolated enum StickerComplementReply {
    /// Le message que ce sticker complète : son gabarit fait partie des compléments de l'invitation.
    static func completedMessage(by sticker: MessageSticker?, invitation: StickerComplementInvitation?) -> String? {
        guard let templateId = sticker?.templateId, !templateId.isEmpty,
              let invitation, invitation.templateIds.contains(templateId) else { return nil }
        return invitation.messageId
    }

    static func target(
        completing messageId: String?,
        hasPendingReply: Bool,
        among messages: [MeeshyMessage]
    ) -> MeeshyMessage? {
        guard let messageId, !hasPendingReply else { return nil }
        return messages.last { $0.id == messageId }
    }
}
