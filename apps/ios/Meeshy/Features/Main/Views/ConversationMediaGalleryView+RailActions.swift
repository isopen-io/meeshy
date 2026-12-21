import SwiftUI
import MeeshySDK
import MeeshyUI

// Les actions du rail : la galerie RÉSOUT ses verdicts, la loi des actions d'un
// média (`MediaPieceActionLaw`, #25188) les ORDONNE et les NOMME, le rail
// (`GalleryRailActions`) les rend.
extension ConversationMediaGalleryView {
    func mediaActions(_ att: MessageAttachment) -> some View {
        let route = replyRoute(att)
        return GalleryRailActions(
            attachment: att,
            offers: railOffers(att, replyRoute: route),
            kernelRequest: currentSaveRequest,
            coordinator: saveCoordinator,
            reactionIsOpen: reactionBarOpen,
            replyHint: route == .composeInPlace
                ? String(localized: "media.reply.hint.inPlace",
                         defaultValue: "Ouvre la zone de saisie au-dessus de ce média, en le citant.",
                         bundle: .main)
                : String(localized: "media.reply.hint",
                         defaultValue: "Cite le message qui porte ce média et revient au composer.",
                         bundle: .main),
            reactionTint: Color(hex: accentColor),
            perform: { performRailAction($0, on: att, route: route) }
        )
    }

    /// **« Réagir » est une ACTION, pas un ornement** : la loi décide de
    /// l'EXISTENCE du bouton, une pièce protégée n'a même pas d'entrée vers le
    /// geste. `composableMedia` (#6709) : « Post it » seulement sur une pièce qui
    /// a sa cible. Enregistrer et Kernel se complètent au rail, qui lit le
    /// portillon de sortie de l'hôte.
    private func railOffers(_ att: MessageAttachment, replyRoute: FullscreenReplyRoute) -> MediaPieceActionLaw.Offers {
        MediaPieceActionLaw.Offers(
            react: AttachmentReactionOffer.offersReaction(surface: .fullscreen,
                                                          attachment: att,
                                                          hasHandler: onReactToMedia != nil && (reactableMedia?(att) ?? true)),
            reply: replyRoute != .none,
            forward: currentOffersForward,
            imager: GalleryImagerOffer.action(for: att, onImagerMedia, offered: imageableMedia) != nil,
            save: currentSaveSubject != nil,
            keepInKernel: currentSaveRequest != nil,
            postIt: onComposeWithMedia != nil && (composableMedia?(att) ?? true)
        )
    }

    /// **Un média PROTÉGÉ ne se cite pas**, et **la ROUTE décide, pas deux `if`
    /// côte à côte** : sans elle, un hôte qui câble les deux rappels monterait la
    /// barre PENDANT que la galerie se referme sous elle. `replyableMedia` : un
    /// hôte de post ne relaie que ce qu'il sait citer.
    private func replyRoute(_ att: MessageAttachment) -> FullscreenReplyRoute {
        FullscreenReplyRoute.route(
            isProtected: ComposableAttachment.isProtected(att),
            hasInPlaceComposer: onSendReplyToMedia != nil && replyCitation != nil,
            hasThreadHandOff: onReplyToMedia != nil && (replyableMedia?(att) ?? true)
        )
    }

    private func performRailAction(_ action: MediaPieceAction, on att: MessageAttachment, route: FullscreenReplyRoute) {
        switch action {
        case .react:
            meeshyWithMotion(.rise, reduceMotion: motionReduced) {
                reactionBarOpen.toggle()
            }
        case .reply:
            replyFromRail(att, route: route)
        case .forward:
            forwardCurrent()
        case .imager:
            GalleryImagerOffer.action(for: att, onImagerMedia, offered: imageableMedia)?()
        case .save:
            requestSaveCurrent()
        case .postIt:
            onComposeWithMedia?(att)
        case .keepInKernel:
            break
        }
    }

    /// **Les deux ouvertures ne partagent pas le bas de l'écran** : la traînée
    /// d'émojis et le champ de saisie vivent dans deux `@State` indépendants ;
    /// c'est au geste qui ouvre le second de congédier la première.
    private func replyFromRail(_ att: MessageAttachment, route: FullscreenReplyRoute) {
        switch route {
        case .composeInPlace:
            meeshyWithMotion(.rise, reduceMotion: motionReduced) {
                reactionBarOpen = false
                replyTarget = att
            }
        case .handOffToThread:
            onReplyToMedia?(att)
        case .none:
            break
        }
    }
}
