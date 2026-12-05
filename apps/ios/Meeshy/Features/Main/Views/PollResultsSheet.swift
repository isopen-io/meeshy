import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les mots de la feuille « Résultats du sondage » (#12640).
nonisolated enum PollResultsCopy {
    static var title: String { String(localized: "poll.results.title", defaultValue: "Résultats du sondage", bundle: .main) }
    static var live: String { String(localized: "poll.results.live", defaultValue: "En direct", bundle: .main) }
    static var empty: String { String(localized: "poll.results.empty", defaultValue: "Aucun vote pour l’instant", bundle: .main) }
    static var dismiss: String { String(localized: "common.close", defaultValue: "Fermer", bundle: .main) }
    static var cancel: String { String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main) }
    static var closePoll: String { String(localized: "poll.results.closePoll", defaultValue: "Clore le sondage", bundle: .main) }
    static var closeConfirm: String {
        String(localized: "poll.results.closeConfirm", defaultValue: "Plus personne ne pourra voter. C’est définitif.", bundle: .main)
    }

    static func status(of face: PollCardFace) -> String {
        face.isOpen ? live : PollCardCopy.closed
    }

    static func voters(_ line: PollVoterLine) -> String {
        let names = line.names.joined(separator: ", ")
        guard line.others > 0 else { return names }
        return String(
            format: String(localized: "poll.results.votersAndMore", defaultValue: "%1$@ et %2$@ de plus", bundle: .main),
            names, LocalizedNumber.exact(line.others)
        )
    }

    static func closeFailure(_ failure: PollCloseFailure) -> String {
        switch failure {
        case .notCreator:
            return String(localized: "poll.close.notCreator", defaultValue: "Seul l’auteur peut clore ce sondage", bundle: .main)
        case .offline:
            return String(localized: "poll.close.offline", defaultValue: "Hors ligne : le sondage n’est pas clos", bundle: .main)
        case .failed:
            return String(localized: "poll.close.failed", defaultValue: "Le sondage n’a pas pu être clos", bundle: .main)
        }
    }
}

/// « Résultats du sondage » (#12640), miroir de `poll-results-sheet.tsx` : les
/// décomptes EN DIRECT — la feuille lit le magasin que `poll:voted` et
/// `poll:closed` tiennent à jour —, les votants de chaque option quand le
/// sondage n'est pas anonyme, et « Clore le sondage » pour son auteur.
struct PollResultsSheet: View {
    let messageId: String
    /// La question telle que le fil la sert au lecteur (Prisme) ; à défaut,
    /// celle que porte le sondage.
    let question: String?
    let mayClose: Bool
    let accentColor: String
    let isDark: Bool
    @ObservedObject var store: ConversationPollStore
    let loadVoterNames: @MainActor () async -> [String: String]

    @State private var voterNames: [String: String] = [:]
    @State private var confirmsClose = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let store = store
        let messageId = messageId
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    content
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(MeeshySpacing.lg)
            }
            .navigationTitle(PollResultsCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(PollResultsCopy.dismiss) { dismiss() }
                }
            }
        }
        .tint(Color(hex: accentColor))
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .task(id: messageId) { await store.reload(messageId) }
        .task(id: messageId) { voterNames = await loadVoterNames() }
        .confirmationDialog(PollResultsCopy.closePoll, isPresented: $confirmsClose, titleVisibility: .visible) {
            Button(PollResultsCopy.closePoll, role: .destructive) {
                Task { await store.close(messageId) }
            }
            Button(PollResultsCopy.cancel, role: .cancel) {}
        } message: {
            Text(PollResultsCopy.closeConfirm)
        }
        .adaptiveOnChange(of: store.closeFailures[messageId]) { _, failure in
            guard let failure else { return }
            HapticFeedback.error()
            UIAccessibility.post(notification: .announcement, argument: PollResultsCopy.closeFailure(failure))
        }
    }

    @ViewBuilder
    private var content: some View {
        switch store.phase(of: messageId) {
        case .loading:
            status(PollCardCopy.loading)
        case .unavailable:
            status(PollCardCopy.unavailable)
        case .shown(let face):
            shown(face)
        }
    }

    @ViewBuilder
    private func shown(_ face: PollCardFace) -> some View {
        Text(question ?? face.question)
            .font(MeeshyFont.relative(18, weight: .semibold))
            .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
        summary(face)
        if face.totalVoters == 0 {
            status(PollResultsCopy.empty)
        }
        ForEach(face.rows) { row in
            option(row, multipleChoice: face.multipleChoice)
        }
        if mayClose && face.isOpen {
            closeButton
        }
        if let failure = store.closeFailures[messageId] {
            Label(PollResultsCopy.closeFailure(failure), systemImage: "exclamationmark.triangle.fill")
                .font(MeeshyFont.relative(13, weight: .medium))
                .foregroundStyle(MeeshyColors.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("poll.results.closeFailure")
        }
    }

    private func summary(_ face: PollCardFace) -> some View {
        let state = PollResultsCopy.status(of: face)
        let voters = PollCardCopy.voters(face.totalVoters)
        let anonymous = PollCardCopy.anonymous
        return HStack(spacing: MeeshySpacing.xs) {
            Text(state)
                .foregroundStyle(face.isOpen ? Color(hex: accentColor) : MeeshyColors.textSecondary(isDark: isDark))
            MetaSeparator()
            Text(voters)
            if face.anonymous {
                MetaSeparator()
                Text(anonymous)
            }
        }
        .font(MeeshyFont.relative(13, weight: .medium))
        .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("poll.results.summary")
    }

    @ViewBuilder
    private func option(_ row: PollOptionRow, multipleChoice: Bool) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            PollOptionRowView(
                row: row,
                multipleChoice: multipleChoice,
                ink: MeeshyColors.textPrimary(isDark: isDark),
                tint: Color(hex: accentColor),
                onVote: nil
            )
            if let line = PollVoterLine.of(row.voterParticipantIds, names: voterNames) {
                Text(PollResultsCopy.voters(line))
                    .font(MeeshyFont.relative(12))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, MeeshySpacing.smPlus)
                    .accessibilityIdentifier("poll.results.voters.\(row.id)")
            }
        }
    }

    private var closeButton: some View {
        let closing = store.closing.contains(messageId)
        return Button(role: .destructive) {
            confirmsClose = true
        } label: {
            Text(PollResultsCopy.closePoll)
                .font(MeeshyFont.relative(15, weight: .semibold))
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
        }
        .buttonStyle(.bordered)
        .disabled(closing)
        .accessibilityIdentifier("poll.results.closePoll")
    }

    private func status(_ text: String) -> some View {
        Text(text)
            .font(MeeshyFont.relative(14))
            .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
    }
}

/// Présente la feuille des résultats du sondage que le magasin de la
/// conversation désigne — la carte du fil comme le menu d'appui long passent
/// par lui (`openResults`), donc une seule feuille, quel que soit le geste.
struct ConversationPollResultsHost: ViewModifier {
    let viewModel: ConversationViewModel
    let accentColor: String
    let isDark: Bool

    @ObservedObject private var store: ConversationPollStore

    init(viewModel: ConversationViewModel, accentColor: String, isDark: Bool, store: ConversationPollStore? = nil) {
        self.viewModel = viewModel
        self.accentColor = accentColor
        self.isDark = isDark
        _store = ObservedObject(wrappedValue: store ?? ConversationPollStores.shared.store(for: viewModel.conversationId))
    }

    func body(content: Content) -> some View {
        let store = store
        let viewModel = viewModel
        let conversationId = viewModel.conversationId
        let target = Binding<PollResultsTarget?>(
            get: { store.resultsTarget },
            set: { if $0 == nil { store.closeResults() } }
        )
        content.sheet(item: target) { target in
            let message = viewModel.messages.first(where: { $0.id == target.messageId })
            PollResultsSheet(
                messageId: target.messageId,
                question: message.map { UnencryptedMessageGate.preferredTranslation(of: $0, in: viewModel)?.translatedContent ?? $0.content },
                mayClose: message?.isMe ?? false,
                accentColor: accentColor,
                isDark: isDark,
                store: store,
                loadVoterNames: {
                    let participants = try? await ParticipantService.shared.loadFirstPage(for: conversationId)
                    return PollVoterNames.index(participants ?? [])
                }
            )
        }
    }
}
