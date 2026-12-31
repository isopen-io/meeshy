import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que l'hôte branche sur l'écran — chaque entrée absente n'est pas rendue
/// (loi 4 : un contrôle existe s'il a un effet).
struct ShareSheetHostActions {
    /// D5 : le toast « Envoyé à X · Ouvrir » ouvre la conversation servie.
    var onOpenConversation: ((MeeshyConversation) -> Void)?
    /// « Modifier dans le studio » — l'écran se referme et rend la main.
    var onCompose: (() -> Void)?
    /// « Imager la discussion » (#9039).
    var onImageDiscussion: (() -> Void)?
    /// « Enregistrer » la pièce désignée, par la loi de sortie de l'hôte.
    var onSave: (() -> Void)?
    /// « Partager » hors de Meeshy quand ce qui part est un MÉDIA (#25184) :
    /// l'hôte prépare le fichier — cache d'abord, réseau sinon — et rend ce que
    /// la feuille système reçoit, ou `nil` quand il n'a pas pu le préparer.
    var onShareOut: (@MainActor () async -> [Any]?)?
    /// Le texte que la bulle MONTRE (#21305) : « Copier le texte » emporte ce que
    /// le lecteur a sous les yeux, traduction comprise. `nil` ⇒ le texte d'origine.
    var displayedText: ((Message) -> String)?
    /// « Ajouter au Kernel » ce qui part (#26192) : l'écran se referme et rend la main.
    var kernelKeep: ShareKernelKeep?
    /// L'extension de partage sans session : « Connectez-vous pour envoyer »
    /// remplace la zone « À qui » et la barre Envoyer (fragment 3).
    var signIn: ShareSignInPrompt?
    /// Le titre de l'hôte quand il diffère du plan (« Envoyer avec Meeshy »
    /// dans l'extension de partage).
    var navigationTitle: String?
    /// Ce qui part peut-il aller DANS Meeshy (#25346) ? Faux quand la loi de
    /// transfert le refuse mais que le message sort hors de Meeshy : l'écran
    /// ne montre alors ni destinataires ni barre d'envoi, et garde ce qu'on
    /// peut en faire — « Partager » en tête.
    var sendsInMeeshy = true
    /// L'écran est-il monté dans une feuille de l'app, qu'il rend translucide
    /// (#26364) ? Faux dans l'extension, dont la feuille appartient au système.
    var ownsItsSheet = true
}

/// **La matière de l'écran** (#26364) : UNE surface pour l'en-tête, la liste, la
/// saisie et le bouton. Le contexte présentant se devine sous un voile du thème.
/// Pleine sous « Réduire la transparence » et « Augmenter le contraste », avant
/// iOS 16.4, et dans l'extension de partage.
struct ShareSheetSurface: ViewModifier {
    let ownsItsSheet: Bool
    let fill: Color

    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    nonisolated static func veilOpacity(ownsItsSheet: Bool, canSeeThrough: Bool,
                                        reduceTransparency: Bool, increasedContrast: Bool) -> Double {
        guard ownsItsSheet, canSeeThrough, !reduceTransparency, !increasedContrast else { return 1 }
        return MeeshyOpacity.heavy
    }

    private var canSeeThrough: Bool {
        if #available(iOS 16.4, *) { return true } else { return false }
    }

    func body(content: Content) -> some View {
        content.background(fill.opacity(Self.veilOpacity(
            ownsItsSheet: ownsItsSheet, canSeeThrough: canSeeThrough,
            reduceTransparency: reduceTransparency, increasedContrast: contrast == .increased
        )))
    }
}

/// « Ajouter au Kernel », dans les mots et sous l'icône de l'hôte : l'extension de partage, qui compile cet écran, n'a
/// pas de coffre et remet le geste à l'app.
struct ShareKernelKeep {
    let title: String
    let symbol: String
    /// Reçoit ce que l'écran montre ENCORE : une pièce que l'utilisateur a retirée ne part pas au Kernel.
    let perform: (ShareSubject) -> Void
}

/// Le fragment « Connectez-vous pour envoyer » — le partage est gardé.
struct ShareSignInPrompt {
    /// « Ouvrir Meeshy » : la fiche est déposée, l'app la reprend après la connexion.
    let onOpenApp: () -> Void
}

/// **L'écran de partage UNIQUE** (#10947, planche
/// `docs/product/partage-unique/planche-partage-unique.html`).
///
/// Quatre zones, toujours dans cet ordre — ce qui part, ce qu'on peut en faire,
/// à qui, puis Envoyer — et deux gestes pour l'usage nominal : toucher un
/// récent, puis Envoyer. Il remplace le sélecteur de transfert, « Partager
/// avec… » et toutes leurs portes ; l'extension de partage pourra monter la même
/// vue en lui donnant ses propres `ShareRecipientSourcing` et `ShareDispatching`.
struct ShareSheetView: View {
    @State private var delayed = DelayedActions()
    @StateObject var model: ShareSheetViewModel
    let accentColor: String
    var actions = ShareSheetHostActions()
    let onDismiss: () -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    @State private var searchText = ""
    @State var pendingCapture: PublicationTarget?
    @State var openNoteID: String?
    /// Le lien d'une story frappé au geste « Partager hors de Meeshy » (#12644).
    @State var outgoingLink: ShareOutgoingLink?
    /// Le fichier préparé par l'hôte et sa légende, prêts à sortir (#25184).
    @State var outgoingItems: ShareOutgoingItems?
    @State var isPreparingShareOut = false
    /// La copie qui vient de partir : sa puce le dit par une coche, le temps d'un regard (règle 3).
    @State var copiedTool: ShareAction?
    @State private var toastFired = false

    var isDark: Bool { colorScheme == .dark }
    var theme: ThemeManager { ThemeManager.shared }
    var accent: Color { Color(hex: accentColor) }

    init(
        model: @autoclosure @escaping () -> ShareSheetViewModel,
        accentColor: String = "6366F1",
        actions: ShareSheetHostActions = ShareSheetHostActions(),
        onDismiss: @escaping () -> Void
    ) {
        _model = StateObject(wrappedValue: model())
        self.accentColor = accentColor
        self.actions = actions
        self.onDismiss = onDismiss
    }

    var body: some View {
        let plan = model.plan
        NavigationStack {
            VStack(spacing: 0) {
                if let blocked = plan.blocked {
                    blockedCard(blocked)
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: MeeshySpacing.lg, pinnedViews: []) {
                            ShareContentZone(model: model, plan: plan, accentColor: accentColor, isDark: isDark)
                            actionsZone(plan)
                            if actions.sendsInMeeshy { recipientsZone }
                        }
                        .padding(.vertical, MeeshySpacing.md)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    if actions.signIn == nil && actions.sendsInMeeshy {
                        ShareSendBar(model: model, plan: plan, accentColor: accentColor, onSend: send)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .modifier(ShareSheetSurface(ownsItsSheet: actions.ownsItsSheet, fill: theme.backgroundPrimary))
            .navigationTitle(actions.navigationTitle ?? ShareSheetCopy.title(plan.title))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(model.hasSent ? ShareSheetCopy.close : ShareSheetCopy.cancel) { close() }
                }
                if model.isFinished, !model.failedIds.isEmpty {
                    ToolbarItem(placement: .primaryAction) {
                        Button(ShareSheetCopy.retryAll) { Task { await model.retryAll() } }
                    }
                }
            }
            .modifier(ShareRecipientSearch(isOffered: actions.sendsInMeeshy, text: $searchText))
            .adaptiveOnChange(of: searchText) { _, value in Task { await model.search(value) } }
        }
        .adaptiveSheetGlassBackground()
        .task { await model.load() }
        .adaptiveOnChange(of: model.isFinished) { _, finished in
            guard finished, model.failedIds.isEmpty else { return }
            HapticFeedback.success()
            delayed.run(after: .milliseconds(600)) { close() }
        }
        .onDisappear(perform: fireToast)
        .confirmationDialog(ShareSheetCopy.captureWarning, isPresented: captureBinding, titleVisibility: .visible) {
            Button(ShareSheetCopy.publishZone) {
                if let target = pendingCapture { model.togglePublication(target) }
                pendingCapture = nil
            }
            Button(ShareSheetCopy.cancel, role: .cancel) { pendingCapture = nil }
        }
        .sheet(item: $outgoingLink) { link in
            ShareOutActivityView(activityItems: [link.url]) { outgoingLink = nil }
        }
        .sheet(item: $outgoingItems) { outgoing in
            ShareOutActivityView(activityItems: outgoing.items) { outgoingItems = nil }
        }
    }

    private var captureBinding: Binding<Bool> {
        Binding(get: { pendingCapture != nil }, set: { if !$0 { pendingCapture = nil } })
    }

    // MARK: - Zone 3 : à qui

    @ViewBuilder
    private var recipientsZone: some View {
        if let signIn = actions.signIn {
            signInCard(signIn)
        } else if model.showsSkeleton {
            VStack(spacing: 0) {
                ForEach(0..<3, id: \.self) { _ in SkeletonConversationRow() }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(ShareSheetCopy.loading)
        } else if model.conversations.isEmpty && model.people.isEmpty && model.searchResults == nil {
            EmptyStateView(
                icon: "person.2", title: ShareSheetCopy.emptyTitle, subtitle: "",
                accentColor: accentColor, compact: true
            )
        } else {
            if searchText.isEmpty, !model.recents.isEmpty { recentsRow }
            if model.offersGroupCreation { groupToggle }
            section(ShareSheetCopy.conversations, model.visibleConversations)
            section(ShareSheetCopy.people, model.visiblePeople)
            communitiesSection
        }
    }

    private var recentsRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: MeeshySpacing.md) {
                ForEach(model.recents) { recipient in
                    ShareRecentChip(
                        recipient: recipient,
                        presence: model.presenceState(for: recipient),
                        isSelected: model.isSelected(recipient),
                        accentHex: accentColor,
                        isDark: isDark,
                        onTap: { toggle(recipient) }
                    )
                    .equatable()
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
        }
    }

    private var groupToggle: some View {
        Toggle(isOn: $model.createsGroup) {
            Label(ShareSheetCopy.createGroup(model.groupCandidates.map(\.title).joined(separator: ", ")), systemImage: "person.3")
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(theme.textPrimary)
        }
        .tint(accent)
        .padding(.horizontal, MeeshySpacing.lg)
        .frame(minHeight: MeeshyControlSize.tapTarget)
    }

    @ViewBuilder
    private func section(_ title: String, _ recipients: [ShareRecipient]) -> some View {
        if !recipients.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                sectionHeader(title)
                ForEach(recipients) { recipient in row(recipient) }
            }
        }
    }

    func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
            .foregroundStyle(theme.textMuted)
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.xs)
            .accessibilityAddTraits(.isHeader)
    }

    private func row(_ recipient: ShareRecipient) -> some View {
        ShareRecipientRow(
            recipient: recipient,
            presence: model.presenceState(for: recipient),
            isSelected: model.isSelected(recipient),
            delivery: model.deliveries[recipient.id],
            accentHex: accentColor,
            isDark: isDark,
            onTap: { toggle(recipient) },
            onRetry: { Task { await model.retry(recipient.id) } }
        )
        .equatable()
    }

    @ViewBuilder
    private var communitiesSection: some View {
        let communities = model.visibleCommunities
        if !communities.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                sectionHeader(ShareSheetCopy.communities)
                ForEach(communities) { community in
                    Button { Task { await model.toggleChannels(of: community) } } label: {
                        HStack(spacing: MeeshySpacing.md) {
                            MeeshyAvatar(name: community.name, context: .conversationList, kind: .entity, avatarURL: community.avatarURL)
                            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                                Text(community.name)
                                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                                    .foregroundStyle(theme.textPrimary)
                                Text(ShareSheetCopy.channelsHint)
                                    .font(MeeshyFont.relative(MeeshyFont.smallSize))
                                    .foregroundStyle(theme.textMuted)
                            }
                            Spacer()
                            Image(systemName: model.channels[community.id] == nil ? "chevron.down" : "chevron.up")
                                .foregroundStyle(theme.textMuted)
                                .accessibilityHidden(true)
                        }
                        .padding(.horizontal, MeeshySpacing.lg)
                        .frame(minHeight: MeeshyControlSize.tapTarget + MeeshySpacing.md)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    if let channels = model.channels[community.id] {
                        if channels.isEmpty {
                            Text(ShareSheetCopy.noChannel)
                                .font(MeeshyFont.relative(MeeshyFont.smallSize))
                                .foregroundStyle(theme.textMuted)
                                .padding(.horizontal, MeeshySpacing.xxl)
                        }
                        ForEach(channels) { channel in row(channel).padding(.leading, MeeshySpacing.lg) }
                    }
                }
            }
        }
    }

    private func toggle(_ recipient: ShareRecipient) {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { model.toggle(recipient) }
    }

    // MARK: - Déconnecté (fragment 3)

    /// L'extension sans session : rien ne se perd. « Studio » remet la fiche au
    /// studio de l'app, « Ouvrir Meeshy » la remet à l'écran de partage de l'app,
    /// qui la reprend après la connexion.
    private func signInCard(_ prompt: ShareSignInPrompt) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            Image(systemName: "person.crop.circle.badge.exclamationmark")
                .font(MeeshyFont.relative(MeeshyIconSize.hero))
                .foregroundColor(accent)
                .accessibilityHidden(true)
            Text(ShareSheetCopy.signInTitle)
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(ShareSheetCopy.signInBody)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(theme.textMuted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: MeeshySpacing.md) {
                if let compose = actions.onCompose, model.studioHasMatter {
                    MeeshyButton(ShareSheetCopy.studioShort, kind: .outline, size: .s50, width: .fill, tint: accent,
                                 action: { close(); compose() })
                }
                MeeshyButton(ShareSheetCopy.openMeeshy, kind: .accent, size: .s50, width: .fill, tint: accent,
                             action: prompt.onOpenApp)
                .accessibilityIdentifier("share.sheet.open-app")
            }
            .disabled(model.isPreparing)
            if model.isPreparing {
                Text(ShareSheetCopy.preparing)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .foregroundStyle(theme.textMuted)
            }
        }
        .padding(MeeshySpacing.xl)
        .frame(maxWidth: .infinity)
    }

    // MARK: - Interdit motivé (fragment 4)

    private func blockedCard(_ reason: ShareWithdrawReason) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            Image(systemName: "lock.shield")
                .font(MeeshyFont.relative(MeeshyIconSize.hero))
                .foregroundColor(accent)
                .accessibilityHidden(true)
            Text(ShareSheetCopy.blockedTitle)
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
                .multilineTextAlignment(.center)
            Text(ShareSheetCopy.blockedBody(reason))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(theme.textMuted)
                .multilineTextAlignment(.center)
            Button(ShareSheetCopy.understood) { close() }
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .frame(minHeight: MeeshyControlSize.tapTarget)
        }
        .padding(MeeshySpacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: - Envoyer, fermer

    private func send() {
        HapticFeedback.medium()
        Task { await model.send() }
    }

    func close() {
        dismiss()
        onDismiss()
    }

    /// D5 : après l'envoi, un toast « Envoyé à X · Ouvrir », jamais une
    /// navigation imposée. Posé à la FERMETURE : sous la feuille encore montée,
    /// le toast racine serait invisible.
    private func fireToast() {
        guard !toastFired else { return }
        if let served = model.firstServed {
            toastFired = true
            let title = ShareSheetCopy.sentTo(served.recipient.title)
            let conversation = MeeshyConversation(
                id: served.conversationId, identifier: served.conversationId,
                type: served.recipient.isGroup ? .group : .direct,
                title: served.recipient.title, avatar: served.recipient.avatarURL,
                participantUserId: served.recipient.userId
            )
            let open = actions.onOpenConversation.map { open in { open(conversation) } }
            ShareSheetHostBridge.announce(title, open: open)
        } else if model.deliveries.contains(where: { $0.key.hasPrefix("pub:") && $0.value == .sent }) {
            toastFired = true
            ShareSheetHostBridge.announce(ShareSheetCopy.published, open: nil)
        }
    }
}

/// La recherche d'un destinataire n'existe que là où l'on peut envoyer dans
/// Meeshy (#25346) : sans destinataire à trouver, le champ serait inerte.
private struct ShareRecipientSearch: ViewModifier {
    let isOffered: Bool
    @Binding var text: String

    @ViewBuilder
    func body(content: Content) -> some View {
        if isOffered {
            content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: ShareSheetCopy.searchPrompt)
        } else {
            content
        }
    }
}
