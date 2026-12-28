import MeeshySDK
import MeeshyUI
import SwiftUI

private struct KernelOpensOnKey: EnvironmentKey {
    static let defaultValue = KernelHomeChip.home
}

extension EnvironmentValues {
    /// La puce que l'accueil du Kernel montre tant que rien n'y est touché.
    var kernelOpensOn: KernelHomeChip {
        get { self[KernelOpensOnKey.self] }
        set { self[KernelOpensOnKey.self] = newValue }
    }
}

/// Un chat rangé dans le Kernel. Sans conversation, il n'a pas pu être lu : sa ligne reste, et peut encore en sortir.
nonisolated struct KernelChatRow: Identifiable, Equatable {
    let id: String
    let conversation: MeeshyConversation?

    static func == (lhs: KernelChatRow, rhs: KernelChatRow) -> Bool {
        lhs.id == rhs.id && lhs.conversation?.displayName == rhs.conversation?.displayName
            && lhs.conversation?.userState.unreadCount == rhs.conversation?.userState.unreadCount
    }
}

/// Les chats rangés, lus du cache de la liste ; ce qu'il n'a pas se demande au serveur. Le plus récent d'abord.
struct KernelChatsLister {
    var cached: @MainActor () async -> [MeeshyConversation] = {
        await CacheCoordinator.shared.conversations.loadIgnoringExpiry(for: "list")?.items ?? []
    }
    var fetch: @MainActor (String) async -> MeeshyConversation? = { id in
        try? await ConversationService.shared.getById(id).toConversation(currentUserId: AuthManager.shared.currentUser?.id ?? "")
    }

    @MainActor
    func known(_ ids: Set<String>) async -> [KernelChatRow] {
        Self.rows(ids, among: await cached())
    }

    /// Les lignes que le cache n'avait pas.
    @MainActor
    func completed(_ rows: [KernelChatRow]) async -> [KernelChatRow] {
        var found = rows.compactMap(\.conversation)
        for row in rows where row.conversation == nil {
            guard let conversation = await fetch(row.id) else { continue }
            found.append(conversation)
        }
        return Self.rows(Set(rows.map(\.id)), among: found)
    }

    static func rows(_ ids: Set<String>, among conversations: [MeeshyConversation]) -> [KernelChatRow] {
        let known = conversations.filter { ids.contains($0.id) }.sorted { $0.lastMessageAt > $1.lastMessageAt }
        let missing = ids.subtracting(known.map(\.id)).sorted()
        return known.map { KernelChatRow(id: $0.id, conversation: $0) } + missing.map { KernelChatRow(id: $0, conversation: nil) }
    }
}

/// La puce « Chats » du Kernel (#26777) : les chats protégés rangés ici, sur cet appareil. Le Kernel ouvert vaut leur code :
/// un toucher ouvre le chat, un balayage le rend aux chats protégés.
struct KernelChatsShelf: View {
    let model: KernelVaultModel
    var lister = KernelChatsLister()
    private let locks = ConversationLockManager.shared
    @Environment(\.kernelHostLeave) private var hostLeave
    @State private var ids = ConversationLockManager.shared.kernelConversationIds
    /// `nil` : pas encore lus.
    @State private var rows: [KernelChatRow]?

    /// Le Kernel de ce compte n'existe pas, ou plus. Un serveur qui ne répond pas ne le dit pas.
    nonisolated static func isGone(_ phase: KernelPhase) -> Bool {
        switch phase {
        case .intro, .destroyed: true
        case .loading, .unavailable, .locked, .pausedUntil, .open, .failed: false
        }
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onReceive(NotificationCenter.default.publisher(for: .conversationContentLocksDidChange).receive(on: DispatchQueue.main)) { _ in
                ids = locks.kernelConversationIds
            }
            .task(id: ids) {
                let known = await lister.known(ids)
                rows = known
                guard known.contains(where: { $0.conversation == nil }) else { return }
                let completed = await lister.completed(known)
                guard !Task.isCancelled else { return }
                rows = completed
            }
    }

    @ViewBuilder private var content: some View {
        if ids.isEmpty {
            VStack(spacing: MeeshySpacing.lg) {
                MeeshyMedallion(systemImage: "bubble.left.and.bubble.right.fill", size: .s52).accessibilityHidden(true)
                Text(KernelShelfCopy.empty)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize)).foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, MeeshySpacing.xxl)
        } else if let rows {
            List { ForEach(rows) { line($0) } }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
        } else {
            KernelKeptPlaceholders()
        }
    }

    private func line(_ row: KernelChatRow) -> some View {
        KernelChatRowView(row: row, onOpen: { open(row.id) })
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .swipeActions(allowsFullSwipe: false) {
                Button { takeOut(row) } label: { Label(KernelShelfCopy.takeOut, systemImage: "lock.fill") }
                    .tint(MeeshyColors.indigo500)
            }
            .accessibilityActions { Button(KernelShelfCopy.takeOut) { takeOut(row) } }
    }

    /// Le Kernel se referme (ou reste tenu le temps réglé) AVANT que le chat ne s'ouvre.
    private func open(_ id: String) {
        locks.admitFromKernel(id)
        KernelLingering.shared.leave(model, stay: .stored(for: model.account()))
        hostLeave?()
        NotificationCenter.default.post(name: .meeshyNavigateToConversation, object: id)
    }

    private func takeOut(_ row: KernelChatRow) {
        guard locks.removeFromKernel(row.id) else { return HapticFeedback.error() }
        HapticFeedback.success()
    }
}

/// Une ligne : le visage du chat, son nom, ses non-lus.
struct KernelChatRowView: View {
    let row: KernelChatRow
    let onOpen: () -> Void

    var body: some View {
        if let conversation = row.conversation {
            MeeshyPersonRow(title: conversation.displayName, subtitle: KernelKeptRowView.shortDay(conversation.lastMessageAt), onPress: onOpen) {
                avatar(of: conversation)
            } trailing: {
                if conversation.userState.unreadCount > 0 { MeeshyBadge(.count(conversation.userState.unreadCount), kind: .accent) }
            }
        } else {
            MeeshyPersonRow(title: KernelShelfCopy.unread, outfit: .muted, onPress: onOpen) {
                MeeshyMedallion(systemImage: "bubble.left.fill", kind: .neutral, shape: .squircle, size: .s44)
            }
        }
    }

    /// Le visage d'un direct porte la présence et le contour servis pour son pair ; un groupe n'en a pas.
    private func avatar(of conversation: MeeshyConversation) -> some View {
        let isDirect = conversation.type == .direct
        return MeeshyAvatar(name: conversation.displayName, context: .conversationList, kind: isDirect ? .user : .entity,
                            accentColor: conversation.accentColor,
                            avatarURL: isDirect ? conversation.participantAvatarURL : conversation.avatar,
                            presenceState: Self.peer(of: conversation).flatMap { PresenceManager.shared.knownPresenceState(for: $0) },
                            ring: isDirect ? conversation.participantRing : nil)
    }

    static func peer(of conversation: MeeshyConversation) -> String? {
        conversation.type == .direct ? conversation.participantUserId : nil
    }
}

enum KernelShelfCopy {
    static var folder: String { String(localized: "kernel.chats.folder", defaultValue: "Chats") }
    static var empty: String {
        String(localized: "kernel.chats.empty", defaultValue: "Dans « Chats protégés », balaie un chat vers la droite pour le ranger ici")
    }
    static var takeOut: String { String(localized: "kernel.chats.takeOut", defaultValue: "Sortir du Kernel") }
    static var unread: String { String(localized: "kernel.chats.unread", defaultValue: "Ce chat n'a pas pu être lu") }
}
