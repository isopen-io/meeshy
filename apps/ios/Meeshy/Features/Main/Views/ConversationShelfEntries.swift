import MeeshySDK
import MeeshyUI
import SwiftUI

/// Les entrées de rangement, au-dessus de World (#26776) : « Archives » et « Chats protégés » changent ce que la liste
/// montre et se referment au second toucher ; « Kernel » ouvre le coffre, derrière son code (#26777).
struct ConversationShelfEntries: View {
    @ObservedObject var model: ConversationShelfModel
    let conversations: [Conversation]
    @Binding var selectedFilters: Set<ConversationFilter>
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    private var shown: [ConversationShelf] { ConversationShelf.allCases.filter(model.reveal.shows) }

    var body: some View {
        VStack(spacing: 0) {
            ForEach(shown) { shelf in
                row(shelf).transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .meeshyAnimation(MeeshyAnimation.springDefault, reduced: MeeshyMotion.reducedFade, value: shown)
    }

    private func row(_ shelf: ConversationShelf) -> some View {
        let line = ConversationShelfLine.of(shelf, conversations: conversations, scope: model.scope, isOpen: isOpen(shelf))
        return MeeshyPersonRow(title: line.title, subtitle: line.subtitle, showsDivider: false, label: line.spoken, onPress: { open(shelf) }) {
            MeeshyMedallion(systemImage: line.symbol, kind: isOpen(shelf) ? .accent : .neutral, shape: .squircle, size: .s44)
        } trailing: {
            Group {
                if let badge = line.badge {
                    MeeshyBadge(.count(badge), kind: shelf == .protected ? .accent : .neutral)
                } else {
                    Image(systemName: isOpen(shelf) ? "chevron.up" : "chevron.forward")
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
            }
            .accessibilityHidden(true)
        }
        .accessibilityAddTraits(isOpen(shelf) ? .isSelected : [])
        .accessibilityIdentifier("conversation.shelf.\(shelf)")
    }

    private func isOpen(_ shelf: ConversationShelf) -> Bool {
        ConversationShelf.open(model.scope, filters: selectedFilters) == shelf
    }

    private func open(_ shelf: ConversationShelf) {
        guard shelf != .kernel else { return KernelOpenPresenter.shared.open(on: .chats) }
        let opens = !isOpen(shelf)
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            model.showProtected(shelf == .protected && opens)
            selectedFilters = shelf == .archives && opens ? [.archived] : ConversationFilterComposition.neutral
        }
    }
}

/// « Chats protégés » dans le sélecteur d'apps (#26800) : iOS y photographie l'écran avant que la liste se referme. Un fond
/// opaque la couvre dès que l'app n'est plus au premier plan. Posé PAR-DESSUS la liste, jamais comme un effet sur elle.
struct ProtectedChatsCover: View {
    @ObservedObject var model: ConversationShelfModel
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        if Self.hides(showsProtected: model.scope.showsProtected, phase: scenePhase) {
            ZStack {
                ThemeManager.shared.backgroundPrimary
                Image(systemName: "lock.fill")
                    .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .semibold))
                    .foregroundStyle(.secondary)
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
        }
    }

    nonisolated static func hides(showsProtected: Bool, phase: ScenePhase) -> Bool {
        showsProtected && phase != .active
    }
}

/// Une entrée ouverte sur rien. Comment y ranger un chat se lit sur l'entrée elle-même, juste au-dessus.
struct ConversationShelfEmptyState: View {
    let shelf: ConversationShelf

    var body: some View {
        EmptyStateView(icon: shelf == .protected ? "lock" : "archivebox",
                       title: shelf == .protected ? ConversationShelfCopy.noProtected : ConversationShelfCopy.noArchive,
                       compact: LentilleFeatureFlag.isLentilleListEnabled)
            .padding(.top, 60)
            .transition(.opacity)
    }
}

/// Ce qu'une entrée dit : son nom, une ligne utile, et ce qui attend dedans.
struct ConversationShelfLine: Equatable {
    let title: String
    let subtitle: String?
    let symbol: String
    let badge: Int?

    static func of(_ shelf: ConversationShelf, conversations: [Conversation], scope: ConversationListScope, isOpen: Bool) -> ConversationShelfLine {
        let back = isOpen ? ConversationShelfCopy.back : nil
        switch shelf {
        case .archives:
            let count = conversations.filter { $0.userState.isArchived && $0.userState.deletedForUserAt == nil && !scope.isPutAway($0.id) }.count
            return ConversationShelfLine(title: ConversationShelfCopy.archives, subtitle: count == 0 ? ConversationShelfCopy.noArchive : back,
                                         symbol: "archivebox.fill", badge: count == 0 ? nil : count)
        case .protected:
            let unread = conversations.filter { scope.protected.contains($0.id) }.reduce(0) { $0 + $1.userState.unreadCount }
            return ConversationShelfLine(title: ConversationShelfCopy.protected,
                                         subtitle: scope.protected.isEmpty ? ConversationShelfCopy.howToProtect : back,
                                         symbol: "lock.fill", badge: unread == 0 ? nil : unread)
        case .kernel:
            return ConversationShelfLine(title: ConversationShelfCopy.kernel, subtitle: ConversationShelfCopy.kernelCode,
                                         symbol: "lock.square.stack.fill", badge: nil)
        }
    }

    var spoken: String { [title, badge.map { LocalizedNumber.exact($0) }, subtitle].compactMap(\.self).joined(separator: ", ") }
}

enum ConversationShelfCopy {
    static var archives: String { String(localized: "conversation.filter.archived", defaultValue: "Archives", bundle: .main) }
    static var noArchive: String { String(localized: "conversation.shelf.archives.empty", defaultValue: "Aucun chat archivé", bundle: .main) }
    static var protected: String { String(localized: "conversation.shelf.protected", defaultValue: "Chats protégés", bundle: .main) }
    static var noProtected: String { String(localized: "conversation.shelf.protected.none", defaultValue: "Aucun chat protégé", bundle: .main) }
    static var howToProtect: String {
        String(localized: "conversation.shelf.protected.empty", defaultValue: "Appui long sur un chat, puis Verrouiller", bundle: .main)
    }
    static var kernel: String { String(localized: "conversation.shelf.kernel", defaultValue: "Chats du Kernel", bundle: .main) }
    static var kernelCode: String { String(localized: "conversation.shelf.kernel.code", defaultValue: "S'ouvrent avec le code du Kernel", bundle: .main) }
    static var back: String { String(localized: "conversation.shelf.back", defaultValue: "Toucher pour revenir à tous les chats", bundle: .main) }
    /// Dit au moment où le chat quitte la liste : sans ce mot, il aurait l'air perdu.
    static func protectedNow(_ name: String, byCode: Bool) -> String {
        let format = byCode
            ? String(localized: "conversation.shelf.protected.done.code",
                     defaultValue: "%@ est dans Chats protégés : tape ton code dans la recherche.", bundle: .main)
            : String(localized: "conversation.shelf.protected.done",
                     defaultValue: "%@ est dans Chats protégés : tire la liste deux fois.", bundle: .main)
        return String(format: format, name)
    }
}
