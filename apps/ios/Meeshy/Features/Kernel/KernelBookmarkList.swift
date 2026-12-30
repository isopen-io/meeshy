import MeeshySDK
import MeeshyUI
import SwiftUI

/// Les puces « Publications » (#26081) et « Communautés » (#26059) du Kernel : les liens gardés, chacun relu en direct quand sa carte paraît.
struct KernelBookmarkList: View {
    @ObservedObject var model: KernelVaultModel
    @ObservedObject var bookmarks: KernelLiveBookmarks
    /// Dans le panneau d'ajout, on lit sans rien retirer ni quitter ce qu'on écrit.
    var folder = KernelKeptShelf.Folder.publications
    var isBrowsing = true
    var search: KernelSearch?
    var onBack: () -> Void = {}
    @State private var reading: KernelKeptEntry?
    @State private var pendingDelete: KernelKeptEntry?

    var body: some View {
        KernelKeptShelfView(model: model, folder: folder, emptySymbol: "link",
                            empty: folder == .communities ? KernelBookmarkCopy.communitiesEmpty : KernelBookmarkCopy.empty, search: search, onBack: onBack) { entries in
            ForEach(entries) { entry in
                if entry.linkedId != nil {
                    KernelBookmarkRow(entry: entry, bookmarks: bookmarks, isBrowsing: isBrowsing) { pendingDelete = entry }
                } else {
                    // Gardé à part et illisible, ou d'une version plus récente : la ligne le dit.
                    KernelKeptRowView(entry: entry, onOpen: { reading = entry })
                        .modifier(KernelKeptRowActions(onDelete: isBrowsing && model.canDeleteKept(entry) ? { pendingDelete = entry } : nil))
                }
            }
        }
        .modifier(KernelKeptRowHost(model: model, deletes: isBrowsing, reading: $reading, pendingDelete: $pendingDelete))
    }

    /// Là où elle vit. Une communauté passe par la porte des liens touchés, qui referme le Kernel d'abord, sur iPhone et iPad.
    static func open(_ target: KernelKeptLink.Target, ask: (DeepLink) -> Void = { DeepLinkRouter.shared.pendingDeepLink = $0 }) {
        switch target {
        case .post(let id, let type): NotificationCenter.default.post(name: .meeshyOpenTranslatedContent, object: place(of: id, type: type))
        case .community(let id): ask(.community(id: id))
        }
    }

    /// Une story s'ouvre dans son lecteur, une humeur dans sa surface, tout le reste dans sa page.
    static func place(of postId: String, type: String) -> TranslationRequestLedger.Place {
        switch type.uppercased() {
        case "STORY": .story(storyId: postId, commentId: nil)
        case "STATUS": .mood(statusId: postId)
        default: .post(postId: postId, commentId: nil)
        }
    }
}

/// La ligne d'un lien gardé : sa carte, et ses gestes là où le Kernel se gère.
struct KernelBookmarkRow: View {
    let entry: KernelKeptEntry
    let bookmarks: KernelLiveBookmarks
    let isBrowsing: Bool
    let onDelete: () -> Void

    var body: some View {
        if case .link(let link) = entry.summary, let id = entry.linkedId, let type = entry.linkedType {
            KernelBookmarkCard(postId: id, type: type, keptAt: entry.createdAt, bookmarks: bookmarks,
                               onOpen: isBrowsing ? { KernelBookmarkList.open(link.target) } : nil)
                .modifier(KernelKeptRowActions(onDelete: isBrowsing ? onDelete : nil))
        }
    }
}

/// Une publication ou une communauté gardée : ce que le serveur en sert à cet instant, sous les droits du lecteur. Une panne n'est jamais dite
/// « supprimée », et rien ne retire un lien de lui-même.
struct KernelBookmarkCard: View {
    let postId: String
    let type: String
    let keptAt: Date
    @ObservedObject var bookmarks: KernelLiveBookmarks
    /// `nil` : la carte se lit sans s'ouvrir.
    let onOpen: (() -> Void)?
    @State private var now = Date()

    /// Ce que la ligne dit, tiré de la seule réponse du serveur.
    struct Line: Equatable {
        enum Press { case none, open, retry }

        let title: String
        let subtitle: String?
        let isMuted: Bool
        let press: Press

        static func of(_ card: KernelKeptCard, content: KernelLiveBookmarks.Content?, type: String, opens: Bool = true) -> Line {
            let kind = KernelBookmarkCopy.kind(type)
            switch card {
            case .shown:
                return Line(title: content?.title ?? kind, subtitle: [kind, content?.text].compactMap { $0 }.joined(separator: " · "),
                            isMuted: false, press: .open)
            case .opensElsewhere:
                return Line(title: kind, subtitle: opens ? KernelBookmarkCopy.open : nil, isMuted: false, press: .open)
            case .deleted:
                return Line(title: KernelBookmarkCopy.deleted, subtitle: nil, isMuted: true, press: .none)
            case .unavailable:
                return Line(title: KernelBookmarkCopy.unavailable(type), subtitle: KernelKeepCopy.retry, isMuted: true, press: .retry)
            case .unreachable:
                return Line(title: KernelBookmarkCopy.unreachable, subtitle: KernelKeepCopy.retry, isMuted: true, press: .retry)
            case .signedOut:
                return Line(title: KernelBookmarkCopy.signedOut, subtitle: nil, isMuted: true, press: .none)
            }
        }
    }

    var body: some View {
        // Un vrai conteneur, jamais `Group` : dans une liste, passer de l'attente au contenu y annulerait la lecture en cours.
        ZStack {
            if let card = bookmarks.card(of: postId, now: now) {
                row(.of(card, content: bookmarks.content(of: postId, now: now), type: type, opens: onOpen != nil), shows: card == .shown)
            } else {
                HStack(spacing: MeeshySpacing.md) {
                    MeeshySkeleton(shape: .circle(diameter: 44))
                    MeeshySkeleton(shape: .line(widthRatio: 0.7))
                }
                .padding(MeeshySpacing.lg)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(KernelBookmarkCopy.kind(type))
            }
        }
        .task { await bookmarks.read(postId, type: type) }
        // L'échéance passe pendant que la carte est à l'écran : elle se ferme à l'heure.
        .task(id: bookmarks.expiry(of: postId)) {
            now = Date()
            guard let expiry = bookmarks.expiry(of: postId), expiry > now else { return }
            do { try await Task.sleep(for: .seconds(expiry.timeIntervalSince(now))) } catch { return }
            now = Date()
        }
    }

    private func row(_ line: Line, shows: Bool) -> some View {
        let day = KernelKeptRowView.shortDay(keptAt)
        let below = [day, line.subtitle?.replacingOccurrences(of: "\n", with: " ")].compactMap { $0 }.joined(separator: " · ")
        return MeeshyPersonRow(title: line.title, subtitle: below, outfit: line.isMuted && line.press == .none ? .muted : .normal,
                               label: [line.title, line.subtitle, day].compactMap { $0 }.joined(separator: ", "), onPress: press(line.press)) {
            if shows, let image = bookmarks.images[postId] {
                Image(uiImage: image).resizable().scaledToFill()
                    .frame(width: 44, height: 44)
                    .clipShape(MeeshyRadius.card(MeeshyRadius.sm))
            } else {
                MeeshyMedallion(systemImage: line.isMuted ? "link" : KernelBookmarkCopy.symbol(type),
                                kind: line.isMuted ? .neutral : .accent, shape: .squircle, size: .s44)
            }
        }
    }

    private func press(_ press: Line.Press) -> (() -> Void)? {
        switch press {
        case .none: nil
        case .open: onOpen
        case .retry: { Task { await bookmarks.retry(postId, type: type) } }
        }
    }
}
