import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Chercher dans le Kernel ouvert** (#26246) : les fichiers par leur nom, les messages et les liens gardés par ce qu'ils
/// disent, parmi ce que le code a déjà déchiffré en mémoire. Le texte cherché ne part jamais au serveur et s'efface avec le Kernel.
struct KernelSearch {
    let words: ComposerContactQuery
    /// Les messages et les liens gardés qui répondent, toutes puces confondues.
    let kept: [KernelKeptEntry]
    /// Une lecture coupée : elle se dit et se relance, au lieu de conclure « Aucun résultat ».
    let failure: Failure?
    let nothing: KernelNothingFound

    struct Failure {
        let title: String
        /// Les messages eux-mêmes manquent, pas seulement le contenu d'un lien.
        let isShelf: Bool
        let retry: () -> Void
    }

    static var prompt: String {
        String(localized: "kernel.search", defaultValue: "Chercher dans le Kernel", bundle: .main)
    }

    static func found(_ entries: [KernelEntry], words: ComposerContactQuery) -> [KernelEntry] {
        words.isEmpty ? entries : entries.filter { words.matches([$0.manifest.shownName]) }
    }

    func kept(in folder: KernelKeptShelf.Folder) -> [KernelKeptEntry] { kept.filter { $0.folder == folder } }

    /// Un lien qui ne se charge pas ne cache aucun message.
    func failure(in folder: KernelKeptShelf.Folder) -> Failure? {
        guard let failure, failure.isShelf || folder != .conversations else { return nil }
        return failure
    }
}

/// Retrouve ce qui est gardé. Le texte replié se retient par ligne : il ne se replie pas à chaque lettre. L'accueil du Kernel
/// tient cet objet ; le Kernel fermé, tout part avec lui.
@MainActor
final class KernelKeptFinder {
    nonisolated deinit {}
    private var folded: [String: (source: String, haystack: String)] = [:]

    func found(_ entries: [KernelKeptEntry], words: ComposerContactQuery, in bookmarks: KernelLiveBookmarks) -> [KernelKeptEntry] {
        guard !words.isEmpty else { return [] }
        return entries.filter { words.matches(folded: haystack(of: $0, bookmarks)) }
    }

    private func haystack(of entry: KernelKeptEntry, _ bookmarks: KernelLiveBookmarks) -> String {
        let source = Self.texts(of: entry, in: bookmarks).compactMap { $0 }.joined(separator: "\n")
        if let known = folded[entry.id], known.source == source { return known.haystack }
        let haystack = ComposerContactQuery.haystack([source])
        folded[entry.id] = (source, haystack)
        return haystack
    }

    /// Ce que la ligne montre, et tout le texte du message ; d'un lien, seulement ce que le serveur en sert à cet instant.
    static func texts(of entry: KernelKeptEntry, in bookmarks: KernelLiveBookmarks) -> [String?] {
        switch entry.summary {
        case .message(let author, _, let messageType, let excerpt, _, _, let conversation):
            return [author, conversation, excerpt ?? KernelKeptCopy.kind(messageType), entry.searchText]
        case .link:
            guard let id = entry.linkedId, let type = entry.linkedType, let card = bookmarks.card(of: id),
                  card == .shown || card == .opensElsewhere else { return [] }
            let line = KernelBookmarkCard.Line.of(card, content: bookmarks.content(of: id), type: type, opens: false)
            return [line.title, line.subtitle]
        case .newer, .unreadable:
            return []
        }
    }
}

/// Avant de conclure, la recherche lit tout ce qui est gardé : les pages jusqu'au bout, puis ce que disent les liens. Elle suit
/// la lecture, pas l'écran : des pages arrivées dans la même image laissaient la suite en plan.
struct KernelSearchReading: ViewModifier {
    @ObservedObject var model: KernelVaultModel
    let bookmarks: KernelLiveBookmarks
    var isNeeded = true

    func body(content: Content) -> some View {
        // Une lecture coupée attend « Réessayer », qui la relance.
        content.task(id: isNeeded && model.servesMessages && !model.keptShelf.hasFailed) { await readOn() }
    }

    private func readOn() async {
        guard isNeeded, model.servesMessages else { return }
        for await shelf in model.$keptShelf.values {
            guard model.isOpen, !shelf.hasFailed else { return }
            if shelf.isReading { continue }
            if shelf.entries != nil, shelf.cursor == nil {
                await model.apart.readToEnd()
                bookmarks.readTexts(of: model.readableKept)
            } else if shelf.entries == nil {
                await model.openShelf()
            } else {
                await model.readShelf(fromStart: false)
            }
        }
    }
}

/// « Rien dans … », « Aucun résultat », ou l'attente. Tant que ce bloc est à l'écran, ce qui est gardé finit de se lire.
struct KernelNothingFound: View {
    let block: ComposerPanelNothingFound
    let reading: KernelSearchReading

    var body: some View { block.modifier(reading) }
}

/// La lecture coupée, à la place des résultats. Clavier ouvert, l'image cède sa place à « Réessayer ».
struct KernelSearchFailureBlock: View {
    let title: String
    let retry: () -> Void

    var body: some View {
        ViewThatFits(in: .vertical) {
            block(showsImage: true)
            ScrollView(.vertical, showsIndicators: false) { block(showsImage: false) }
        }
        // Dite une fois : le clavier qui va et vient change la forme du bloc, pas l'erreur.
        .onAppear {
            HapticFeedback.error()
            AdaptiveAccessibility.announce(title, priority: .high)
        }
    }

    private func block(showsImage: Bool) -> some View {
        MeeshyStateBlock(kind: .error, title: title, primary: MeeshyStateBlockAction(title: KernelKeepCopy.retry, perform: retry),
                         art: .none, isOverContent: !showsImage, announces: false)
            .padding(.vertical, MeeshySpacing.sm)
    }
}

/// Le champ de l'écran quand aucun panneau n'en pose un : la feuille de Sécurité, celle du toast.
struct KernelSearchField: View {
    let query: ComposerPanelQuery

    var body: some View {
        MeeshyField(KernelSearch.prompt, text: query.text, input: .search, prompt: KernelSearch.prompt,
                    leading: .icon(systemImage: "magnifyingglass"), tone: .theme, onChange: query.write)
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.top, MeeshySpacing.sm)
    }
}

/// « Chercher partout » : les fichiers, puis les messages rangés par conversation, puis les liens, avec les gestes de leurs puces.
struct KernelEverywhereList: View {
    @ObservedObject var model: KernelVaultModel
    let bookmarks: KernelLiveBookmarks
    let files: [KernelEntry]
    let search: KernelSearch
    let selection: KernelSelection
    /// Dans le panneau d'ajout, ce qui est gardé se lit seulement.
    let isBrowsing: Bool
    let onTouch: (KernelEntry) -> Void
    let onHold: (KernelEntry) -> Void
    @State private var reading: KernelKeptEntry?
    @State private var pendingDelete: KernelKeptEntry?

    var body: some View {
        Group {
            if !files.isEmpty || !search.kept.isEmpty {
                KernelEntryList(model: model, entries: files, title: search.kept.isEmpty ? nil : KernelHomeCopy.files,
                                selection: selection, onTouch: onTouch, onHold: onHold) { kept }
            } else if let failure = search.failure {
                KernelSearchFailureBlock(title: failure.title, retry: failure.retry)
            } else {
                search.nothing
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .modifier(KernelKeptRowHost(model: model, deletes: isBrowsing, reading: $reading, pendingDelete: $pendingDelete))
    }

    @ViewBuilder private var kept: some View {
        KernelKeptMessageSections(model: model, entries: search.kept(in: .conversations), deletes: isBrowsing,
                                  onOpen: { reading = $0 }, onDelete: { pendingDelete = $0 })
        links(.publications, title: KernelBookmarkCopy.folder)
        links(.communities, title: KernelBookmarkCopy.communities)
        if let failure = search.failure { KernelKeptRetryRow(retry: failure.retry) }
    }

    @ViewBuilder private func links(_ folder: KernelKeptShelf.Folder, title: String) -> some View {
        let entries = search.kept(in: folder)
        if !entries.isEmpty {
            Section {
                ForEach(entries) { entry in
                    KernelBookmarkRow(entry: entry, bookmarks: bookmarks, isBrowsing: isBrowsing) { pendingDelete = entry }
                }
            } header: {
                KernelListHeader(title: title)
            }
        }
    }
}
