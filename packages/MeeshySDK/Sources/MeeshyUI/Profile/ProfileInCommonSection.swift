import SwiftUI
import MeeshySDK

/// « En commun » sur la Vitrine de l'autre (#19377, planche `Autre-Commun`) : le résumé, nos conversations, puis nos
/// communautés (K43), nos amis (K48 puis K39), nos médias (K04 + K49, un vocal par K35) et notre histoire (K53). Une
/// partie que le cercle commun n'ouvre pas ne se montre pas (#19674) : « Pour aller plus loin » dit le chemin. Rien en
/// commun : le bloc d'état du kit (K38, planche `Etat-Vide` § 6). Sans donnée servie ni en cache, seules les conversations.
struct ProfileInCommonSection<Conversations: View>: View {
    let userId: String?
    let source: any ProfileInCommonLoading
    let conversationCount: Int
    let isLoadingConversations: Bool
    let tint: Color
    let accentHex: String
    let onFirstMessage: (() -> Void)?
    let onOpenImage: (String) -> Void
    private let conversations: Conversations

    @StateObject private var model = ProfileInCommonModel()

    init(userId: String?, source: any ProfileInCommonLoading, conversationCount: Int, isLoadingConversations: Bool,
         tint: Color, accentHex: String,
         onFirstMessage: (() -> Void)?, onOpenImage: @escaping (String) -> Void,
         @ViewBuilder conversations: () -> Conversations) {
        self.userId = userId
        self.source = source
        self.conversationCount = conversationCount
        self.isLoadingConversations = isLoadingConversations
        self.tint = tint
        self.accentHex = accentHex
        self.onFirstMessage = onFirstMessage
        self.onOpenImage = onOpenImage
        self.conversations = conversations()
    }

    var body: some View {
        let digest = model.digest(conversations: conversationCount)
        VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
            header(digest)
            if let digest, digest.isNothingInCommon, !isLoadingConversations {
                nothingInCommon(digest)
            } else {
                conversations
                if let digest {
                    ProfileInCommonParts(digest: digest, model: model, userId: userId ?? "", source: source,
                                         tint: tint, accentHex: accentHex, onOpenImage: onOpenImage)
                }
            }
        }
        .task(id: userId) {
            guard let userId, !userId.isEmpty else { return }
            await model.open(userId: userId, using: source)
        }
        .accessibilityIdentifier("profile.inCommon")
    }

    /// « En commun », nos conversations en face (#25225) : chaque partie dit son propre nombre dans son en-tête.
    private func header(_ digest: ProfileInCommonDigest?) -> some View {
        MeeshySectionHeader(
            title: String(localized: "profile.relation.section.common", defaultValue: "En commun", bundle: .module),
            lead: { EmptyView() },
            accessory: {
                if let total = ProfileInCommonCopy.conversationsTotal(conversationCount) {
                    ProfileInCommonTrailingTotal(text: total)
                        .accessibilityIdentifier("profile.inCommon.summary")
                }
            }
        )
        .padding(.horizontal, MeeshySpacing.xl)
    }

    /// Rien en commun : trois tuiles fantômes, la phrase, et écrire le premier message quand c'est possible. Sans
    /// premier message à offrir, la bande compacte seule : un vide plein écran sans sortie ne se dessine pas (#22100).
    @ViewBuilder
    private func nothingInCommonBlock() -> some View {
        if let onFirstMessage {
            MeeshyStateBlock(
                kind: .empty,
                title: ProfileInCommonCopy.nothingInCommon,
                primary: MeeshyStateBlockAction(title: ProfileInCommonCopy.firstMessage, systemImage: "bubble.left") {
                    onFirstMessage()
                },
                art: .ghost(.tile, count: 3),
                tint: tint
            )
        } else {
            MeeshyStateBlock(kind: .empty, title: ProfileInCommonCopy.nothingInCommon, size: .compact, tint: tint)
        }
    }

    private func nothingInCommon(_ digest: ProfileInCommonDigest) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            nothingInCommonBlock()
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .accessibilityIdentifier("profile.inCommon.empty")
    }
}

/// Les parties servies, dans l'ordre de la planche.
private struct ProfileInCommonParts: View {
    let digest: ProfileInCommonDigest
    @ObservedObject var model: ProfileInCommonModel
    let userId: String
    let source: any ProfileInCommonLoading
    let tint: Color
    let accentHex: String
    let onOpenImage: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
            if !digest.communities.isEmpty {
                ProfileInCommonCommunities(communities: digest.communities, total: digest.communitiesTotal,
                                           accentHex: accentHex)
            }
            if !digest.friends.isEmpty {
                ProfileInCommonFriends(digest: digest, tint: tint, accentHex: accentHex)
            }
            if let kind = model.shownFilter(in: digest) {
                ProfileInCommonMedia(
                    digest: digest, kind: kind, items: model.media(of: kind, in: digest), tint: tint,
                    onSelect: { chosen in Task { await model.select(chosen, userId: userId, using: source) } },
                    onOpenImage: onOpenImage,
                    isImageOnDevice: source.imageOnDeviceProbe,
                    onReachEnd: { Task { await model.loadMore(kind, userId: userId, using: source) } }
                )
            }
            if !digest.history.isEmpty {
                ProfileInCommonHistory(steps: digest.history, tint: tint)
            }
        }
    }
}

