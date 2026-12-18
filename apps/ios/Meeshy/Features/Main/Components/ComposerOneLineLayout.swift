import Foundation
import MeeshyUI

/// **La barre de saisie tient sur UNE ligne, et la ligne se libère quand le texte grandit**
/// (planche du porteur, `docs/product/barre-de-saisie-une-ligne/README.md` § A, B, C, #24353).
///
/// Au repos : `(+)` · champ [micro · baguette · texte · emoji · @ · photo ou langue] · bouton de droite.
/// Trois paliers comptés sur le texte du champ décident où chaque icône se pose :
/// - **court** : tout est dans le champ ;
/// - **long** : le micro part, la baguette monte au-dessus de (+), l'emoji devient le sticker à droite ;
/// - **très long** : @ monte à son tour, le champ ne porte plus que du texte.
///
/// La loi décide, les vues lisent (J3) : aucune vue ne recompte le texte ni ne compare un seuil.
nonisolated enum ComposerOneLineLayout {

    // MARK: - Paliers (B1–B3, B5)

    enum Stage: Int, Comparable, Sendable, CaseIterable {
        case short
        case long
        case veryLong

        static func < (lhs: Stage, rhs: Stage) -> Bool { lhs.rawValue < rhs.rawValue }
    }

    /// Au-delà, le micro part, la baguette monte et l'emoji devient le sticker (B2).
    static let longThreshold = 12
    /// Au-delà, @ monte à son tour et le champ n'a plus d'icône (B3).
    static let veryLongThreshold = 60
    /// Un palier ne redescend qu'une fois le texte repassé d'au moins ce nombre de caractères
    /// sous son seuil : effacer un mot au seuil ne fait pas sauter la ligne (B5).
    static let hysteresis = 6
    /// La pastille de langue part au-delà de ce nombre de mots : la langue est alors figée (A4, H1).
    /// Le seuil est CELUI du détecteur, jamais un second littéral.
    static let languageWordLimit = TextAnalyzer.languageLockWordCount

    /// Le palier d'un texte, sans mémoire.
    static func stage(characterCount: Int) -> Stage {
        if characterCount > veryLongThreshold { return .veryLong }
        if characterCount > longThreshold { return .long }
        return .short
    }

    /// Le palier d'un texte, avec la mémoire du palier précédent (B5) : il monte dès le seuil franchi,
    /// il ne redescend qu'une fois le texte passé sous le seuil moins l'hystérésis.
    static func stage(characterCount: Int, previous: Stage) -> Stage {
        let raw = stage(characterCount: characterCount)
        guard raw < previous else { return raw }
        return min(previous, stage(characterCount: characterCount + hysteresis))
    }

    static func stage(of text: String, previous: Stage) -> Stage {
        stage(characterCount: text.count, previous: previous)
    }

    static func wordCount(_ text: String) -> Int {
        text.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).count
    }

    // MARK: - Ce que la barre sait offrir

    /// Ce que l'hôte sait ouvrir : une icône sans action n'est jamais posée (loi 4 de la barre).
    struct Offer: Equatable, Sendable {
        var voice = true
        var effects = true
        var emoji = true
        var mentions = true
        var camera = true
        var language = true

        static let everything = Offer()
    }

    /// L'état de la barre que la loi lit.
    struct Context: Equatable, Sendable {
        var stage: Stage = .short
        var fieldFocused = false
        var wordCount = 0
        var recording = false
        /// Un vocal arrêté est joint au message (I7).
        var audioAttached = false
        var hasText = false
        /// Un message déjà envoyé est en cours de modification : sa langue reste modifiable (H2).
        var editing = false
        var offer: Offer = .everything
    }

    // MARK: - Placement (A1–A4, B1–B3, I9, I12)

    /// Où une icône se pose.
    enum Spot: Equatable, Sendable {
        case field
        case aboveAdd
        case absent
    }

    /// Ce que porte la fin du champ.
    enum FieldEnd: Equatable, Sendable {
        /// Sans focus : toucher ouvre la caméra, l'appui long la photothèque (A2).
        case photo
        /// Avec le focus, jusqu'à dix mots (A3, A4).
        case language
        case none
    }

    /// Ce qui se pose au-dessus de (+), du haut vers le bas.
    enum AboveAdd: Hashable, Sendable {
        case mention
        case wand
    }

    struct Placement: Equatable, Sendable {
        let mic: Bool
        let wand: Spot
        let emoji: Bool
        let mention: Spot
        let fieldEnd: FieldEnd
        /// L'emoji du champ est devenu le sticker à droite du champ (B2, C1).
        let stickerOnRight: Bool

        /// La colonne au-dessus de (+), dans l'ordre où elle se lit du haut vers le bas (B3).
        var aboveAdd: [AboveAdd] {
            (mention == .aboveAdd ? [.mention] : []) + (wand == .aboveAdd ? [.wand] : [])
        }

        /// Le champ ne porte plus que du texte (B3).
        var fieldHasNoIcon: Bool {
            !mic && wand != .field && !emoji && mention != .field && fieldEnd == .none
        }
    }

    static func placement(_ context: Context) -> Placement {
        let offer = context.offer
        let short = context.stage == .short
        let veryLong = context.stage == .veryLong
        return Placement(
            mic: offer.voice && short && !context.recording && !(context.audioAttached && context.hasText),
            wand: offer.effects ? (short ? .field : .aboveAdd) : .absent,
            emoji: offer.emoji && short,
            mention: offer.mentions ? (veryLong ? .aboveAdd : .field) : .absent,
            // Très long, le champ n'a plus d'icône — sauf la langue d'un message qu'on modifie (H2).
            fieldEnd: veryLong && !(context.editing && context.fieldFocused) ? .none : fieldEnd(context),
            stickerOnRight: offer.emoji && !short)
    }

    private static func fieldEnd(_ context: Context) -> FieldEnd {
        let offer = context.offer
        guard context.fieldFocused, !context.recording else { return offer.camera ? .photo : .none }
        let languageOpen = context.editing || context.wordCount <= languageWordLimit
        return offer.language && languageOpen ? .language : .none
    }

    // MARK: - Le bouton de droite (C1, C2)

    /// Le sticker paraît quand un mot appelle un emoji, ou quand l'emoji du champ y est monté (C1).
    static func offersSticker(suggested: Bool, placement: Placement) -> Bool {
        suggested || placement.stickerOnRight
    }

    /// Envoyer paraît sans clavier, ou avec le clavier d'emojis, où Retour n'envoie pas (A5, C2).
    static func sendVisible(hasContent: Bool, softwareKeyboardShown: Bool, emojiKeyboard: Bool) -> Bool {
        hasContent && (!softwareKeyboardShown || emojiKeyboard)
    }

    // MARK: - Le compteur (B4)

    /// Le compteur se pose au-dessus du bouton de droite, jamais dans le champ.
    enum CounterSpot: Equatable, Sendable {
        case aboveTrailing
        case hidden
    }

    static func counterSpot(_ budget: ComposerCharacterBudget) -> CounterSpot { budget.isVisible ? .aboveTrailing : .hidden }

    /// D3 : la barre réduite porte un point violet dès qu'un contenu attend — réponse, texte, vocal, pièce jointe.
    static func pending(hasContent: Bool, recording: Bool, replying: Bool) -> Bool {
        hasContent || recording || replying
    }
}
