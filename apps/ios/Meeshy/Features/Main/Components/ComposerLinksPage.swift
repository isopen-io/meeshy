import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les liens partagés, sous la puce Liens de l'onglet Meeshy** (#23205). La source est celle de l'écran
/// « Médias, liens et documents » de la conversation (`ConversationMediaHubViewModel`, genre `.link`) : cache
/// d'abord, relecture silencieuse, pagination, recherche. Aucune route nouvelle : la passerelle ne sert les liens
/// que par conversation, la page lit donc ceux de la conversation ouverte. « Ajouter » pose le lien dans le message.
struct ComposerConversationLinks {
    let conversationId: String
    let accentHex: String
    let onLink: (String) -> Void

    /// Le texte du message une fois le lien posé : après une espace quand le texte n'en finit pas par une.
    nonisolated static func inserting(_ url: String, into text: String) -> String {
        guard let last = text.last, !last.isWhitespace else { return text + url }
        return text + " " + url
    }
}

private struct ComposerConversationLinksKey: EnvironmentKey {
    static let defaultValue: ComposerConversationLinks? = nil
}

extension EnvironmentValues {
    var composerConversationLinks: ComposerConversationLinks? {
        get { self[ComposerConversationLinksKey.self] }
        set { self[ComposerConversationLinksKey.self] = newValue }
    }
}

struct ComposerLinksPage: View {
    let links: ComposerConversationLinks
    @StateObject private var model: ConversationMediaHubViewModel
    @State private var query = ""
    @FocusState private var fieldFocused: Bool
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.composerPanelTint) private var tint
    @Environment(\.composerPanelQuery) private var panelQuery

    init(links: ComposerConversationLinks, model: ConversationMediaHubViewModel? = nil) {
        self.links = links
        _model = StateObject(wrappedValue: model ?? ConversationMediaHubViewModel(conversationId: links.conversationId))
    }

    private var isDark: Bool { colorScheme == .dark }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .safeAreaInset(edge: .top, spacing: 0) {
                MeeshySpaceSearchRow(showsField: panelQuery == nil) {
                    ContactsSearchField(placeholder: ComposerLinksCopy.search, query: $query)
                        .focused($fieldFocused)
                        .submitLabel(.search)
                        .onSubmit { fieldFocused = false }
                }
            }
            .task { model.select(.link) }
            .adaptiveOnChange(of: query) { _, text in model.updateQuery(text) }
            .modifier(ComposerPanelQueryFollowing(query: $query))
            .modifier(ComposerPanelFieldFocusReport(focused: fieldFocused))
            .onDisappear { model.close() }
    }

    @ViewBuilder private var content: some View {
        let listing = model.listing
        if listing.items.isEmpty {
            emptyContent(listing.phase)
        } else {
            ScrollView {
                LazyVStack(spacing: MeeshySpacing.md) {
                    ForEach(listing.items) { item in
                        row(item).onAppear { if item.id == listing.items.last?.id { model.loadMore() } }
                    }
                }
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.sm)
            }
            .scrollDismissesKeyboard(.interactively)
        }
    }

    @ViewBuilder
    private func row(_ item: ConversationMediaHubItem) -> some View {
        if case .link(let url, _, _) = item.payload {
            HStack(spacing: MeeshySpacing.sm) {
                LinkPreviewCard(urlString: url, accentColor: links.accentHex, isDark: isDark, reading: item.linkReading)
                MeeshyGlassButton(systemImage: "plus", label: ComposerLinksCopy.add, size: .s36, tone: .theme, tint: tint) {
                    links.onLink(url)
                }
            }
        }
    }

    private var panelAnswered: Bool {
        panelQuery.map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) == model.activeQuery } ?? false
    }

    @ViewBuilder
    private func emptyContent(_ phase: ConversationMediaHubPhase) -> some View {
        switch phase {
        case .loading:
            MediaHubSkeleton(kind: .link)
        case .offline:
            MediaHubStateView(icon: "wifi.slash", message: ConversationMediaHubCopy.offlineEmpty, isDark: isDark,
                              actionTitle: ConversationMediaHubCopy.retry, action: model.retry)
        case .failed:
            MediaHubStateView(icon: "exclamationmark.triangle", message: ConversationMediaHubCopy.error, isDark: isDark,
                              actionTitle: ConversationMediaHubCopy.retry, action: model.retry)
        case .loaded where ComposerMeeshyNothingFound.concludes(panelQuery, answered: panelAnswered):
            ComposerMeeshyNothingFound(filter: .links)
        case .loaded:
            MediaHubStateView(icon: ConversationMediaHubCopy.icon(.link),
                              message: model.activeQuery.map(ConversationMediaHubCopy.emptySearch)
                                  ?? ConversationMediaHubCopy.empty(ConversationMediaHubCopy.kind(.link)),
                              isDark: isDark)
        }
    }
}

enum ComposerLinksCopy {
    static var search: String {
        String(localized: "meeshySpace.search.links", defaultValue: "Chercher dans les liens", bundle: .main)
    }

    static var add: String {
        String(localized: "meeshySpace.links.add", defaultValue: "Ajouter le lien au message", bundle: .main)
    }
}
