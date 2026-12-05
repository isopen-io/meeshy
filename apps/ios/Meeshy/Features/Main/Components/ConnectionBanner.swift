import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// Single inline pill floating just above the bottom chrome of every screen
/// (mounted by `.inSyncPillBand()` on `RootView` / `iPadRootView`, docked on
/// the composer bar and following the keyboard, see `SyncPillPlacement`,
/// #10840). Acts as the **orchestrator** for the unified
/// `SyncPill` chip: it collects every signal worth surfacing
/// (`ConnectionStatus`, offline outbox items, transient online return)
/// and emits a single list of `SyncPillEntry` to rotate through.
///
/// Display order in the rotation (priority high to low):
///   1. `.offline`            — device has no network (amber dot + wifi.slash)
///   2. `.justReturnedOnline` — transient ~4 s entry that confirms network
///                              has come back (green dot + wifi)
///   3. `.disconnected`       — socket dropped, awaiting reconnect (amber)
///   4. `.syncing` (no items) — generic background sync (indigo)
///   5. Each pending outbox item — one entry per item, label = the concrete
///      French operation (`Envoi d'audio`, `Envoi d'image`, …), carries
///      `source` so taps route to the conversation / post / story.
///   6. Chaque conversation NON ouverte où quelqu'un écrit — `@pseudo` +
///      points animés, tap pour l'ouvrir.
///
/// The pill collapses to `EmptyView` automatically when every signal
/// clears — there is no 3-cycle auto-hide; the rotation runs as long as
/// the entry list is non-empty.
struct ConnectionBanner: View {
    /// #4028 — la pastille cède à une notification in-app. Le gestionnaire est
    /// un singleton STABLE : l'observer ici plutôt que de faire passer un
    /// drapeau par les deux hôtes évite d'ajouter la même ligne à deux endroits
    /// dont l'un est hors budget — et surtout évite une troisième écriture de
    /// la même question, que la règle `SyncPillVisibility` vient justement de
    /// rassembler.
    @ObservedObject private var inAppNotices: NotificationToastManager
    /// Les annonces de batterie des proches (#14147) : des ÉVÉNEMENTS qui passent dans la rotation puis
    /// s'éteignent d'eux-mêmes (`BatteryAnnouncementFeed.lifetime`) ; un nouvel événement les ramène.
    @ObservedObject private var batteryAnnouncements: BatteryAnnouncementFeed
    /// Le téléphone injoignable d'un proche (#18737) : même nature, même rotation, même extinction.
    @ObservedObject private var phoneAnnouncements: PhoneReachabilityAnnouncementFeed
    /// L'alerte d'inactivité d'un Sang et son retour (#18738) : même nature, même rotation, même extinction.
    @ObservedObject private var inactivityAnnouncements: InactivityAnnouncementFeed
    /// « En appel » d'un Sang et sa fin (#18753) : même nature, même rotation, même extinction.
    @ObservedObject private var phoneCallAnnouncements: PhoneCallAnnouncementFeed
    /// Le fuseau d'un Ami qui change (#18739) : même nature, même rotation, même extinction.
    @ObservedObject private var localTimeAnnouncements: LocalTimeAnnouncementFeed
    /// Le réveil d'un Proche qui me partage son sommeil (#18740) : même nature, même rotation, même extinction.
    @ObservedObject private var sleepAnnouncements: SleepAnnouncementFeed
    /// La chute détectée d'un Sang et son retour (#18748) : même nature, même rotation, même extinction.
    @ObservedObject private var fallAnnouncements: FallAnnouncementFeed
    /// « Awa ne se sent pas bien » (#18749) : même nature, même rotation, même extinction ; rien pour « Ça va mieux ».
    @ObservedObject private var unwellAnnouncements: UnwellAnnouncementFeed
    @ObservedObject private var callAvailabilityAnnouncements: CallAvailabilityAnnouncementFeed
    @StateObject private var statusVM = ConnectionStatusViewModel()
    @StateObject private var syncPillVM = SyncPillViewModel()
    /// Source des frappes hors conversation. Injectée EXPLICITEMENT par
    /// l'appelant (point de montage unique par plateforme), JAMAIS via
    /// `@EnvironmentObject` : un `.overlay` posé sur la même chaîne de
    /// modifiers qu'un `.environmentObject(...)` n'hérite pas de façon
    /// fiable de cet objet dans ce codebase — crash `Fatal error: No
    /// ObservableObject of type ConversationListViewModel found` au
    /// lancement, motif documenté 4× (`FloatingCallPillView.swift`,
    /// `StoryViewerView.swift`, `AudioFullscreenView.swift`,
    /// `PanelBackAction.swift`). `nil` (flux invité, sans liste de
    /// conversations) désactive uniquement les entrées de frappe — le
    /// reste (statut connexion, file d'attente hors-ligne) fonctionne
    /// identiquement.
    ///
    /// **Le view-model n'est PAS stocké** (#4049) : il n'est lu qu'à l'`init`,
    /// pour en tirer le publisher ci-dessous. Le garder en propriété invitait
    /// à écrire `conversationListViewModel.typingUsers` dans `entries` — ce
    /// qui n'abonne rien et laissait la frappe sans effet à l'écran. Ne pas
    /// avoir le champ rend ce défaut inécrivable.
    ///
    /// Les frappeurs, OBSERVÉS : la re-render reste confinée à la bannière —
    /// l'hôte (`ConversationListVMOwner`) n'observe toujours rien, et
    /// `RootView.body` ne se ré-évalue pas pour une frappe.
    @StateObject private var typingSource: TypingEntriesSource

    // **L'annonce de frappe est retournée à la pastille** (#6188). Elle avait été confiée (#4066) à une
    // capsule naissant dans la Dynamic Island, orchestrée ici : trois états et
    // une vue vivaient à cet endroit.
    //
    // Il n'en reste RIEN, et c'est le point : les entrées de frappe entrent
    // déjà dans `entries` (voir `typingEntries`, plus bas), donc la pastille
    // les reçoit, les fait tourner, les rend tappables par leur `source` — et
    // décide elle-même de son accent, qu'elle est la seule à pouvoir mesurer.
    // Dupliquer ici la détection de nouveauté (`seenTypingIDs`) revenait à
    // tenir deux fois le même fait ; `SyncPill.seenEntryIDs` le tient une.
    //
    // `IslandEmergingBanner` a été retiré: plus aucun hôte ne le montait.

    /// `true` quand `StoryViewerView` est présenté en `fullScreenCover` —
    /// cache la pill pour qu'elle ne rende plus par-dessus le header story
    /// (bug 2026-05-27). Injecté explicitement pour la même raison que
    /// `conversationListViewModel` ci-dessus.
    let isStoryViewerPresenting: Bool

    /// Callback invoked when the user taps an entry whose `source` is
    /// non-nil. The mount point (`RootView` / `iPadRootView`) wires this
    /// to `SyncPillDestination` and presents the result. Returns `false` when
    /// nothing was opened, so the pill advances its rotation instead of
    /// staying inert.
    private let onItemTap: ((OutboxUIItem.Source) -> Bool)?

    /// Identifiant de la conversation actuellement à l'écran, quand le point de
    /// montage en connaît une. Elle est exclue des entrées de frappe : son
    /// propre indicateur est déjà visible, le doubler en haut serait du bruit.
    /// Une closure, pas une valeur : la bannière est reconstruite à chaque
    /// re-rendu du parent, et une valeur figée à la construction se périmerait
    /// dès la navigation suivante.
    private let activeConversationId: (() -> String?)?

    /// Set to `true` for ~4 seconds after the device transitions from
    /// `.offline` to any non-offline state. Drives the transient green
    /// "En ligne" entry — gives the user explicit acknowledgement that
    /// connectivity has been restored before the pill collapses.
    @State private var showJustReturnedOnline: Bool = false

    /// Tracks the previously observed status so we can detect the
    /// offline → online transition exactly once per occurrence.
    @State private var lastObservedStatus: ConnectionStatusViewModel.Status?

    /// Cancellable handle for the timer that clears
    /// `showJustReturnedOnline`. Stored on `@State` so successive
    /// transitions don't pile up handlers.
    @State private var justReturnedOnlineTimer: Task<Void, Never>?

    /// Duration of the "En ligne" acknowledgement (seconds).
    private static let onlineAckDuration: Duration = .seconds(4)

    /// Grace window before a dropped socket is surfaced as "Reconnexion".
    /// A reconnection that completes within this window — the common case at
    /// cold start and on resume-from-background — never shows the pill; only a
    /// genuinely stalled connection (> `reconnectingGraceDuration`) does. This
    /// is the "ne pas polluer la tuile si non nécessaire" rule.
    private static let reconnectingGraceDuration: Duration = .seconds(3)

    /// `true` once the `.disconnected` state has actually been surfaced as the
    /// "Reconnexion" pill (grace window elapsed while still disconnected).
    /// Gates the pill so a fast reconnect stays invisible.
    @State private var showReconnecting: Bool = false

    /// Cancellable handle for the grace-window task. Stored on `@State` so a
    /// reconnect cancels a pending surface and successive flaps don't pile up.
    @State private var reconnectingGraceTimer: Task<Void, Never>?

    /// `true` once a *visible* down state (offline shown, or "Reconnexion"
    /// surfaced after the grace) has been displayed since the last connected
    /// state. Drives whether the transient "En ligne" confirmation is shown —
    /// it must only acknowledge a problem the user actually saw.
    @State private var downWasSurfaced: Bool = false

    init(
        conversationListViewModel: ConversationListViewModel?,
        isStoryViewerPresenting: Bool,
        onItemTap: ((OutboxUIItem.Source) -> Bool)? = nil,
        activeConversationId: (() -> String?)? = nil,
        inAppNotices: NotificationToastManager = .shared,
        batteryAnnouncements: BatteryAnnouncementFeed = .shared,
        phoneAnnouncements: PhoneReachabilityAnnouncementFeed = .shared,
        inactivityAnnouncements: InactivityAnnouncementFeed = .shared,
        phoneCallAnnouncements: PhoneCallAnnouncementFeed = .shared,
        localTimeAnnouncements: LocalTimeAnnouncementFeed = .shared,
        sleepAnnouncements: SleepAnnouncementFeed = .shared,
        fallAnnouncements: FallAnnouncementFeed = .shared,
        unwellAnnouncements: UnwellAnnouncementFeed = .shared,
        callAvailabilityAnnouncements: CallAvailabilityAnnouncementFeed = .shared
    ) {
        self.inAppNotices = inAppNotices
        self.batteryAnnouncements = batteryAnnouncements
        self.phoneAnnouncements = phoneAnnouncements
        self.inactivityAnnouncements = inactivityAnnouncements
        self.phoneCallAnnouncements = phoneCallAnnouncements
        self.localTimeAnnouncements = localTimeAnnouncements
        self.sleepAnnouncements = sleepAnnouncements
        self.fallAnnouncements = fallAnnouncements
        self.unwellAnnouncements = unwellAnnouncements
        self.callAvailabilityAnnouncements = callAvailabilityAnnouncements
        self.isStoryViewerPresenting = isStoryViewerPresenting
        self.onItemTap = onItemTap
        self.activeConversationId = activeConversationId
        // `@StateObject` : l'abonnement naît UNE fois par identité de vue, et
        // survit aux reconstructions fréquentes de la bannière par ses hôtes.
        // Le view-model, lui, a une identité stable (possédé par un
        // `@StateObject` d'hôte), donc la valeur capturée à la première
        // construction reste la bonne pour toute la durée de vie.
        _typingSource = StateObject(
            wrappedValue: TypingEntriesSource(
                publisher: conversationListViewModel?.$typingUsers.eraseToAnyPublisher()
            )
        )
    }

    private var isDisconnected: Bool { Self.isDown(statusVM.status) }
    private var isOffline: Bool { statusVM.status == .offline }
    private var isSyncing: Bool { statusVM.status == .syncing }

    /// Items currently held in the offline outbox queue, derived from
    /// `SyncPillViewModel.state`.
    private var pendingItems: [OutboxUIItem] {
        syncPillVM.state.items
    }

    /// Compose the unified rotation list. Empty when there is nothing to
    /// surface — the pill collapses to `EmptyView` automatically.
    private var entries: [SyncPillEntry] {
        var result: [SyncPillEntry] = []

        if isOffline {
            result.append(SyncPillEntry(
                id: "status.offline",
                label: String(localized: "connection.offline", defaultValue: "Hors ligne"),
                iconName: "wifi.slash",
                dotStyle: .warning,
                source: nil,
                showsActivityDots: false
            ))
        } else if showJustReturnedOnline && !isDisconnected {
            result.append(SyncPillEntry(
                id: "status.online",
                label: String(localized: "connection.online", defaultValue: "En ligne"),
                iconName: "wifi",
                dotStyle: .success,
                source: nil,
                showsActivityDots: false
            ))
        } else if showReconnecting, let label = Self.downLabel(for: statusVM.status) {
            result.append(SyncPillEntry(
                id: "status.\(statusVM.status)",
                label: label,
                iconName: nil,
                dotStyle: .warning,
                source: nil
            ))
        } else if isSyncing && pendingItems.isEmpty {
            // Connection-level sync without per-item detail (e.g. socket
            // catch-up read receipts, presence). When pendingItems are
            // present we let those drive the label instead.
            result.append(SyncPillEntry(
                id: "status.syncing",
                label: String(localized: "connection.syncing", defaultValue: "Synchronisation"),
                iconName: nil,
                dotStyle: .brand,
                source: nil
            ))
        }

        for item in pendingItems {
            let isTerminalFailure = item.status == .failed || item.status == .exhausted
            result.append(SyncPillEntry(
                id: item.id,
                label: SyncPillLabels.operationLabel(for: item),
                iconName: itemIcon(for: item.iconKind),
                dotStyle: isTerminalFailure ? .error : .brand,
                source: item.source,
                // A permanently-failed row is not in flight — no activity dots.
                showsActivityDots: !isTerminalFailure,
                // **Une ligne terminale se RELANCE d'un doigt** (#5830).
                // `item.id` EST l'identifiant de la ligne outbox : la pastille
                // le portait déjà sans jamais s'en servir, et le tap tombait
                // dans `case .unknown: break` chez les deux racines — une
                // publication échouée était un mur.
                retryOutboxId: StuckPublicationRetry.retryableOutboxId(for: item),
                // #10331 — une publication en file s'annule d'ici aussi.
                pendingPublicationId: PendingPublicationPill.cancellableId(for: item)
            ))
        }

        result.append(contentsOf: fallAnnouncements.entries)
        result.append(contentsOf: unwellAnnouncements.entries)
        result.append(contentsOf: callAvailabilityAnnouncements.entries)
        result.append(contentsOf: batteryAnnouncements.entries)
        result.append(contentsOf: phoneAnnouncements.entries)
        result.append(contentsOf: inactivityAnnouncements.entries)
        result.append(contentsOf: phoneCallAnnouncements.entries)
        result.append(contentsOf: localTimeAnnouncements.entries)
        result.append(contentsOf: sleepAnnouncements.entries)

        result.append(contentsOf: Self.typingEntries(
            typingUsers: typingSource.typingUsers,
            excluding: activeConversationId?()
        ))

        return result
    }

    /// Une entrée par conversation NON ouverte où quelqu'un écrit.
    ///
    /// Le `@pseudo` plutôt que le nom d'affichage : la pastille est étroite et
    /// le handle est ce qui identifie sans ambiguïté. Triées par identifiant de
    /// conversation — un ordre instable ferait sauter la rotation d'une entrée
    /// à l'autre à chaque frappe.
    static func typingEntries(
        typingUsers: [String: String],
        excluding activeConversationId: String?
    ) -> [SyncPillEntry] {
        typingUsers
            .filter { $0.key != activeConversationId }
            .sorted { $0.key < $1.key }
            .map { conversationId, username in
                SyncPillEntry(
                    id: "typing.\(conversationId)",
                    label: "@\(username)",
                    iconName: nil,
                    dotStyle: .brand,
                    // #4027 — la frappe mène à la CONVERSATION, sans ancre :
                    // « X écrit » ne désigne aucun message, il n'y en a pas
                    // encore. `nil` est ici le verdict juste, pas un trou.
                    source: .conversation(id: conversationId, messageId: nil),
                    showsActivityDots: true
                )
            }
    }

    var body: some View {
        // Skip rendering when StoryViewerView est présenté plein écran —
        // le fullScreenCover du root ne supprime pas les safeAreaInset /
        // overlays du parent et le pill restait visible par-dessus le
        // header story.
        if !SyncPillVisibility.isVisible(storyViewerPresenting: isStoryViewerPresenting,
                                         inAppNoticePresenting: inAppNotices.currentToast != nil) {
            EmptyView()
        } else {
            SyncPill(entries: entries,
                     onTap: onItemTap,
                     onRetry: { StuckPublicationRetry.retry(outboxId: $0) },
                     onCancelPublication: { PendingPublicationCancel.start($0) })
                .adaptiveOnChange(of: statusVM.status) { oldValue, newValue in
                    handleStatusTransition(from: oldValue, to: newValue)
                }
                .onAppear {
                    lastObservedStatus = statusVM.status
                    handleInitialStatus(statusVM.status)
                }
        }
    }

    /// `true` only when the connection becomes genuinely usable again
    /// (`.connected`/`.syncing`) AND a *visible* down state was actually shown
    /// to the user beforehand (`downWasSurfaced`). Confirming "En ligne" at cold
    /// start or after a fast resume — where the socket blips through
    /// `.disconnected` without the "Reconnexion" pill ever appearing — would be
    /// a parasitic flash acknowledging a problem the user never saw.
    static func shouldConfirmReturnOnline(
        downWasSurfaced: Bool,
        new: ConnectionStatusViewModel.Status
    ) -> Bool {
        let isUp = new == .connected || new == .syncing
        return downWasSurfaced && isUp
    }

    /// `true` when a freshly-dropped socket should open a grace window before
    /// surfacing "Reconnexion". Only a NEW drop (the previous state was not
    /// already `.disconnected`) starts the window; staying disconnected lets the
    /// running window finish without being pushed back.
    static func shouldStartReconnectingGrace(
        previous: ConnectionStatusViewModel.Status?,
        new: ConnectionStatusViewModel.Status
    ) -> Bool {
        isDown(new) && !isDown(previous)
    }

    /// Un socket qui n'a ENCORE JAMAIS été connecté se CONNECTE (#10923) : à
    /// chaque ouverture de l'app, la pastille disait « Reconnexion en cours »
    /// d'une première connexion. Le libellé suit le statut, jamais l'inverse.
    static func downLabelKey(for status: ConnectionStatusViewModel.Status) -> String? {
        switch status {
        case .connecting: "connection.connecting"
        case .disconnected: "connection.reconnecting"
        case .connected, .syncing, .offline: nil
        }
    }

    private static func downLabel(for status: ConnectionStatusViewModel.Status) -> String? {
        switch downLabelKey(for: status) {
        case "connection.connecting": String(localized: "connection.connecting", defaultValue: "Connexion en cours")
        case "connection.reconnecting": String(localized: "connection.reconnecting", defaultValue: "Reconnexion en cours")
        default: nil
        }
    }

    /// Le socket est attendu (première connexion ou reconnexion) alors que le
    /// réseau est là — la seule situation que la fenêtre de grâce arbitre.
    static func isDown(_ status: ConnectionStatusViewModel.Status?) -> Bool {
        status == .disconnected || status == .connecting
    }

    /// `true` when, at the end of the grace window, the socket is STILL down so
    /// the "Reconnexion" pill should finally be surfaced. A reconnect that
    /// landed during the window leaves a non-`.disconnected` status → stays
    /// silent.
    static func shouldSurfaceReconnecting(
        statusAtDeadline: ConnectionStatusViewModel.Status
    ) -> Bool {
        isDown(statusAtDeadline)
    }

    /// Seeds the surfacing state machine from the status observed at mount,
    /// since `adaptiveOnChange` only fires on subsequent changes. A banner that
    /// mounts already `.disconnected` (cold start) still gets its grace window;
    /// one that mounts `.offline` is treated as a surfaced down state.
    private func handleInitialStatus(_ status: ConnectionStatusViewModel.Status) {
        switch status {
        case .offline:
            downWasSurfaced = true
        case .disconnected, .connecting:
            scheduleReconnectingGrace()
        case .connected, .syncing:
            break
        }
    }

    /// Drives the connection-pill state machine on every status change:
    /// - `.offline`      → surfaced immediately (important), cancels any grace.
    /// - `.disconnected` → opens a grace window; "Reconnexion" only shows after
    ///   it elapses while still down (fast reconnects stay silent).
    /// - `.connected`/`.syncing` → cancels grace, confirms "En ligne" only if a
    ///   down state was actually surfaced, then clears that flag.
    private func handleStatusTransition(
        from oldValue: ConnectionStatusViewModel.Status?,
        to newValue: ConnectionStatusViewModel.Status
    ) {
        let previous = oldValue ?? lastObservedStatus
        lastObservedStatus = newValue

        switch newValue {
        case .offline:
            cancelReconnectingGrace()
            showReconnecting = false
            downWasSurfaced = true

        case .disconnected, .connecting:
            if Self.shouldStartReconnectingGrace(previous: previous, new: newValue) {
                scheduleReconnectingGrace()
            }

        case .connected, .syncing:
            cancelReconnectingGrace()
            showReconnecting = false
            if Self.shouldConfirmReturnOnline(downWasSurfaced: downWasSurfaced, new: newValue) {
                confirmReturnOnline()
            }
            downWasSurfaced = false
        }
    }

    /// Opens (or restarts) the grace window. When it elapses, "Reconnexion" is
    /// surfaced only if the socket is still down (`shouldSurfaceReconnecting`).
    private func scheduleReconnectingGrace() {
        reconnectingGraceTimer?.cancel()
        reconnectingGraceTimer = Task { @MainActor [graceDuration = Self.reconnectingGraceDuration] in
            guard await cancellableSleep(for: graceDuration), !Task.isCancelled else { return }
            guard Self.shouldSurfaceReconnecting(statusAtDeadline: statusVM.status) else { return }
            showReconnecting = true
            downWasSurfaced = true
        }
    }

    private func cancelReconnectingGrace() {
        reconnectingGraceTimer?.cancel()
        reconnectingGraceTimer = nil
    }

    /// Shows the transient green "En ligne" pill, clearing it after
    /// `onlineAckDuration`. Cancels any pending clear so flap-up / flap-down
    /// cycles don't pile up handlers.
    private func confirmReturnOnline() {
        justReturnedOnlineTimer?.cancel()
        showJustReturnedOnline = true
        justReturnedOnlineTimer = Task { @MainActor [showDuration = Self.onlineAckDuration] in
            guard await cancellableSleep(for: showDuration), !Task.isCancelled else { return }
            showJustReturnedOnline = false
        }
    }

    /// Maps an `OutboxUIItem.IconKind` to the SFSymbol used as the
    /// leading icon for an entry. Returns `nil` for the generic `.text`
    /// case so the pulsing dot is used instead — keeps the bandeau
    /// visually quiet for the most common case (plain text messages).
    private func itemIcon(for kind: OutboxUIItem.IconKind) -> String? {
        switch kind {
        case .text:     return nil
        case .audio:    return "mic.fill"
        case .image:    return "photo.fill"
        case .video:    return "play.rectangle.fill"
        case .file:     return "paperclip"
        case .reaction: return "face.smiling.fill"
        case .sticker:  return "face.dashed.fill"
        case .none:     return nil
        }
    }
}

// MARK: - Environment Value

/// Flag transitoire propagé par les root views quand `StoryViewerView` est
/// présenté en `fullScreenCover`. Lu par `ConnectionBanner` (et tout autre
/// chrome global susceptible de baver derrière le cover) pour skip son
/// rendu. Default `false` — safe quand non injecté (previews, tests).
private struct IsStoryViewerPresentingKey: EnvironmentKey {
    static let defaultValue: Bool = false
}

extension EnvironmentValues {
    var isStoryViewerPresenting: Bool {
        get { self[IsStoryViewerPresentingKey.self] }
        set { self[IsStoryViewerPresentingKey.self] = newValue }
    }
}
