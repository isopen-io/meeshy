import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La carte d'une publication, en lecture (#26806)

/// **Les cartes de publication d'une scène lue** : un toucher ouvre la
/// publication, et chaque affichage en compte UNE impression, jamais une vue.
struct SceneContentCardReaderOverlay: View {
    let cards: [SceneOpenings.Card]
    /// La scène est-elle celle que le lecteur regarde ?
    let isOnScreen: Bool
    /// `false` : une vignette. Elle compte, mais son toucher reste à son hôte.
    let opens: Bool
    let willOpen: () -> Void

    var body: some View {
        GeometryReader { geo in
            ForEach(cards) { card in
                SceneContentCardTarget(card: card,
                                       frame: StorySceneLinkFrame.frame(for: card.posed.sticker, canvasSize: geo.size),
                                       isOnScreen: isOnScreen, opens: opens, willOpen: willOpen)
            }
        }
    }
}

private struct SceneContentCardTarget: View {
    let card: SceneOpenings.Card
    let frame: CGRect
    let isOnScreen: Bool
    let opens: Bool
    let willOpen: () -> Void

    @State private var face: SceneContentCardFace?
    @Environment(\.openURL) private var openURL

    var body: some View {
        target
            .countsImpression(of: SceneContentReach.countedPostId(card.publication, state: face?.state,
                                                                  isOnScreen: isOnScreen)) {
                SharedImpressionBatchers.citation.record($0)
            }
            .task(id: card.publication) { await follow(card.publication) }
    }

    @ViewBuilder
    private var target: some View {
        if opens, SceneContentReach.mayOpen(state: face?.state) {
            SceneObjectTapTarget(objectId: card.id, frame: frame,
                                 label: SceneContentReach.label(for: face, type: card.publication.type),
                                 willOpen: willOpen) { openURL(card.posed.url) }
        } else {
            Color.clear
                .frame(width: frame.width, height: frame.height)
                .position(x: frame.midX, y: frame.midY)
                .allowsHitTesting(false)
                .accessibilityElement()
                .accessibilityLabel(SceneContentReach.label(for: face, type: card.publication.type))
                .accessibilityHidden(!opens)
        }
    }

    private func follow(_ publication: SceneContentRef) async {
        guard let provider = SceneContentCards.provider else { return }
        face = provider.remembered(publication)
        await provider.refresh(publication) { face = $0 }
    }
}

/// **Ce qu'une carte de publication compte, ouvre et dit**, selon ce que le
/// lecteur a le droit d'en lire.
enum SceneContentReach {

    /// La publication dont cet affichage compte une impression. Rien tant que la
    /// carte ne la montre pas : ni pendant la lecture, ni si elle est
    /// indisponible, ni sur une scène que personne ne regarde.
    static func countedPostId(_ publication: SceneContentRef, state: SceneContentCardFace.State?,
                              isOnScreen: Bool) -> String? {
        isOnScreen && state == .ready ? publication.postId : nil
    }

    /// Une publication indisponible n'a rien à ouvrir ; une carte qui se charge, si.
    static func mayOpen(state: SceneContentCardFace.State?) -> Bool { state != .unavailable }

    /// Ce que VoiceOver lit : la sorte et l'auteur, la description, les compteurs.
    static func label(for face: SceneContentCardFace?, type: PostType) -> String {
        guard let face, face.state != .loading else { return ContentLinkCardCopy.kind(type) }
        guard face.state == .ready else { return ContentLinkCardCopy.unavailable }
        let title = face.author.map { ContentLinkCardCopy.byAuthor(face.kind, author: $0) } ?? face.kindTitle
        let counters = face.counts.map { counts in
            [ContentLinkCardCopy.views(counts.views), ContentLinkCardCopy.likes(counts.likes),
             ContentLinkCardCopy.comments(counts.comments)].joined(separator: ", ")
        }
        return [title, face.text, counters].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ". ")
    }
}
