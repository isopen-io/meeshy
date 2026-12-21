import Foundation
import MeeshySDK

/// **Ce que fait l'appui long sur une bulle** (#25117, planche
/// `docs/product/menu-message-gestes/AppuiLong.dc.html`, règles 2 et 8).
///
/// Bêta éteinte, rien ne change : l'appui long ouvre le menu Meeshy. Bêta
/// allumée, tenir une bulle y RÉPOND — citation posée, clavier focalisé, barre
/// d'emojis au-dessus — si la loi du menu offre la réponse ; sinon il n'ouvre
/// que la barre si elle offre la réaction ; sinon rien, le menu restant au
/// double toucher.
///
/// Une demande de MENU (`MessagePressIntent.menu` : double toucher, action
/// VoiceOver) ouvre toujours le menu Meeshy, bêta allumée ou non (#25118).
///
/// Sur une PIÈCE d'un carrousel, la citation nomme la pièce et la barre réagit
/// à la pièce. Une pièce protégée ne se cite pas et ne se vise pas : la réponse
/// et la barre visent alors le message entier.
enum MessageLongPressRoute: Equatable {
    case overlayMenu
    case reply(pieceId: String?, withReactionBar: Bool)
    case reactionBar(pieceId: String?)
    case nothing

    struct Offer: Equatable {
        let canReply: Bool
        let canReact: Bool

        /// Le verdict du MENU pour ce message : la réponse telle que la feuille
        /// « Plus… » la range (`MessageRowOffer`), la réaction telle que la
        /// barre du menu l'offre. Aucune règle locale.
        static func of(_ message: Message, authority: ConversationMenuAuthority, now: Date = Date()) -> Offer {
            let menu = MessageMenuContext.make(message: message, facts: MessageMenuFacts(), authority: authority, now: now)
            return Offer(canReply: MessageRowOffer(menu: menu).canReply, canReact: menu.canReact)
        }
    }

    static func resolve(betaEnabled: Bool, offer: Offer, piece: String?, intent: MessagePressIntent = .hold) -> MessageLongPressRoute {
        guard betaEnabled, intent == .hold else { return .overlayMenu }
        if offer.canReply { return .reply(pieceId: piece, withReactionBar: offer.canReact) }
        if offer.canReact { return .reactionBar(pieceId: piece) }
        return .nothing
    }

    /// Le clavier se baisse avant le menu, qui s'ouvre en surcouche et
    /// paraîtrait derrière lui. Bêta allumée, l'appui long ne présente jamais
    /// ce menu : il répond (et lève le clavier), ouvre la barre, ou ne fait rien.
    static func keyboardYields(betaEnabled: Bool) -> Bool { !betaEnabled }
}
