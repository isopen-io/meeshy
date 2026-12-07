import Foundation
import MeeshySDK
import MeeshyUI

/// **Le sticker posé à droite du champ** (loi 11 de
/// `docs/product/barre-de-saisie-vue-finale.md`, #22485, #22767) : celui que
/// le texte en cours appelle — le dernier mot d'abord, par les mêmes emojis
/// que la bande —, sinon le plus récent, sinon le premier du catalogue.
/// Tout se calcule sur l'appareil : aucun texte ne part au serveur, que la
/// conversation soit chiffrée ou non.
nonisolated enum ComposerStickerSuggestion {
    /// Le sticker choisi, et d'où il vient : tiré du texte, la case porte la
    /// bordure d'accent (écran 9) et le panneau s'ouvre sur « Suggérés ».
    struct Pick: Equatable, Sendable {
        enum Origin: Equatable, Sendable {
            case text(word: String)
            case recent
            case catalog
        }

        let sticker: MeeSticker
        let origin: Origin

        var fromText: Bool {
            if case .text = origin { return true }
            return false
        }

        var word: String? {
            if case .text(let word) = origin { return word }
            return nil
        }
    }

    static func pick(reading: ComposerTextReading, recents: [StickerUsageEntry], catalog: [MeeSticker]) -> Pick? {
        contextual(reading: reading, catalog: catalog)
            ?? mostRecent(recents, catalog: catalog).map { Pick(sticker: $0, origin: .recent) }
            ?? catalog.first.map { Pick(sticker: $0, origin: .catalog) }
    }

    /// La barre montre le sticker là où l'hôte sert l'onglet Stickers du
    /// panneau, hors édition. Une conversation sans média visuel (invité,
    /// chiffrée) ne sert pas l'onglet : pas de sticker.
    static func isOffered(showsAttachment: Bool, servesStickers: Bool, isEditing: Bool) -> Bool {
        showsAttachment && servesStickers && !isEditing
    }

    @MainActor static func served(offered: Bool, reading: ComposerTextReading) -> Pick? {
        offered ? pick(reading: reading, recents: StickerUsageStore.shared.recents, catalog: MeeStickerCatalog.all) : nil
    }

    private static func contextual(reading: ComposerTextReading, catalog: [MeeSticker]) -> Pick? {
        reading.cues.lazy.compactMap { cue in
            cue.emojis.lazy
                .compactMap { emoji in catalog.first { $0.emoji == emoji } }
                .first
                .map { Pick(sticker: $0, origin: .text(word: cue.word)) }
        }.first
    }

    static func mostRecent(_ recents: [StickerUsageEntry], catalog: [MeeSticker]) -> MeeSticker? {
        meeStickers(recents, catalog: catalog).first
    }

    /// Les Mee d'une liste de récents ou de favoris, dans son ordre ; ce qui a
    /// quitté le catalogue est ignoré.
    static func meeStickers(_ entries: [StickerUsageEntry], catalog: [MeeSticker]) -> [MeeSticker] {
        entries.filter { $0.kind == .mee }.compactMap { entry in catalog.first { $0.id == entry.value } }
    }
}

/// **La place du sticker dans la rangée** (loi 11) : au repos il remplace
/// l'envoi, pendant la saisie il est juste avant lui ; pendant une prise, la
/// plaque prend tout et l'envoi reste seul.
nonisolated enum ComposerTrailingSlot {
    enum Item: Equatable, Sendable {
        case sticker
        case send
    }

    static func items(hasContent: Bool, isRecording: Bool, hasSticker: Bool) -> [Item] {
        guard hasSticker, !isRecording else { return [.send] }
        return hasContent ? [.sticker, .send] : [.sticker]
    }
}
