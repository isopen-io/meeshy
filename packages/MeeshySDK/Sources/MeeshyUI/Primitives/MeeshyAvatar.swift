import SwiftUI
import MeeshySDK

// MARK: - Avatar Context

public enum AvatarContext: Sendable {
    // Stories
    case storyTray              // 88pt (doubled 2026-05-27 — story trail = primary CTA)
    case storyTrayCompact       // 36pt (pinned mini-trail revealed in the collapsed header)
    case storyViewer            // 44pt
    case storyViewerRow         // 44pt — a user row in the "who viewed" list (mood + presence, no redundant story ring)

    // Feed
    case feedComposer           // 36pt
    case postAuthor             // 44pt
    case postComment            // 28pt
    case postReaction           // 20pt

    // Messages
    case messageBubble          // 32pt
    case typingIndicator        // 24pt

    // Conversation
    case conversationList       // 52pt
    case conversationHeaderCollapsed  // 44pt
    case conversationHeaderExpanded   // 44pt
    case conversationHeaderStacked    // 28pt
    case recentParticipant      // 20pt

    // Profile
    case profileBanner          // 90pt
    case profileEdit            // 80pt
    case profileSheet           // 80pt

    // Listings
    case userListItem           // 44pt

    // Notifications
    case notification           // 44pt

    // Custom
    case custom(CGFloat)

    public var size: CGFloat {
        switch self {
        case .storyTray: return 88  // doubled 2026-05-27 (user request — trail = primary CTA)
        // 44 → 36 le 2026-08-22 : dans la barre repliée (60 pt), un anneau de
        // 44 plus son halo faisait 50 pt de contenu — le sticker de section,
        // opaque et épinglé juste sous la barre, en rognait le bas. Retour
        // produit : « le trail a des cercles coupés, il faut réduire la taille
        // des cercles ». 36 + anneau = 42, la barre respire.
        case .storyTrayCompact:
            return 36
        case .storyViewer, .storyViewerRow, .conversationHeaderCollapsed,
             .conversationHeaderExpanded, .postAuthor, .userListItem, .notification:
            return 44
        case .conversationList: return 52
        case .messageBubble: return 32
        case .feedComposer: return 36
        case .postComment, .conversationHeaderStacked: return 28
        case .typingIndicator: return 24
        case .postReaction, .recentParticipant: return 20
        case .profileBanner: return 90
        case .profileEdit, .profileSheet: return 80
        case .custom(let v): return v
        }
    }

    /// L'auteur d'un commentaire porte son anneau et son humeur comme partout
    /// ailleurs (#24936) ; l'anneau y reste fixe (`animatesStoryRing`).
    public var showsStoryRing: Bool {
        switch self {
        case .storyViewer, .storyViewerRow, .postReaction, .typingIndicator, .profileEdit:
            return false
        default: return true
        }
    }

    public var showsMoodBadge: Bool {
        switch self {
        case .storyViewer, .postReaction, .typingIndicator,
             .profileEdit, .userListItem, .notification:
            return false
        default: return true
        }
    }

    public var isTappable: Bool {
        switch self {
        case .postReaction, .typingIndicator:
            return false
        default: return true
        }
    }

    public var defaultPulse: Bool {
        switch self {
        case .messageBubble, .conversationHeaderCollapsed, .conversationHeaderExpanded,
             .profileBanner, .profileSheet, .custom:
            return true
        default: return false
        }
    }

    /// Si vrai, l'anneau "story unread" tourne en continu (linear repeatForever).
    /// Faux pour les contextes list/feed où 30+ avatars visibles simultanément
    /// rendraient le scroll saccadé : on garde le dégradé statique (toujours
    /// reconnaissable comme story non lue) sans animation GPU continue.
    public var animatesStoryRing: Bool {
        switch self {
        case .storyTray, .storyTrayCompact, .storyViewer, .feedComposer, .postAuthor,
             .profileBanner, .profileSheet, .profileEdit,
             .conversationHeaderExpanded:
            return true
        default: return false
        }
    }

    /// Si vrai, le badge mood pulse en continu (spring repeatForever).
    /// Idem : exclu des contextes list pour éviter N animations simultanées
    /// pendant le scroll.
    /// Contextes où le badge de mood « respire » (`repeatForever`). Les
    /// contextes de LISTE et d'EN-TÊTE de conversation en sont sortis le
    /// `.conversationHeaderCollapsed` est aussi l'avatar de la
    /// rangée plate Lentille — un ressort infini PAR RANGÉE pendant tout le
    /// défilement (précédent « hog device 2026-07-03 », plus bas), pour une
    /// animation qui n'informe de rien (directive user : moins d'animations
    /// inutiles).
    public var animatesMoodBadge: Bool {
        switch self {
        case .storyTray, .storyTrayCompact, .feedComposer, .postAuthor,
             .profileBanner, .profileSheet:
            return true
        default: return false
        }
    }

    public var shadowRadius: CGFloat {
        switch self {
        // `.conversationList` est PORTÉ PAR UNE LISTE, et une ombre portée
        // sur un cercle force une passe hors écran PAR RANGÉE : sur un fil de
        // conversations qui défile, c'est une composition supplémentaire par
        // avatar visible, à chaque image. Les autres contextes de liste
        // (`.postReaction`, `.typingIndicator`, `.recentParticipant`) étaient
        // déjà à zéro ; celui-ci tombait dans `default` et payait le plus gros
        // rayon de la table (8) — pas par décision de design, par omission.
        case .postReaction, .typingIndicator, .recentParticipant, .conversationList: return 0
        case .postComment: return 2
        case .messageBubble, .storyViewer, .storyViewerRow, .feedComposer, .userListItem, .notification,
             .conversationHeaderStacked: return 4
        case .profileBanner: return 12
        default: return 8
        }
    }

    public var shadowY: CGFloat {
        switch self {
        // Un décalage sans rayon ne dessine rien : les deux tables se tiennent
        // par les mêmes cas, sans quoi `.conversationList` garderait un `y`
        // pour une ombre qui n'existe plus.
        case .postReaction, .typingIndicator, .recentParticipant, .conversationList: return 0
        case .postComment: return 1
        case .messageBubble, .conversationHeaderStacked: return 2
        default: return 4
        }
    }

    public var ringSize: CGFloat { size + 6 }
    public var initialFont: CGFloat { size * 0.38 }
    public var ringWidth: CGFloat {
        switch self {
        case .storyTray: return 0.7
        // Compact pinned trail (44pt) — keep the thin story aesthetic but a
        // touch crisper so the ring stays readable at half the trail size.
        case .storyTrayCompact: return 1.5
        default: return size <= 32 ? 1.5 : 2.5
        }
    }
    /// La loi des badges (`AvatarAdornments`) projetée sur l'EMPREINTE de ce contexte : tout ce que l'avatar porte
    /// y lit sa taille et sa place, aucun contexte ne garde de cote à lui (#22622).
    public var badgeLayout: AvatarBadgeLayout { AvatarBadgeLayout(footprint: size) }
    /// Le côté de la pastille d'humeur — et de sa jumelle « + » sur la tuile de soi du rail de stories.
    public var badgeSize: CGFloat { badgeLayout.moodSide }
    public var onlineDotSize: CGFloat { badgeLayout.presenceDiameter() }
}

// MARK: - Story Ring State

/// `nonisolated` : la conformance Equatable doit rester utilisable depuis
/// les `==` nonisolated des leaf views Equatable (FeedPostCard…) — sous
/// SWIFT_DEFAULT_ACTOR_ISOLATION=MainActor, la conformance synthétisée
/// serait sinon MainActor-isolée.
nonisolated public enum StoryRingState: Equatable, Sendable {
    case none, unread, read
}

// MARK: - Avatar Kind

public enum AvatarKind: Sendable {
    case user
    case entity
}

// MARK: - Avatar Context Menu Item

public struct AvatarContextMenuItem: Identifiable {
    /// Stable identity derived from label+icon so SwiftUI can diff items
    /// across re-evaluations instead of tearing down / recreating them.
    /// Using UUID() caused identity churn → use-after-free when the
    /// AttributeGraph held stale closure references during view transitions.
    public let id: String
    public let label: String
    public let icon: String
    public var role: ButtonRole? = nil
    public let action: () -> Void

    public init(label: String, icon: String, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.id = "\(label)_\(icon)"
        self.label = label; self.icon = icon; self.role = role; self.action = action
    }
}

// MARK: - MeeshyAvatar

public struct MeeshyAvatar: View {
    public let name: String
    public let context: AvatarContext
    public var accentColor: String = ""
    public var secondaryColor: String? = nil
    public var avatarURL: String? = nil
    public var thumbHash: String? = nil
    public var storyState: StoryRingState = .none
    public var moodEmoji: String? = nil
    /// Présence de l'avatar. `nil` = aucune donnée (pas de dot). `.offline`
    /// (hors ligne > 30min) ne rend PAS de dot non plus — seuls online/recent
    /// (vert) et away (orange) affichent une pastille.
    public var presenceState: PresenceState? = nil
    /// Le pair a l'écran de CETTE conversation ouvert (#8892) : point à la
    /// couleur primaire, même quand `presenceState` est masqué ; `.active`
    /// quand il y regarde, écoute ou agit (#9061) — le point pulse.
    public var isHere: ConversationHere = .absent
    /// Le contour d'avatar ÉQUIPÉ, tel que la passerelle le sert avec la
    /// personne (`profileDecor.avatarRing`, #10945) — la RÉFÉRENCE, que
    /// l'avatar résout lui-même par le catalogue (#10946). `nil` ⇒ aucun contour.
    public let ring: ServedProfileDecorItem?
    /// La personne dont la pastille de cercle se peint en bas à gauche (#20178), lue dans `avatarCircleLevels` ;
    /// `nil` : aucune pastille.
    public let circleUserId: String?
    /// La personne que montre l'avatar (#24911) : connue, son appui long suit la loi `AvatarPersonMenuLaw` — stories,
    /// photo, profil, écrire — et son toucher ouvre la story non vue partout où l'anneau est dessiné ; `nil` : seul
    /// ce que l'hôte confie s'offre.
    public let personId: String?
    public var onTap: (() -> Void)? = nil
    public var onViewProfile: (() -> Void)? = nil
    public var onViewStory: (() -> Void)? = nil
    public var onMoodTap: ((CGPoint) -> Void)? = nil
    public var onOnlineTap: (() -> Void)? = nil
    public var contextMenuItems: [AvatarContextMenuItem]? = nil
    public var enablePulse: Bool = true
    public var kind: AvatarKind = .user
    /// `false` : le contour sans ses films illustrés, l'anneau fixe seul — la SEULE surface qui le
    /// retire est la bulle de frappe (#16114) ; partout ailleurs, le décor s'affiche entier.
    public private(set) var ringShowsDecor: Bool = true

    // Primary init (AvatarContext)
    public init(name: String, context: AvatarContext, kind: AvatarKind = .user, accentColor: String = "",
                secondaryColor: String? = nil, avatarURL: String? = nil, thumbHash: String? = nil,
                storyState: StoryRingState = .none, moodEmoji: String? = nil,
                presenceState: PresenceState? = nil, isHere: ConversationHere = .absent,
                ring: ServedProfileDecorItem? = nil, circleUserId: String? = nil, personId: String? = nil,
                enablePulse: Bool? = nil,
                isDark: Bool = ThemeManager.shared.mode.isDark,
                onTap: (() -> Void)? = nil, onViewProfile: (() -> Void)? = nil,
                onViewStory: (() -> Void)? = nil, onMoodTap: ((CGPoint) -> Void)? = nil,
                onOnlineTap: (() -> Void)? = nil, contextMenuItems: [AvatarContextMenuItem]? = nil) {
        self.name = name; self.context = context; self.kind = kind; self.accentColor = accentColor
        self.secondaryColor = secondaryColor; self.avatarURL = avatarURL; self.thumbHash = thumbHash
        self.storyState = storyState; self.moodEmoji = moodEmoji; self.presenceState = presenceState
        self.isHere = isHere
        self.ring = ring
        self.circleUserId = circleUserId
        self.personId = personId
        self.ringDesign = kind == .user ? ProfileDecorResolver.ring(ring) : nil
        self.enablePulse = enablePulse ?? context.defaultPulse; self.isDark = isDark
        self.onTap = onTap; self.onViewProfile = onViewProfile; self.onViewStory = onViewStory
        self.onMoodTap = onMoodTap; self.onOnlineTap = onOnlineTap; self.contextMenuItems = contextMenuItems
        // Memoized once from the immutable inputs (name/accentColor/secondaryColor).
        // Previously computed vars: `colorForName` (DJB2 hash) and the initials
        // split re-ran on every body access — once per shadow/fill/ring/secondary
        // read, and again on every story-ring rotation tick. Computing here keeps
        // every subsequent render allocation- and hash-free.
        let accent = accentColor.isEmpty ? DynamicColorGenerator.colorForName(name) : accentColor
        self.resolvedAccent = accent
        self.initials = Self.makeInitials(from: name)
    }

    @State private var tapScale: CGFloat = 1.0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }
    @Environment(\.avatarCircleLevels) private var circleLevels
    /// Toucher la pastille de cercle ouvre le lien avec la personne (« Notre cercle »), quand l'app le sait.
    @Environment(\.avatarCircleTap) private var circleTap
    /// Ce que l'écran montre déjà de la personne, et ce que l'app sait ouvrir pour elle (#24911).
    @Environment(\.avatarPersonScene) private var personScene
    @Environment(\.avatarPersonDoors) private var personDoors
    /// Le point a changé depuis l'apparition de l'avatar : seul un VRAI
    /// changement fait onduler « ici » — une liste qui s'affiche ne pulse pas.
    @State private var presenceChanged = false

    /// Le point sortant DIMINUE ; l'entrant apparaît en REBONDISSANT, un temps
    /// après, pour qu'on voie l'un céder la place à l'autre (#9047).
    private var presenceTransition: AnyTransition {
        guard !reduceMotion else { return .opacity }
        return .asymmetric(
            insertion: AnyTransition.scale(scale: 0.2).combined(with: .opacity)
                .animation(MeeshyMotion.animation(.morph, reduce: false)?.delay(0.12)),
            removal: AnyTransition.scale(scale: 0.1).combined(with: .opacity)
                .animation(.easeIn(duration: 0.18))
        )
    }
    private let isDark: Bool
    private let resolvedAccent: String
    private let initials: String
    /// Le dessin du contour, résolu UNE fois à l'init (le catalogue embarqué
    /// est en mémoire) : le défilement d'une liste ne relit rien.
    let ringDesign: AvatarRingDesign?
    /// Le contour d'un pack NON embarqué dont le contrat est arrivé après l'init (#16264).
    @State private var servedRing: ServedAvatarRing?
    private var theme: ThemeManager { ThemeManager.shared }

    private var effectiveStoryState: StoryRingState {
        guard kind == .user else { return .none }
        return context.showsStoryRing ? storyState : .none
    }

    private var effectiveMoodEmoji: String? {
        guard kind == .user else { return nil }
        return context.showsMoodBadge ? moodEmoji : nil
    }

    /// Le contour réellement peint : l'embarqué, sinon celui d'un pack arrivé après l'init.
    private var shownRing: AvatarRingDesign? { ringDesign ?? servedRing?.design(for: ring) }

    /// Taille et place des badges : la loi sur l'empreinte, hors de ce que le contour peint.
    private var badgeLayout: AvatarBadgeLayout {
        AvatarBadgeLayout(
            footprint: context.size,
            outerRadius: AvatarBadgeLayout.decoratedOuterRadius(ring: shownRing, footprint: context.size)
        )
    }

    /// La présence SERVIE se peint dans TOUS les contextes (#10955) : aucun
    /// contexte ne la retire plus — absente ou hors ligne ⇒ aucun point.
    var shownPresence: AvatarPresenceDot? {
        guard kind == .user else { return nil }
        // Offline (>30min) : aucun dot. Le gris reste défini dans
        // PresenceState.dotColor pour les affichages labellisés, pas ici.
        // « Ici » (#8892) prime et se rend même sans présence servie.
        return AvatarPresenceDot.resolve(presence: presenceState, isHere: isHere.isHere)
    }

    /// VoiceOver : le nom, son humeur (#10528), et « dans la conversation »
    /// quand le pair y est.
    private var accessibilityName: String {
        Self.spokenName(name: name, moodEmoji: effectiveMoodEmoji, isHere: shownPresence == .here, circle: servedCircle)
    }

    /// Le cercle de la personne, servi par l'app : aucun pour une entité. Sur un avatar trop petit pour que la
    /// pastille se lise (seuil de la loi), il ne se DESSINE pas mais se DIT toujours.
    private var servedCircle: RelationLevel? {
        guard kind == .user else { return nil }
        return circleLevels.level(for: circleUserId)
    }

    /// La pastille se touche quand l'app sait ouvrir le lien : sa zone touchable est un disque borné à son coin de
    /// l'avatar (`AvatarCircleBadge.touchSide`), sans changer son dessin. Son geste passe avant celui de l'avatar DANS
    /// ce disque seulement : la photo, la story ou la fiche restent au reste de l'avatar.
    @ViewBuilder
    private var circleBadge: some View {
        let layout = badgeLayout
        if let level = servedCircle, layout.drawsCircle {
            let badge = AvatarCircleBadgeView(level: level, layout: layout, ringColor: theme.backgroundPrimary)
                .equatable()
            if let circleTap, let userId = circleUserId,
               AvatarCircleBadge.isTappable(hasAction: true, userId: userId) {
                let touchSide = AvatarCircleBadge.touchSide(layout: layout)
                badge
                    .frame(width: touchSide, height: touchSide)
                    .contentShape(Circle())
                    .padding(-(touchSide - layout.circleDiameter) / 2)
                    .onTapGesture {
                        circleTap.open(userId, level)
                    }
                    .avatarBadge(centeredAt: layout.circleCenter, footprint: layout.footprint)
                    .accessibilityHidden(true)
                    .accessibilityIdentifier("avatar.circleBadge")
            } else {
                badge
                    .avatarBadge(centeredAt: layout.circleCenter, footprint: layout.footprint)
                    .allowsHitTesting(false)
            }
        }
    }

    /// L'action VoiceOver de la pastille : « Voir notre cercle », seulement quand elle s'ouvre.
    @ViewBuilder
    private var circleAction: some View {
        if let circleTap, let level = servedCircle, let userId = circleUserId,
           AvatarCircleBadge.isTappable(hasAction: true, userId: userId) {
            Button(AvatarCircleBadge.openLabel) { circleTap.open(userId, level) }
        }
    }

    /// La pastille d'humeur masque le point et n'est lue par personne : sans
    /// ce libellé, l'humeur n'existait que pour l'œil.
    public static func spokenName(name: String, moodEmoji: String?, isHere: Bool, circle: RelationLevel? = nil) -> String {
        let mood = moodEmoji.flatMap { emoji -> String? in
            guard !emoji.isEmpty else { return nil }
            return String(localized: "avatar.a11y.mood", defaultValue: "humeur \(emoji)", bundle: .module)
        }
        let here = isHere ? AvatarPresenceDot.here.localizedLabel : nil
        let shownCircle = AvatarCircleBadge.shownLevel(circle).map(AvatarCircleBadge.spoken)
        return ([name] + [shownCircle, mood, here].compactMap { $0 }).joined(separator: ", ")
    }

    private var personGestures: AvatarPersonGestures {
        AvatarPersonGestures(personId: kind == .user ? personId : nil, name: name, accentHex: resolvedAccent,
                             avatarURL: avatarURL, storyState: storyState,
                             drawnRing: effectiveStoryState, scene: personScene, doors: personDoors,
                             onViewStory: onViewStory, onViewProfile: onViewProfile)
    }

    private func hasTapHandler(tapStory: (() -> Void)?) -> Bool {
        context.isTappable && (onTap != nil || onViewProfile != nil || onViewStory != nil || tapStory != nil)
    }

    /// La déduplication ci-dessous compare des LIBELLÉS RENDUS. Un même geste
    /// logique doit donc porter UNE seule clé, dans UN seul bundle : deux clés
    /// (ou deux bundles) pour « Voir le profil » rendent deux chaînes qui ne
    /// coïncident plus dans les six autres langues, et le menu affiche l'entrée
    /// en double. Les hôtes qui passent un item « profil » custom réutilisent
    /// donc `avatar.menu.view_profile` de `Bundle.module`.
    ///
    /// Hôtes concernés (passent à la fois `onViewProfile` ET un `contextMenuItems`
    /// custom « profil ») — la dédup n'a d'effet que si les DEUX clés rendent la
    /// même chaîne dans les sept langues : `PostDetailView.swift` (~1259/1261),
    /// `FeedPostCard.swift` (~731/734 et ~1345/1347), `FeedCommentsSheet.swift`
    /// (~1389/1391 et ~2261/2262), `StoryViewerView+Sidebar.swift` (~972/975).
    ///
    /// Quand l'avatar connaît sa personne, la loi (#24911) possède ses quatre mots : une entrée de l'hôte qui en porte
    /// un ne s'ajoute jamais, même quand la loi l'a retirée (« Voir le profil » sur sa fiche).
    private func effectiveContextMenuItems(_ gestures: AvatarPersonGestures) -> [AvatarContextMenuItem] {
        let base = gestures.knowsPerson ? gestures.menuItems : hostItems
        let reserved = gestures.knowsPerson ? Set(AvatarPersonDoor.allCases.map(\.label)) : []
        let extra = (contextMenuItems ?? []).reduce(into: [AvatarContextMenuItem]()) { kept, item in
            guard !reserved.contains(item.label),
                  !(base + kept).contains(where: { $0.label == item.label }) else { return }
            kept.append(item)
        }
        return base + extra
    }

    /// Sans personne connue, l'avatar n'offre que ce que son hôte lui confie : le profil, puis la story.
    private var hostItems: [AvatarContextMenuItem] {
        var items: [AvatarContextMenuItem] = []
        if let onViewProfile {
            items.append(.init(
                label: String(localized: "avatar.menu.view_profile", defaultValue: "Voir le profil", bundle: .module),
                icon: "person.fill",
                action: onViewProfile
            ))
        }
        if let onViewStory, kind == .user, storyState != .none {
            items.append(.init(
                label: String(localized: "avatar.menu.view_story", defaultValue: "Voir la story", bundle: .module),
                icon: "play.circle.fill",
                action: onViewStory
            ))
        }
        return items
    }

    private func hasContextMenu(resolvedItems: [AvatarContextMenuItem]) -> Bool {
        context.isTappable && !resolvedItems.isEmpty
    }

    private func performTap(tapStory: (() -> Void)?) {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { tapScale = 0.9 }
        if let tapStory { tapStory(); return }
        if let onTap { onTap(); return }
        if let onViewProfile { onViewProfile(); return }
    }

    // MARK: - Body

    public var body: some View {
        // Eagerly resolve the menu items ONCE per body evaluation so the
        // contextMenu closure captures a single, stable array. Previously
        // the computed property was called lazily inside the closure,
        // creating a new array (with new closures) on each SwiftUI
        // attribute-graph pass — the old closures could be deallocated
        // while the graph still referenced them (EXC_BAD_ACCESS).
        let gestures = personGestures
        let tapStory = gestures.tapStory
        let resolvedMenuItems = effectiveContextMenuItems(gestures)
        let showContextMenu = hasContextMenu(resolvedItems: resolvedMenuItems)

        // LE CADRE ÉQUIPÉ (#10946) — à la taille normalisée de `avatarRing` (#19988) :
        // la mise en page ne bouge pas, le cadre se peint autour, l'anneau de story reste
        // concentrique dans son trou (#10714). LES BADGES se posent HORS du cadre, jamais sur
        // lui (#20532), à la taille que la loi donne à l'EMPREINTE (#22622) : `badgeLayout`.
        let visual = ZStack {
            storyRing
            avatarBody
        }
        .avatarRing(
            shownRing,
            avatarSize: context.size,
            storyRingSize: effectiveStoryState == .none ? nil : context.ringSize,
            decor: ringShowsDecor
        )
        .overlay { presenceBadge }
        .overlay { circleBadge }
        .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: shownPresence?.transitionKey)
        .adaptiveOnChange(of: shownPresence?.transitionKey) { _, _ in presenceChanged = true }
        .scaleEffect(tapScale)
        .settling($tapScale, to: 1.0, after: .milliseconds(100), animation: MeeshyMotion.animation(.morph, reduce: reduceMotion))

        let tappable = Group {
            if hasTapHandler(tapStory: tapStory) {
                visual
                    .contentShape(Circle())
                    .onTapGesture { performTap(tapStory: tapStory) }
                    .accessibilityAddTraits(.isButton)
                    .accessibilityAction { performTap(tapStory: tapStory) }
            } else { visual }
        }

        let loaded = Group {
            if let src = pendingRingContract {
                tappable.task(id: src) { await loadServedRing(src) }
            } else { tappable }
        }

        if showContextMenu {
            loaded
                .contextMenu {
                    ForEach(resolvedMenuItems) { item in
                        Button(role: item.role) {
                            item.action()
                        } label: {
                            Label(item.label, systemImage: item.icon)
                        }
                    }
                }
                .accessibilityLabel(accessibilityName)
                .accessibilityActions {
                    presenceAction
                    circleAction
                }
        } else {
            loaded
                .accessibilityLabel(accessibilityName)
                .accessibilityActions {
                    presenceAction
                    circleAction
                }
        }
    }

    /// Le contrat du contour équipé que l'appareil n'a pas encore : seul l'avatar qui en a besoin
    /// se charge, une fois ; tous les autres ne portent aucune tâche.
    private var pendingRingContract: String? {
        guard kind == .user, shownRing == nil,
              let ring, ring.origin != .builtin else { return nil }
        return ring.contract
    }

    private func loadServedRing(_ src: String) async {
        guard await ServedAppearanceStore.shared.load(src: src) != nil, !Task.isCancelled,
              let ring, let design = ProfileDecorResolver.ring(ring) else { return }
        servedRing = ServedAvatarRing(item: ring, design: design)
    }

    @ViewBuilder
    private var presenceBadge: some View {
        let layout = badgeLayout
        if let emoji = effectiveMoodEmoji, !emoji.isEmpty {
            // Le mood vit les transitions du point (#9065) : il grossit en
            // ressort à l'arrivée « ici » avec son gros pulse, se rétracte
            // au départ puis revient cerné de vert.
            moodBadge(emoji: emoji, layout: layout)
                .overlay {
                    if shownPresence == .here && presenceChanged && !reduceMotion {
                        PresenceArrivalRipple(color: PresenceStyle.hereDotColor, diameter: layout.moodSide)
                    }
                }
                .id("mood.\(shownPresence?.transitionKey ?? "none")")
                .transition(presenceTransition)
                .avatarBadge(centeredAt: layout.moodCenter, footprint: layout.footprint)
        } else if let presence = shownPresence {
            let diameter = layout.presenceDiameter(here: presence == .here)
            onlineDot(for: presence, diameter: diameter, rim: layout.rim)
                .overlay {
                    if presence == .here, !reduceMotion, let wave = PresenceHereWave.for(isHere) {
                        PresenceHereWaveView(color: presence.color, diameter: diameter, wave: wave)
                            .id(wave.duration)
                    }
                    if presence.arrivesWithRipple && presenceChanged && !reduceMotion {
                        PresenceArrivalRipple(color: presence.color, diameter: diameter)
                    }
                }
                .id(presence.transitionKey)
                .transition(presenceTransition)
                .avatarBadge(centeredAt: layout.presenceCenter, footprint: layout.footprint)
        }
    }

    /// Le rayon de ce que le contour équipé d'une personne peint autour de son avatar, `nil` sans contour embarqué :
    /// ce dont l'orbite « en écoute » et tout badge posé par l'hôte s'écartent (`AvatarBadgeLayout`, `outerRadius`).
    public static func paintedOuterRadius(ring: ServedProfileDecorItem?, footprint: CGFloat) -> CGFloat? {
        AvatarBadgeLayout.decoratedOuterRadius(ring: ProfileDecorResolver.ring(ring), footprint: footprint)
    }

    /// Retire les films illustrés du contour : l'anneau fixe seul (#16114, la bulle de frappe).
    public func ringWithoutDecor() -> MeeshyAvatar {
        var copy = self
        copy.ringShowsDecor = false
        return copy
    }

    // MARK: - Avatar Body

    @ViewBuilder
    private var avatarBody: some View {
        if let url = avatarURL, !url.isEmpty {
            CachedAvatarImage(urlString: url, thumbHash: thumbHash, name: name, size: context.size, accentColor: resolvedAccent, secondaryColor: secondaryColor)
                .shadow(color: Color(hex: resolvedAccent).opacity(0.4), radius: context.shadowRadius, y: context.shadowY)
        } else {
            AvatarInitialsFace(
                initials: initials, accent: resolvedAccent, secondary: secondaryColor,
                size: context.size, fontSize: context.initialFont
            )
            .shadow(color: Color(hex: resolvedAccent).opacity(0.4), radius: context.shadowRadius, y: context.shadowY)
        }
    }

    // MARK: - Story Ring

    @ViewBuilder
    private var storyRing: some View {
        switch effectiveStoryState {
        case .unread:
            // Unread-story affordance: solid brand-primary ring at double the
            // resting width. Replaces the former
            // Instagram-style multi-colour rotating gradient.
            Circle()
                .stroke(MeeshyColors.brandPrimary, lineWidth: context.ringWidth * 2)
                .frame(width: context.ringSize, height: context.ringSize)
        case .read:
            Circle()
                .stroke(Color(hex: resolvedAccent).opacity(MeeshyOpacity.medium), lineWidth: context.ringWidth)
                .frame(width: context.ringSize, height: context.ringSize)
        case .none:
            EmptyView()
        }
    }

    /// Délégué à l'atome partagé `MeeshyMoodBadge` : le glyphe, le ressort
    /// `repeatForever` et sa garde anti-double-animation y vivent une seule
    /// fois — et, depuis l'extraction, derrière le portillon Reduce Motion
    /// que cette écriture-ci n'a jamais consulté.
    ///
    /// L'amplitude du pulse suit ce que fait le pair (#9065) — UNE branche :
    /// changer d'amplitude ne doit pas recréer le badge, qui rejouerait son
    /// arrivée.
    private func moodBadge(emoji: String, layout: AvatarBadgeLayout) -> some View {
        MeeshyMoodBadge(
            emoji: emoji,
            layout: layout,
            animates: context.animatesMoodBadge,
            outline: shownPresence?.moodOutline,
            hushed: isHere.isFocused,
            onTap: onMoodTap
        )
        .ifTrue(enablePulse) { $0.pulse(intensity: Self.moodPulseIntensity(isHere)) }
    }

    /// L'échelle du point, portée par le mood (#9065) : imperceptible en plein
    /// écran, habituelle au repos, à peine plus ample à l'activité.
    public nonisolated static func moodPulseIntensity(_ here: ConversationHere) -> CGFloat {
        switch here {
        case .focused: return MeeshyMoodBadge.hushedScale - 1
        case .active: return 0.16
        case .here, .absent: return 0.12
        }
    }

    @ViewBuilder
    private var presenceAction: some View {
        if let onOnlineTap {
            Button(String(localized: "avatar.presence.details.a11y", bundle: .module)) { onOnlineTap() }
        }
    }

    @ViewBuilder
    private func onlineDot(for presence: AvatarPresenceDot, diameter: CGFloat, rim: CGFloat) -> some View {
        // Couleur via le mapping central AvatarPresenceDot.color (PresenceStyle) :
        // primaire « ici », vert online/recent, orange away, gris idle.
        let dot = Circle()
            .fill(presence.color)
            .frame(width: diameter, height: diameter)
            .avatarBadgeRim(theme.backgroundPrimary, width: rim)
            .onTapGesture {
                onOnlineTap?()
            }
            // Sans action de présence, le point ne prend pas le doigt : le toucher revient à l'avatar (#21707).
            .allowsHitTesting(onOnlineTap != nil)
            .accessibilityHidden(true)

        // Pulse actif uniquement quand en ligne ET story ring visible ET enablePulse
        if enablePulse && presence.pulses && effectiveStoryState != .none {
            dot.pulse(intensity: 0.12)
        } else {
            dot
        }
    }

    // MARK: - Helpers

    /// Pure initials derivation (first letter of up to two words, uppercased,
    /// falling back to the first character). `nonisolated` so it is reachable
    /// from the `nonisolated`-friendly path and unit-testable off the MainActor.
    /// Les initiales qu'un avatar sans image affiche — pour les surfaces qui
    /// montrent une identité sans monter d'avatar (pastille d'un bouton).
    public nonisolated static func initials(for name: String) -> String {
        makeInitials(from: name)
    }

    /// La règle vit dans `NameInitials` (seules les LETTRES comptent, #8143).
    nonisolated static func makeInitials(from name: String) -> String {
        NameInitials.of(name)
    }

}
