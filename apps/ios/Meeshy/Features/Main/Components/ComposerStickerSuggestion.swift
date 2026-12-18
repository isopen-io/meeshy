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

    /// Retour porteur 13 : le sticker suit le texte en cours, mais seulement
    /// quand la frappe marque une pause — il ne clignote pas à chaque lettre.
    static let debounce: Duration = .milliseconds(280)

    /// Ce qui fait changer le sticker : le texte, l'édition, l'offre de
    /// l'onglet Stickers (une conversation qui passe en E2EE, une graine
    /// d'invité, une allowance chargée après coup) et la tête des récents.
    struct Key: Equatable, Sendable {
        let text: String
        let editing: Bool
        var offered = true
        var recentHead: StickerUsageEntry?
    }

    /// L'attente avant de recalculer : rien quand le champ est vide (le plus
    /// récent se pose aussitôt), la pause de frappe sinon.
    static func delay(for text: String) -> Duration? {
        text.isEmpty ? nil : debounce
    }

    /// Le sticker qui se MONTRE : celui de la dernière pause, et seulement tant
    /// que l'onglet Stickers est servi — un sticker dont le toucher ouvrirait
    /// un panneau sans Stickers serait une fonction qui ne fait rien.
    static func shown(pick: Pick?, offered: Bool) -> Pick? {
        offered ? pick : nil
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

/// **La place à droite du champ** (loi 11) : le sticker, seul — le bouton
/// d'envoi a quitté la barre (retour porteur 10). En ÉDITION, le sticker
/// s'efface et la coche « Enregistrer les modifications » prend sa place :
/// une édition a une action visible, pas seulement la touche Retour.
/// Pendant une prise, seul Envoyer peut paraître, quand du texte ou une image accompagne l'audio (#24360, I6).
nonisolated enum ComposerTrailingSlot {
    enum Item: Equatable, Sendable {
        case sticker
        case saveEdit
        case send
    }

    /// #23151 : du contenu à envoyer fait de l'ancien bouton Envoyer la place du sticker ; l'affichage le retire
    /// tant que le clavier logiciel est à l'écran (`ComposerSendVisibility`, #23181).
    static func items(isRecording: Bool, hasSticker: Bool, isEditing: Bool = false, canSend: Bool = false) -> [Item] {
        guard !isRecording else { return canSend ? [.send] : [] }
        if isEditing { return [.saveEdit] }
        if canSend { return [.send] }
        return hasSticker ? [.sticker] : []
    }

    /// La barre tient l'envoi (son ↑, son enregistrement, ou le clavier dès que le champ a le focus) : le panneau
    /// ouvert n'en montre pas un second, ni pendant que le clavier monte sur lui.
    static func barSends(items: [Item], fieldFocused: Bool) -> Bool {
        fieldFocused || items.contains { $0 != .sticker }
    }
}
