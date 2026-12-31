import SwiftUI
import MeeshySDK
import MeeshyUI

/// People hub **Calls** tab: the call journal. Cache-first list of calls
/// (received / missed / outgoing) over the whole 3-month window, loaded page
/// after page as the list scrolls (#8066). The search and the video filter are
/// answered by the gateway (#8203). Tap a row for details; use the
/// trailing call button to redial; swipe a row to erase it from your own
/// journal, or erase everything at once from the hub's ⋯. Missed calls read in red.
struct CallsTab: View {
    @ObservedObject var viewModel: CallsViewModel
    /// « Tout effacer » vit au ⋯ de l'en-tête du hub, qui pose ce drapeau ; le journal garde la confirmation.
    /// Déclaré avant `isActive` : l'initialiseur membre à membre suit cet ordre, celui de l'appel du hub.
    @Binding var confirmsClearAll: Bool
    var isActive: Bool = true
    var onScrollOffsetChange: (CGFloat) -> Void = { _ in }

    private var theme: ThemeManager { ThemeManager.shared }
    @State private var selectedCall: APICallRecord?

    private static let searchDebounceDuration: Duration = .milliseconds(250)

    var body: some View {
        VStack(spacing: 0) {
            ContactsSearchField(
                placeholder: String(localized: "calls.search.placeholder", defaultValue: "Rechercher un appel", bundle: .main),
                query: $viewModel.searchQuery
            )
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.top, MeeshySpacing.sm)
            filterChips
            if viewModel.eraseFailed {
                eraseFailedBanner
            }
            content
        }
        .task { await viewModel.loadCalls() }
        .task(id: viewModel.searchQuery) {
            if viewModel.isSearching {
                guard await cancellableSleep(for: Self.searchDebounceDuration), !Task.isCancelled else { return }
            }
            await viewModel.applySearch()
        }
        .sheet(item: $selectedCall) { record in
            CallDetailSheet(record: viewModel.shown(record))
        }
        .confirmationDialog(
            String(localized: "calls.clearAll.confirm.title", defaultValue: "Effacer tout le journal d'appels ?", bundle: .main),
            isPresented: $confirmsClearAll,
            titleVisibility: .visible
        ) {
            Button(String(localized: "calls.clearAll.confirm.action", defaultValue: "Effacer", bundle: .main), role: .destructive) {
                Task { await viewModel.clearAll() }
            }
            Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main), role: .cancel) {}
        } message: {
            Text(String(localized: "calls.clearAll.confirm.message", defaultValue: "Les autres participants gardent le leur.", bundle: .main))
        }
    }

    // MARK: - Filter Chips

    /// « Tous » et « Manqués » se choisissent l'un ou l'autre ; « Vidéo » se pose par-dessus. Une seule rangée
    /// de puces du kit, que le journal pilote (la sélection vient du modèle).
    private nonisolated enum CallChip: Hashable, Sendable {
        case filter(CallHistoryFilter)
        case video
    }

    private var filterChips: some View {
        let selection: Set<CallChip> = viewModel.type == .video
            ? [.filter(viewModel.filter), .video]
            : [.filter(viewModel.filter)]
        return MeeshyChipRow(
            [
                MeeshyChip(id: CallChip.filter(.all), title: String(localized: "calls.filter.all", defaultValue: "Tous", bundle: .main)),
                MeeshyChip(id: CallChip.filter(.missed), title: String(localized: "calls.filter.missed", defaultValue: "Manqués", bundle: .main)),
                MeeshyChip(id: CallChip.video, title: String(localized: "calls.filter.video", defaultValue: "Vidéo", bundle: .main))
            ],
            selection: selection,
            label: String(localized: "calls.filter.a11y", defaultValue: "Filtrer le journal d'appels", bundle: .main),
            mode: .multiple,
            surface: .theme,
            size: .compact,
            inset: MeeshySpacing.lg,
            onChange: { _, tapped in choose(tapped) }
        )
        .padding(.vertical, MeeshySpacing.xs)
    }

    private func choose(_ chip: CallChip) {
        switch chip {
        case .filter(let filter): viewModel.setFilter(filter)
        case .video: viewModel.setType(viewModel.type == .video ? .all : .video)
        }
    }

    private var eraseFailedBanner: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(MeeshyColors.error)
                .accessibilityHidden(true)
            Text(String(localized: "calls.erase.failed", defaultValue: "L'effacement a échoué. Réessayez.", bundle: .main))
                .font(.footnote.weight(.medium))
                .foregroundStyle(theme.textPrimary)
            Spacer()
            Button {
                viewModel.dismissEraseFailure()
            } label: {
                Image(systemName: "xmark")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(theme.textMuted)
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "common.close", defaultValue: "Fermer", bundle: .main))
        }
        .padding(.leading, MeeshySpacing.md)
        .background(MeeshyColors.error.opacity(MeeshyOpacity.light))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.xsPlus)
        .accessibilityElement(children: .contain)
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        if viewModel.loadState == .loading && viewModel.calls.isEmpty {
            ContactsSkeletonList()
        } else if viewModel.isSearching && viewModel.visibleCalls.isEmpty && viewModel.loadState != .loading {
            EmptyStateView(
                icon: "magnifyingglass",
                title: String(format: String(localized: "calls.search.empty", defaultValue: "Aucun appel sur les trois derniers mois pour « %@ »", bundle: .main), viewModel.searchQuery)
            )
        } else if viewModel.calls.isEmpty {
            EmptyStateView(
                icon: "phone.arrow.up.right",
                title: String(localized: "calls.empty.title", defaultValue: "Aucun appel récent", bundle: .main)
            )
        } else {
            list
        }
    }

    private var list: some View {
        List {
            ContactsScrollSentinel()
                .journalListRow()
            ForEach(viewModel.visibleCalls) { record in
                CallJournalRow(record: record, onTap: { selectedCall = record })
                    .equatable()
                    .journalListRow()
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        Button(role: .destructive) {
                            Task { await viewModel.hide(callId: record.callId) }
                        } label: {
                            Label(String(localized: "calls.hide", defaultValue: "Effacer", bundle: .main), systemImage: "trash")
                        }
                    }
                    .accessibilityAction(named: Text(String(localized: "calls.hide", defaultValue: "Effacer", bundle: .main))) {
                        Task { await viewModel.hide(callId: record.callId) }
                    }
            }
            if !viewModel.reachedEnd && viewModel.showsCurrentQuery {
                loadMoreRow
                    .journalListRow()
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .reportsContactsScroll(active: isActive, onChange: onScrollOffsetChange)
        .refreshable { await viewModel.loadCalls(forceNetwork: true) }
    }

    private var loadMoreRow: some View {
        HStack {
            Spacer()
            ProgressView()
                .accessibilityLabel(String(localized: "calls.loadingMore", defaultValue: "Chargement des appels plus anciens", bundle: .main))
            Spacer()
        }
        .frame(minHeight: MeeshyControlSize.tapTarget)
        .onAppear {
            Task { await viewModel.loadMore() }
        }
    }
}

private extension View {
    func journalListRow() -> some View {
        listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
    }
}

// MARK: - Journal Row

/// One call-journal row. A leaf cell: primitive inputs only, `Equatable` so the
/// list skips re-evaluating unchanged rows.
private struct CallJournalRow: View, Equatable {
    let record: APICallRecord
    let onTap: () -> Void

    private static let shownParticipants = 2

    private var theme: ThemeManager { ThemeManager.shared }

    static func == (lhs: CallJournalRow, rhs: CallJournalRow) -> Bool {
        lhs.record == rhs.record
    }

    private func avatar(name: String, color: String) -> some View {
        MeeshyKnownIdentity(record.peer?.userId) { ring in LivePresence { MeeshyAvatar(
            name: name,
            context: .userListItem,
            accentColor: color,
            avatarURL: record.avatarURL,
            presenceState: record.peer.flatMap { PresenceManager.shared.knownPresenceState(for: $0.userId) },
            ring: ring
        ) } }
    }

    var body: some View {
        let name = record.displayName(fallback: String(localized: "call.unknown", defaultValue: "Inconnu", bundle: .main))
        let color = DynamicColorGenerator.colorForName(name)

        VStack(spacing: 0) {
            HStack(spacing: MeeshySpacing.mdPlus) {
                Button(action: onTap) {
                    HStack(spacing: MeeshySpacing.mdPlus) {
                        avatar(name: name, color: color)

                        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                            Text(name)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(record.isMissed ? MeeshyColors.error : theme.textPrimary)
                                .lineLimit(1)

                            if let participants = participantsLine {
                                Text(participants)
                                    .font(.caption)
                                    .foregroundStyle(theme.textMuted)
                                    .lineLimit(1)
                            }

                            HStack(spacing: MeeshySpacing.xs) {
                                Image(systemName: directionIcon)
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(record.isMissed ? MeeshyColors.error : theme.textMuted)
                                if record.isVideo {
                                    Image(systemName: "video.fill")
                                        .font(.caption2)
                                        .foregroundStyle(theme.textMuted)
                                }
                                Text(record.startedAt.relativeTimeString)
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(theme.textMuted)
                                if !record.durationLabel.isEmpty {
                                    Text("· \(record.durationLabel)")
                                        .font(.caption.weight(.medium))
                                        .foregroundStyle(theme.textMuted)
                                }
                            }
                        }

                        Spacer()
                    }
                }
                .buttonStyle(.plain)
                .contentShape(Rectangle())
                // Scoped to this Button only — grouping the WHOLE row (including
                // CallRowDialButton) under one combined element, as before, swallowed
                // the redial Menu entirely: VoiceOver could never reach "Rappeler"
                // (found in accessibility audit 2026-07-06/08). CallRowDialButton
                // keeps its own accessibilityLabel/Hint as a separate, reachable element.
                // Le `.accessibilityLabel` explicite REMPLACE le texte combiné des enfants
                // (sémantique SwiftUI) — il doit donc recomposer TOUT ce que la rangée montre
                // visuellement : type audio/vidéo, ancienneté et durée, sinon VoiceOver ne
                // les annonce jamais (207i : le label ne portait que nom + direction).
                .accessibilityElement(children: .combine)
                .accessibilityLabel(rowAccessibilityLabel(name: name))

                if let peer = record.peer {
                    CallRowDialButton(
                        userId: peer.userId,
                        displayName: name,
                        conversationId: record.conversationId,
                        defaultIsVideo: record.isVideo
                    )
                }
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.md)
            Divider().opacity(MeeshyOpacity.light).padding(.leading, 70)
        }
    }

    /// The first participants of a group call, then how many others (#8066).
    private var participantsLine: String? {
        let summary = record.participantSummary(limit: Self.shownParticipants)
        guard !summary.names.isEmpty else { return nil }
        let names = summary.names.joined(separator: ", ")
        guard summary.more > 0 else { return names }
        return String(format: String(localized: "calls.participants.more", defaultValue: "%@ +%lld", bundle: .main), names, summary.more)
    }

    private var directionIcon: String {
        switch record.directionKind {
        case .outgoing: return "arrow.up.right"
        case .incoming, .missed, .unknown: return "arrow.down.left"
        }
    }

    // Recompose le label VoiceOver de la rangée pour refléter EXACTEMENT le contenu
    // visible : nom, participants d'un appel de groupe (la liste entière), direction,
    // type (vocal/vidéo — réutilise les clés de CallDetailSheet), ancienneté, puis
    // durée si présente (mêmes segments que la pastille visuelle).
    private func rowAccessibilityLabel(name: String) -> String {
        let type = record.isVideo
            ? String(localized: "calls.type.video", defaultValue: "Appel vidéo", bundle: .main)
            : String(localized: "calls.type.audio", defaultValue: "Appel vocal", bundle: .main)
        let participants = record.participants.map(\.displayName)
        let withParticipants = participants.isEmpty
            ? []
            : [String(format: String(localized: "calls.participants.a11y", defaultValue: "avec %@", bundle: .main), participants.joined(separator: ", "))]
        let duration = record.durationLabel.isEmpty
            ? []
            : ["\(String(localized: "calls.detail.duration", defaultValue: "Durée", bundle: .main)) \(record.durationLabel)"]
        return ([name] + withParticipants + [record.directionKind.localizedLabel, type, record.startedAt.relativeTimeString] + duration)
            .joined(separator: ", ")
    }
}

// MARK: - Dial Button (audio / video menu)

struct CallRowDialButton: View {
    let userId: String
    let displayName: String
    var conversationId: String? = nil
    var defaultIsVideo: Bool = false
    /// Repli quand aucune conversation directe n'existe (le clavier ouvre le profil).
    var onUnavailable: (() -> Void)? = nil
    /// Libellé VoiceOver ; « Rappeler » par défaut (journal), « Appeler » sur le clavier.
    var accessibilityLabel: String? = nil

    private func dial(isVideo: Bool) {
        if let onUnavailable {
            CallStarter.start(userId: userId, displayName: displayName, isVideo: isVideo, conversationId: conversationId, onUnavailable: onUnavailable)
        } else {
            CallStarter.start(userId: userId, displayName: displayName, isVideo: isVideo, conversationId: conversationId)
        }
    }

    var body: some View {
        Menu {
            Button {
                dial(isVideo: false)
            } label: {
                Label(String(localized: "call.start.audio", defaultValue: "Appel vocal", bundle: .main), systemImage: "phone.fill")
            }
            Button {
                dial(isVideo: true)
            } label: {
                Label(String(localized: "call.start.video", defaultValue: "Appel vidéo", bundle: .main), systemImage: "video.fill")
            }
        } label: {
            MeeshyGlassButtonFace(
                systemImage: defaultIsVideo ? "video.fill" : "phone.fill",
                size: ContactReachRecipe.size,
                tone: ContactReachRecipe.tone,
                glyphTint: MeeshyColors.indigo500
            )
            .contentShape(Rectangle().inset(by: -ContactReachRecipe.size.hitSlack))
        }
        .accessibilityLabel(accessibilityLabel ?? String(localized: "calls.redial", defaultValue: "Rappeler", bundle: .main))
        .accessibilityHint(String(localized: "calls.redial.hint", defaultValue: "Ouvre le choix entre appel vocal et appel vidéo", bundle: .main))
    }
}
