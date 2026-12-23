import CoreGraphics
import MeeshySDK

/// La carte de l'aperçu, calculée UNE fois par état : la feuille la relit des
/// dizaines de fois par rendu. Aucune vue ne l'observe.
final class ImagerCardMemo {

    struct Key: Equatable {
        let whole: MessageCardSubject
        let choices: ImagerChoices
        let disposition: MessageCardDisposition
        let linkImage: Bool
        let linkContent: Bool
        let backdrop: Bool

        var card: ImagerCard {
            ImagerCard(whole, choices: choices, disposition: disposition, linkImage: linkImage, linkContent: linkContent, backdrop: backdrop)
        }
    }

    private var held: (key: Key, card: ImagerCard)?

    func card(_ key: Key) -> ImagerCard {
        if let held, held.key == key { return held.card }
        let card = key.card
        held = (key, card)
        return card
    }

    nonisolated deinit {}
}
