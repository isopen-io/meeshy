import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Une légende et la carte du contenu qu'elle cite** (#19363, décision
/// #21305) — monté par le lecteur de story et par celui des réels.
///
/// L'hôte garde le RENDU de sa légende (`MediaCaptionOverlay`, ses retraits,
/// son dépliage) et reçoit le texte à lire : sans l'adresse tant que la carte
/// la représente (`CaptionContentLink.displayedCaption`), rien du tout quand un
/// partage nu n'est plus que sa carte. La carte se pose SOUS la légende, comme
/// sur le web (#21307), à la place que le texte libère.
///
/// Cet hôte ne prend aucun geste : seul le bouton de la carte reçoit le doigt,
/// dans son cadre. Le reste de la bande appartient au lecteur.
struct CaptionWithContentCard<Caption: View>: View {
    let caption: String
    /// Le contenu légendé : un lien vers lui-même ne devient jamais sa carte.
    let excludedPostId: String?
    /// Le retrait de la légende, que la carte reprend pour s'aligner sur elle.
    let horizontalInset: CGFloat
    @ViewBuilder let captionView: (String) -> Caption

    var body: some View {
        if let match = CaptionContentLink.match(in: caption, excludingPostId: excludedPostId) {
            CaptionLinkedContent(caption: caption, match: match, excludedPostId: excludedPostId,
                                 horizontalInset: horizontalInset, captionView: captionView)
                .id(CaptionCardIdentity(match: match, excludedPostId: excludedPostId))
        } else {
            captionView(caption)
        }
    }
}

/// Le modèle d'une carte exclut le contenu légendé : deux stories qui portent
/// le même lien suivi n'en partagent donc pas un.
private struct CaptionCardIdentity: Hashable {
    let match: ContentLinkMatch
    let excludedPostId: String?
}

/// La légende dont un lien est élu : le modèle de la carte de bulle, cache
/// d'abord — une carte déjà vue paraît à la première image, sans squelette.
private struct CaptionLinkedContent<Caption: View>: View {
    let caption: String
    let match: ContentLinkMatch
    let horizontalInset: CGFloat
    let captionView: (String) -> Caption

    @StateObject private var model: ContentLinkCardViewModel
    @Environment(\.routerCommands) private var router

    init(caption: String, match: ContentLinkMatch, excludedPostId: String?, horizontalInset: CGFloat,
         captionView: @escaping (String) -> Caption) {
        self.caption = caption
        self.match = match
        self.horizontalInset = horizontalInset
        self.captionView = captionView
        _model = StateObject(wrappedValue: ContentLinkCardViewModel(
            target: match.target, store: ContentCardStore.shared, excludedPostId: excludedPostId
        ))
    }

    var body: some View {
        let shown = CaptionContentLink.displayedCaption(caption, hiding: match, phase: model.phase)
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if !shown.isEmpty {
                captionView(shown)
            }
            ContentLinkMiniCard(phase: model.phase, onOpen: { model.openFlow(using: router) })
                .padding(.horizontal, horizontalInset)
        }
        .task(id: match) { await model.load() }
    }
}
