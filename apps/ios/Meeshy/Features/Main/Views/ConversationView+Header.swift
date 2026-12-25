// MARK: - Extracted from ConversationView.swift
import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI
import os

// MARK: - Header, Background & Navigation
extension ConversationView {

    // MARK: - Conversation Background
    var conversationBackground: ConversationBackgroundLayer {
        let model = viewModel
        return ConversationBackgroundLayer(
            conversationId: conversation?.id ?? "",
            initialAppearance: liveConversation?.userState.appearance, sharedBackground: liveConversation?.sharedBackground,
            signature: ConversationBackgroundConfig(
                conversationType: conversation?.type ?? .direct,
                isEncrypted: conversation?.encryptionMode != nil,
                isE2EEncrypted: conversation?.encryptionMode == "e2ee",
                memberCount: conversation?.memberCount ?? 2,
                accentHex: accentColor,
                secondaryHex: secondaryColor,
                isDarkMode: isDark
            ),
            knownAttachment: { id in model.messages.lazy.flatMap(\.attachments).first { $0.id == id } },
            viewModel: model,
            deviceTranslationEnabled: !previewMode && anonymousSession == nil,
            encryptionMode: model.startupDependencies.encryptedEra.encryptionMode(liveConversation?.encryptionMode, in: model),
            onRepaint: { admitRepainted($0(liveConversation)) },
            onAppearanceChange: { admitAppearance($0) }
        )
    }

    /// Seul un changement de ce qui se voit écrit l'override : l'écho d'un choix déjà
    /// appliqué ne redessine rien.
    func admitAppearance(_ note: Notification) {
        guard let live = liveConversation,
              let changed = ConversationAppearanceChange.appearance(in: note, for: live.id) else { return }
        admitRepainted(live.adoptingAppearance(changed))
    }

    // MARK: - Header Avatar (thin wrapper → extracted struct to avoid PAC crashes)
    var headerAvatarView: ConversationHeaderAvatarView {
        ConversationHeaderAvatarView(
            composerState: $composerState,
            headerState: $headerState,
            // La bande d'avatars est le SEUL endroit de l'en-tête que les
            // réglages peuvent changer sous les yeux du lecteur (titre →
            // `name`, avatar → `avatarURL`). Elle reçoit donc la conversation
            // VIVANTE : l'override serveur remonté par la feuille d'info après
            // un enregistrement, sinon la valeur figée de la navigation. Tous
            // ses autres champs (`type`, `participantUserId`, `participantAvatarURL`) sortent inchangés de la fusion serveur
            // (`MeeshyConversation.mergingMetadata` ne reporte QUE les
            // métadonnées du conteneur), donc une seule source ici suffit.
            conversation: liveConversation,
            topActiveMembers: topActiveMembers,
            accentColor: accentColor,
            secondaryColor: secondaryColor,
            headerMoodEmoji: headerMoodEmoji,
            headerPresenceState: headerPresenceState,
            showsIdentity: headerLayout.avatarShowsIdentity,
            isPreview: previewMode,
            door: headerAvatarDoor,
            onSetExpanded: { setHeaderExpanded($0) },
            onDismissFlame: { dismissHeaderFlame() }, onOpenGame: { router.push(.progression) },
            onNavigateToDM: { userId, name in
                Task { await self.navigateToDM(with: userId, name: name) }
            },
            onViewProfile: {
                if let conv = conversation, let profileUser = ProfileSheetUser.from(conversation: conv) {
                    router.deepLinkProfileUser = profileUser
                }
            },
            onViewMemberProfile: { user in
                router.openProfile(user, inConversation: conversation?.id)
            },
            presencePulse: PresenceManager.shared.refreshSignal
        )
    }

    /// Ce que le toucher de l'avatar de l'en-tête ouvre (#10300) — lu sur la
    /// conversation VIVANTE, comme la bande d'avatars.
    var headerAvatarDoor: ConversationHeaderAvatarDoor {
        .resolve(
            isDirect: liveConversation?.type == .direct,
            isGuest: anonymousSession != nil,
            peerUserId: liveConversation?.participantUserId,
            hasConversation: liveConversation != nil
        )
    }

    /// Middle slot of the header band (between back button and avatar).
    /// Frontière NOMINALE — `ConversationHeaderMidContent` (#6194) : c'est le
    /// getter de ce maillon que la trace du crash désignait, sous
    /// `__swift_instantiateConcreteTypeFromMangledNameV2`. Quand l'avatar ouvre
    /// une fiche (#10300), la bascule de l'en-tête passe à la zone libre de la bande.
    var expandedHeaderMidContent: some View {
        ConversationHeaderMidContent(
            layout: headerLayout, lifetime: headerLifetime, accentColor: accentColor,
            titleAndTags: { expandedHeaderTitleAndTags },
            actionButtons: { headerButtonsCluster },
            onOpenLifetime: { composerState.openInfo(on: .preferences) },
            onToggleBand: headerAvatarDoor.bandToggles(isPreview: previewMode)
                ? { setHeaderExpanded(!composerState.showOptions) }
                : nil
        )
    }

    /// Ce que l'en-tête dit de la durée de vie des messages (#26334), lu sur la conversation VIVANTE.
    var headerLifetime: ConversationHeaderLifetime? {
        ConversationHeaderLifetime(seconds: liveConversation?.messageLifetimeSeconds)
    }

    // MARK: - L'aperçu tiré de la bannière (#8822)

    /// Ce que la bande d'en-tête montre : l'aperçu porte l'en-tête COMPLET dans
    /// son bloc de verre, sans chevron retour (`ConversationHeaderLayout`).
    var headerLayout: ConversationHeaderLayout {
        ConversationHeaderLayout.resolve(previewMode: previewMode, showOptions: composerState.showOptions)
    }

    /// L'emplacement de la recherche : la loupe, ou — dans l'aperçu — la porte
    /// vers la conversation complète.
    var headerSearchSlot: ConversationHeaderSearchSlot {
        ConversationHeaderSearchSlot(
            previewMode: previewMode,
            accentColor: accentColor,
            secondaryColor: secondaryColor,
            onOpenFull: { onOpenFullConversation?() },
            onSearch: { openHeaderSearch() }
        )
    }

    func openHeaderSearch() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { headerState.showSearch = true }
        isSearchFocused = true
    }

    /// La barre qui remplace l'en-tête pendant la frappe (extraite de `ConversationView.swift`,
    /// hors budget). Son avatar porte, comme l'en-tête déplié, le contour du pair et le point
    /// « ici » d'une directe (#10946, #10956).
    var typingHeaderBar: some View {
        let isDirect = liveConversation?.type == .direct
        let peerHere: ConversationHere = {
            guard isDirect, let live = liveConversation, let peer = live.participantUserId else { return .absent }
            return PresenceManager.shared.here(userId: peer, conversationId: live.id)
        }()
        return HStack(spacing: MeeshySpacing.sm) {
            ThemedBackButton(color: accentColor, secondaryColor: secondaryColor, unreadCount: viewModel.otherConversationsUnread) { router.pop() }
            if let lifetime = headerLifetime {
                ConversationHeaderLifetimePill(lifetime: lifetime, accentColor: accentColor) { composerState.openInfo(on: .preferences) }
                    .layoutPriority(1)
            }
            Spacer()
            ThemedAvatarButton(
                name: liveConversation?.name ?? "?", color: accentColor, secondaryColor: secondaryColor,
                isExpanded: false, storyState: headerStoryRingState,
                avatarURL: isDirect ? liveConversation?.participantAvatarURL : liveConversation?.avatar,
                presenceState: headerPresenceState,
                moodEmoji: headerMoodEmoji,
                isHere: peerHere,
                ring: isDirect ? liveConversation?.participantRing : nil
            ) {
                isTyping = false
                setHeaderExpanded(true)
            }
            .overlay { ConversationHeaderPeekEyes(conversation: liveConversation) }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
        .transition(.opacity)
    }

    // MARK: - La mémoire de l'en-tête (#9031)

    /// Déplie ou replie l'en-tête par le GESTE du lecteur, et le retient pour
    /// cette conversation. Déplier ramène aussi la flamme du jour qu'il avait
    /// touchée (`HeaderFlameVisibility`). Les replis automatiques (frappe, menu
    /// d'appui long) ne passent pas ici : ils ne disent rien de sa préférence.
    func setHeaderExpanded(_ expanded: Bool) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            composerState.showOptions = expanded
        }
        guard !previewMode, let conversationId = conversation?.id else { return }
        headerMemory.setExpanded(expanded, for: conversationId)
        let dismissed = HeaderFlameVisibility.dismissed(afterHeaderExpanded: expanded, wasDismissed: headerState.flameDismissed)
        guard dismissed != headerState.flameDismissed else { return }
        headerState.flameDismissed = dismissed
        headerMemory.setFlameDismissed(dismissed, for: conversationId)
    }

    /// Relit ce que l'en-tête de cette conversation avait retenu. L'aperçu tiré
    /// d'une bannière a sa propre disposition et ne lit rien.
    func restoreHeaderMemory() {
        guard !previewMode, let conversationId = conversation?.id else { return }
        composerState.showOptions = headerMemory.isExpanded(conversationId)
        headerState.flameDismissed = headerMemory.isFlameDismissed(conversationId)
    }

    func dismissHeaderFlame() {
        headerState.flameDismissed = true
        guard let conversationId = conversation?.id else { return }
        headerMemory.setFlameDismissed(true, for: conversationId)
    }

    var headerMemory: ConversationHeaderMemoryProviding { ConversationHeaderMemory.shared }

    // MARK: - Header Call Buttons (audio + video)

    /// Frontière NOMINALE du bouton d'appel : l'emplacement lit un instantané
    /// `Equatable` de l'état d'appel et ne construit pas la pile d'appel ; le
    /// talkie se pose à côté dans un direct (#17093).
    var headerCallButtons: ConversationHeaderCallCluster {
        let entry = HeaderCallEntry.resolve(conversation: conversation, viewerPlatformRole: AuthManager.shared.currentUser?.role, viewerIsGuest: anonymousSession != nil)
        return ConversationHeaderCallCluster(
            entry: entry, conversationId: conversation?.id ?? "", calleeName: headerCalleeName(for: entry),
            peerName: HeaderCallEntry.peerName(in: conversation), talkieAllowed: !previewMode, encryptionMode: liveConversation?.encryptionMode,
            accentColor: accentColor, secondaryColor: secondaryColor, engagementConversationId: liveConversation?.id
        )
    }

    /// #3585 — un groupe s'appelle depuis le MÊME bouton qu'un contact : la
    /// poignée de l'appel est la conversation, son nom le titre du groupe.
    private func headerCalleeName(for entry: HeaderCallEntry?) -> String {
        guard let entry else { return "" }
        switch entry.callee {
        case .conversation: return conversation?.displayName ?? ""
        case .peer: return HeaderCallEntry.peerName(in: conversation)
        }
    }

    // MARK: - Header Tags Row (category first, then colored tags, horizontally scrollable)
    var headerTagsRow: ConversationHeaderTagsRow {
        ConversationHeaderTagsRow(
            conversation: liveConversation,
            section: conversationSection,
            showsEngagement: !headerLayout.showsActions,
            lifetime: headerLifetime,
            accentColor: accentColor,
            successColor: theme.success, onOpenGame: { router.push(.progression) }, onHideFlame: { dismissHeaderFlame() },
            onOpenLifetime: { composerState.openInfo(on: .preferences) }
        )
    }

    // MARK: - Navigate to DM

    func navigateToDM(with userId: String, name: String) async {
        // Check if a DM already exists in the loaded conversation list
        if let existing = conversationListViewModel.flatMap({ DirectConversationResolver.loaded(with: userId, in: $0.conversations) }) {
            router.navigateToConversation(existing)
            return
        }

        let currentUserId = AuthManager.shared.currentUser?.id ?? ""
        switch await directMessageOpener.open(with: userId, currentUserId: currentUserId) {
        case .busy:
            return
        case .opened(let newConv):
            await conversationListViewModel?.refresh()
            router.navigateToConversation(newConv)
        case .failed:
            FeedbackToastManager.shared.showError(
                String(localized: "conversation.create.error", defaultValue: "Impossible de créer la conversation", bundle: .main)
            )
        }
    }
}

// MARK: - Ouvrir le direct d'un membre (#18297)

@MainActor
final class DirectMessageOpener {
    enum Outcome: Equatable {
        case busy
        case opened(Conversation)
        case failed
    }

    nonisolated deinit {}

    private let creator: ConversationCreating
    private(set) var isOpening = false

    init(creator: ConversationCreating = ConversationCreator()) {
        self.creator = creator
    }

    func open(with userId: String, currentUserId: String) async -> Outcome {
        guard !isOpening else { return .busy }
        isOpening = true
        defer { isOpening = false }
        do {
            return .opened(try await creator.createDirectConversation(with: userId, currentUserId: currentUserId))
        } catch {
            Logger.network.error("createDirectConversation failed: \(error.localizedDescription)")
            return .failed
        }
    }
}

// MARK: - Ce que l'en-tête offre pour appeler (#10207)

/// Qui l'en-tête appelle, et si le lecteur peut LANCER cet appel. La
/// permission est la loi unique du SDK (`CallPermission.canStartCall`, miroir
/// de `packages/shared/utils/call-permission.ts`) ; ce type n'y ajoute que la
/// FORME de l'appel que l'app sait passer : un pair pour un direct, la
/// conversation pour un groupe ou une public.
///
/// `nil` : aucun bouton d'appel — invité sans compte, conversation `global`,
/// ou type que l'app n'appelle pas. Une `public` dont le lecteur n'est ni
/// créateur ni administrateur garde l'entrée avec `canStart == false` : il ne
/// lance rien, mais rejoint l'appel déjà en cours.
struct HeaderCallEntry: Equatable {

    enum Callee: Equatable {
        case peer(userId: String)
        case conversation
    }

    let callee: Callee
    let canStart: Bool

    static func resolve(conversation: Conversation?, viewerPlatformRole: String?, viewerIsGuest: Bool) -> HeaderCallEntry? {
        guard let conversation, !viewerIsGuest, conversation.type != .global else { return nil }
        let canStart = CallPermission.canStartCall(CallPermission.Context(
            conversationType: conversation.type.rawValue,
            viewerIsCreator: conversation.currentUserRole?.lowercased() == MemberRole.creator.rawValue,
            viewerConversationRole: conversation.currentUserRole,
            viewerPlatformRole: viewerPlatformRole,
            viewerIsGuest: viewerIsGuest
        ))
        switch conversation.type {
        case .direct:
            guard let peer = conversation.participantUserId, !peer.isEmpty else { return nil }
            return HeaderCallEntry(callee: .peer(userId: peer), canStart: canStart)
        case .group, .public:
            guard !conversation.id.isEmpty else { return nil }
            return HeaderCallEntry(callee: .conversation, canStart: canStart)
        default:
            return nil
        }
    }

    /// Le nom du pair qu'on appelle : le titre, sinon le pseudo — jamais un identifiant qui fuirait à la place du nom.
    static func peerName(in conversation: Conversation?) -> String {
        [conversation?.title, conversation?.participantUsername]
            .compactMap { $0 }
            .first { !$0.isEmpty && !looksLikeIdentifier($0) } ?? "Inconnu"
    }

    /// Un ObjectId MongoDB (24 chiffres hexadécimaux) ou un UUID.
    private static func looksLikeIdentifier(_ value: String) -> Bool {
        (value.count == 24 && value.allSatisfy(\.isHexDigit)) || UUID(uuidString: value) != nil
    }
}

// MARK: - Conversation Header Avatar View
// Extracted struct to avoid PAC (Pointer Authentication Code) crashes on ARM64e:
// @ViewBuilder computed properties capturing @EnvironmentObject + @State in @escaping closures
// cause EXC_BAD_ACCESS in swift_retain. Using a dedicated struct gives SwiftUI proper ownership.

struct ConversationHeaderAvatarView: View {
    @Binding var composerState: ConversationComposerState
    @Binding var headerState: ConversationHeaderState

    let conversation: Conversation?
    let topActiveMembers: [ConversationActiveMember]
    let accentColor: String
    let secondaryColor: String
    let headerMoodEmoji: String?
    let headerPresenceState: PresenceState
    /// L'IDENTITÉ — pile des plus actifs puis interlocuteur ou groupe — plutôt
    /// que l'avatar replié (`ConversationHeaderLayout.avatarShowsIdentity`).
    let showsIdentity: Bool
    /// Dans l'aperçu, il n'y a rien à replier.
    let isPreview: Bool
    /// Ce que le toucher de l'avatar ouvre (#10300).
    let door: ConversationHeaderAvatarDoor
    var onSetExpanded: (Bool) -> Void
    var onDismissFlame: () -> Void
    var onOpenGame: () -> Void
    var onNavigateToDM: (String, String) -> Void
    var onViewProfile: (() -> Void)?
    var onViewMemberProfile: (ProfileSheetUser) -> Void

    @EnvironmentObject private var storyViewModel: StoryViewModel
    @EnvironmentObject private var statusViewModel: StatusViewModel
    /// Signal débouncé de `PresenceManager` (jamais le manager lui-même) :
    /// l'arrivée ou le départ d'un pair (#8892) repeint les points de l'en-tête.
    @ObservedObject var presencePulse: PresenceRefreshSignal

    private var isDirect: Bool { conversation?.type == .direct }

    /// La pastille de l'interlocuteur, RELUE à chaque battement de `presencePulse`
    /// (#11412) : `headerPresenceState` est résolu par `ConversationView`, qui
    /// n'observe pas la présence — passé tel quel, il figeait le point replié.
    private var livePresenceState: PresenceState {
        guard isDirect, let userId = conversation?.participantUserId else { return headerPresenceState }
        return PresenceManager.shared.presenceState(for: userId)
    }

    /// Le pair a l'écran de CETTE conversation ouvert (#8892), et y est
    /// peut-être actif (#9061).
    private func isHere(_ userId: String?) -> ConversationHere {
        guard let userId, let conversationId = conversation?.id else { return .absent }
        return PresenceManager.shared.here(userId: userId, conversationId: conversationId)
    }

    private func memberStoryState(for userId: String) -> StoryRingState {
        storyViewModel.storyRingState(forUserId: userId)
    }

    private func openStory(of userId: String) {
        headerState.storyUserIdForHeader = userId
        headerState.showStoryViewerFromHeader = true
    }

    // MARK: Participant actif (#7831)

    // La pile est une MISE EN AVANT des personnes : le toucher et l'appui long
    // se décident ici, sans `onViewStory`/`onViewProfile` passés à
    // `MeeshyAvatar`, dont le menu automatique placerait le profil AVANT la
    // story. Les libellés sont ceux de l'avatar des bulles (`BubbleFooter`).
    private func openMember(_ member: ConversationActiveMember, storyState: StoryRingState) {
        switch ConversationHeaderMemberTap.resolve(storyState: storyState) {
        case .story: openStory(of: member.viewingKey)
        case .profile: onViewMemberProfile(member.profile)
        }
    }

    private func memberContextMenu(for member: ConversationActiveMember, storyState: StoryRingState) -> [AvatarContextMenuItem] {
        ConversationHeaderMemberMenuEntry.entries(storyState: storyState, knowsPerson: member.personId != nil).map { entry in
            switch entry {
            case .viewStory:
                return AvatarContextMenuItem(
                    label: String(localized: "bubble.avatar.viewStory", defaultValue: "Voir la story", bundle: .main),
                    icon: "play.circle.fill"
                ) { openStory(of: member.viewingKey) }
            case .viewProfile:
                return AvatarContextMenuItem(
                    label: String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main),
                    icon: "person.circle.fill"
                ) { onViewMemberProfile(member.profile) }
            case .conversationDetails:
                return AvatarContextMenuItem(label: String(localized: "Conversation", bundle: .main), icon: "info.circle.fill") {
                    composerState.showConversationInfo = true
                }
            case .sendMessage:
                return AvatarContextMenuItem(label: String(localized: "Envoyer un message", bundle: .main), icon: "bubble.left.fill") {
                    onNavigateToDM(member.id, member.name)
                }
            }
        }
    }

    // MARK: Pair d'une conversation directe

    private func avatarContextMenu(for userId: String, name: String) -> [AvatarContextMenuItem] {
        // NB : l'entrée « Voir la story » est ajoutée automatiquement par
        // `MeeshyAvatar` dès qu'un `onViewStory` est fourni et qu'une story
        // existe (`storyState != .none`). On ne la duplique donc pas ici —
        // on n'ajoute que les entrées profil / conversation / message.
        var items: [AvatarContextMenuItem] = []
        if isDirect {
            // Le mot de la loi des avatars (#24911) : l'avatar qui connaît le pair le compose lui-même et retire
            // celui-ci ; VoiceOver, qui lit ce menu, garde la même entrée.
            items.append(AvatarContextMenuItem(label: AvatarPersonDoor.profile.label, icon: "person.circle.fill") {
                onViewProfile?()
            })
        }
        items.append(AvatarContextMenuItem(label: String(localized: "Conversation", bundle: .main), icon: "info.circle.fill") {
            composerState.showConversationInfo = true
        })
        if !isDirect {
            items.append(AvatarContextMenuItem(label: String(localized: "Envoyer un message", bundle: .main), icon: "bubble.left.fill") {
                onNavigateToDM(userId, name)
            })
        }
        return items
    }

    /// Le pair d'un direct dont la fiche s'ouvre : son avatar offre le menu de la personne (#24911). Écrire n'y paraît
    /// pas — on est dans la conversation avec lui (`avatarPersonIn(conversation:)`).
    private var peerPersonId: String? {
        guard isDirect, door == .profile else { return nil }
        return conversation?.participantUserId
    }

    private var collapsedStoryState: StoryRingState {
        if isDirect, let userId = conversation?.participantUserId {
            return memberStoryState(for: userId)
        }
        return .none
    }

    private var directContextMenu: [AvatarContextMenuItem] {
        guard let userId = conversation?.participantUserId else { return [] }
        return avatarContextMenu(for: userId, name: conversation?.name ?? "Contact")
    }

    /// Le toucher de l'avatar (#10300) : il OUVRE LA FICHE — le profil du pair
    /// d'un direct, les détails de toute autre conversation, déplié comme replié
    /// et dans l'aperçu. Sans fiche à ouvrir (visiteur sans compte, #10205), il
    /// garde la bascule de l'en-tête, que la zone libre de la bande porte sinon.
    private func openDoor() {
        switch door {
        case .profile:
            onViewProfile?()
        case .details:
            composerState.showConversationInfo = true
        case .toggle:
            guard !isPreview else { return }
            onSetExpanded(!showsIdentity)
        }
    }

    private func toggleBand() {
        onSetExpanded(!showsIdentity)
    }

    /// La porte de l'avatar du pair, et ce qu'il écoute posé dessus (#16755) : un élément VoiceOver à part.
    private func peerDoor(direct: Bool, context: AvatarContext) -> HeaderPeerListening {
        HeaderPeerListening(
            door: doorAccessibility(menu: direct ? directAccessibilityMenu : []),
            userId: direct ? conversation?.participantUserId : nil,
            avatarSize: context.size
        )
    }

    private func doorAccessibility(menu: [AvatarContextMenuItem]) -> HeaderAvatarDoorAccessibility {
        HeaderAvatarDoorAccessibility(
            label: door.accessibilityLabel(name: conversation?.name ?? "?", expanded: showsIdentity),
            toggleLabel: door.bandToggles(isPreview: isPreview) ? ConversationHeaderAvatarDoor.toggleLabel(expanded: showsIdentity) : nil,
            menuItems: menu,
            onOpen: openDoor,
            onToggle: toggleBand
        )
    }

    /// Les entrées du pair d'un direct pour VoiceOver : la story (que
    /// `MeeshyAvatar` ajoute d'office à son menu) puis le menu d'appui long.
    private var directAccessibilityMenu: [AvatarContextMenuItem] {
        guard let userId = conversation?.participantUserId else { return [] }
        guard memberStoryState(for: userId) != .none else { return directContextMenu }
        let story = AvatarContextMenuItem(
            label: String(localized: "bubble.avatar.viewStory", defaultValue: "Voir la story", bundle: .main),
            icon: "play.circle.fill"
        ) { openStory(of: userId) }
        return [story] + directContextMenu
    }

    /// Un membre de la pile : le menu de la personne s'il a un compte (#24911), la conversation en plus.
    private func memberAvatar(_ member: ConversationActiveMember) -> some View {
        let storyState = memberStoryState(for: member.viewingKey)
        return MeeshyAvatar(
            name: member.name,
            context: .conversationHeaderStacked,
            accentColor: member.color,
            avatarURL: member.avatarURL,
            storyState: storyState,
            moodEmoji: statusViewModel.statusForUser(userId: member.viewingKey)?.moodEmoji,
            presenceState: PresenceManager.shared.presenceState(for: member.viewingKey),
            isHere: isHere(member.viewingKey),
            ring: member.ring,
            personId: member.personId,
            onTap: { openMember(member, storyState: storyState) },
            onViewProfile: member.personId == nil ? nil : { onViewMemberProfile(member.profile) },
            onViewStory: member.personId == nil || storyState == .none ? nil : { openStory(of: member.viewingKey) },
            onMoodTap: statusViewModel.moodSpotlightHandler(for: member.viewingKey),
            contextMenuItems: memberContextMenu(for: member, storyState: storyState)
        )
    }

    /// Un groupe déplié : la pile des plus actifs, puis l'avatar de la conversation, toujours visible.
    private var groupIdentity: some View {
        HStack(spacing: MeeshySpacing.xs) {
            // Stacked active member avatars
            if !topActiveMembers.isEmpty {
                HStack(spacing: -6) {
                    ForEach(topActiveMembers) { member in memberAvatar(member) }
                }
            }

            // Conversation avatar (always visible for groups)
            MeeshyAvatar(
                name: conversation?.name ?? "?",
                context: .conversationHeaderExpanded,
                kind: .entity,
                accentColor: accentColor,
                secondaryColor: secondaryColor,
                avatarURL: conversation?.avatar,
                onTap: openDoor
            )
            .modifier(doorAccessibility(menu: []))
            .overlay { ConversationHeaderPeekEyes(conversation: conversation) }
        }
    }

    var body: some View {
        if showsIdentity {
            // Identity: participant avatar(s) — tap opens the profile (direct)
            // or the conversation details (#10300)
            if isDirect, let userId = conversation?.participantUserId {
                MeeshyAvatar(
                    name: conversation?.name ?? "?",
                    context: .conversationHeaderExpanded,
                    accentColor: accentColor,
                    secondaryColor: secondaryColor,
                    avatarURL: conversation?.participantAvatarURL,
                    storyState: memberStoryState(for: userId),
                    moodEmoji: statusViewModel.statusForUser(userId: userId)?.moodEmoji,
                    presenceState: PresenceManager.shared.presenceState(for: userId),
                    isHere: isHere(userId),
                    ring: conversation?.participantRing,
                    personId: peerPersonId,
                    onTap: openDoor,
                    onViewProfile: peerPersonId == nil ? nil : onViewProfile,
                    onViewStory: {
                        headerState.storyUserIdForHeader = userId
                        headerState.showStoryViewerFromHeader = true
                    },
                    onMoodTap: statusViewModel.moodSpotlightHandler(for: userId),
                    contextMenuItems: directContextMenu
                )
                .modifier(peerDoor(direct: true, context: .conversationHeaderExpanded))
                .overlay { ConversationHeaderPeekEyes(conversation: conversation) }
            } else {
                groupIdentity
            }
        } else {
            // Collapsed: tap opens the profile or the details (#10300) — the band's
            // free space expands it — long press shows the context menu
            MeeshyAvatar(
                name: conversation?.name ?? "?",
                context: .conversationHeaderCollapsed,
                accentColor: accentColor,
                secondaryColor: secondaryColor,
                avatarURL: conversation?.type == .direct ? conversation?.participantAvatarURL : conversation?.avatar,
                storyState: collapsedStoryState,
                moodEmoji: headerMoodEmoji,
                presenceState: livePresenceState,
                isHere: isDirect ? isHere(conversation?.participantUserId) : .absent,
                ring: isDirect ? conversation?.participantRing : nil,
                personId: peerPersonId,
                onTap: openDoor,
                onViewProfile: peerPersonId == nil ? nil : onViewProfile,
                onViewStory: isDirect ? {
                    if let userId = conversation?.participantUserId {
                        headerState.storyUserIdForHeader = userId
                        headerState.showStoryViewerFromHeader = true
                    }
                } : nil,
                onMoodTap: isDirect ? statusViewModel.moodSpotlightHandler(for: conversation?.participantUserId ?? "") : nil,
                contextMenuItems: directContextMenu
            )
            .modifier(peerDoor(direct: isDirect, context: .conversationHeaderCollapsed))
            // 👀 quelqu'un épie, sur l'avatar replié comme déplié (#26295).
            .overlay { ConversationHeaderPeekEyes(conversation: conversation) }
            // La flamme du jour, sous l'avatar replié (#9031).
            .modifier(HeaderFlameDecoration(
                conversationId: conversation?.id ?? "",
                seed: conversation?.viewerEngagement,
                headerExpanded: showsIdentity,
                dismissed: headerState.flameDismissed,
                avatarDiameter: 44,
                onDismiss: onDismissFlame, onOpenGame: onOpenGame
            ))
        }
    }
}

// MARK: - Le fond de la conversation, en type NOMINAL

/// Le fond vit toute la vie de l'écran : c'est là qu'il écoute le pair d'un
/// direct (#9359) et la bascule du chiffrement (#12522) — seule une annonce qui
/// CHANGE la conversation affichée écrit l'état —
/// et l'accent personnel choisi ou rétabli (#10631), qui repeint le fil, ses
/// bulles, son composeur et son en-tête sans relecture réseau ; la durée de vie
/// et le fond de tous (#26334, #26356), annoncés ou rattrapés. La traduction
/// sur l'appareil (#9899) y vit aussi : la couche n'y peint rien.
struct ConversationBackgroundLayer: View {
    let conversationId: String
    let initialAppearance: ConversationAppearance?
    let sharedBackground: SharedConversationBackground?
    let signature: ConversationBackgroundConfig
    let knownAttachment: (String) -> MeeshyMessageAttachment?
    let viewModel: ConversationViewModel
    let deviceTranslationEnabled: Bool
    let encryptionMode: String?
    /// Repeint la conversation affichée par la loi donnée (`nil` : rien ne change).
    let onRepaint: ((Conversation?) -> Conversation?) -> Void
    let onAppearanceChange: (Notification) -> Void

    var body: some View {
        ConversationBackgroundView(
            conversationId: conversationId,
            initialAppearance: initialAppearance,
            sharedBackground: sharedBackground,
            signature: signature,
            knownAttachment: knownAttachment,
            // La course que la liste du fil écrit à chaque image (#24363) : le motif droit la suit.
            drift: viewModel.stateStore.backdropDrift
        )
        .onReceive(MessageSocketManager.shared.userUpdated.receive(on: DispatchQueue.main)) { event in
            onRepaint { DirectPeerRepaint.repainted($0, by: event) }
        }
        .onReceive(ConversationEncryptionChannel.shared.changed.receive(on: DispatchQueue.main)) { event in
            guard event.conversationId == conversationId else { return }
            onRepaint { $0?.adoptingEncryption(event) }
            if let announcement = EncryptionSwitchAnnouncement.text(for: event) {
                FeedbackToastManager.shared.show(announcement, type: .info)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: ConversationAppearanceChange.notification).receive(on: DispatchQueue.main)) { note in
            onAppearanceChange(note)
        }
        .onReceive(MessageSocketManager.shared.conversationUpdated.receive(on: DispatchQueue.main)) { event in
            onRepaint { $0?.adoptingCommonSettings(event) }
        }
        .onReceive(NotificationCenter.default.publisher(for: ConversationCommonSettingsChange.notification).receive(on: DispatchQueue.main)) { note in
            guard let missed = ConversationCommonSettingsChange.update(in: note, for: conversationId) else { return }
            onRepaint { $0?.adopting(missed) }
        }
        .deviceTranslationLayer(
            viewModel: viewModel,
            isEnabled: deviceTranslationEnabled,
            encryptionMode: encryptionMode
        )
    }
}
