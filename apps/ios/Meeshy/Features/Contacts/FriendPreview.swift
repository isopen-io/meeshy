import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'aperçu d'un ami au long press (vue Amis v2, B1–B2, #22468)
//
// Un appui long sur la ligne d'un ami ouvre son aperçu, et sous lui le menu de ce qu'on peut faire avec lui. L'aperçu
// ne dit que ce qui est servi : la mini-carte n'existe que s'il me partage sa position, chaque pastille (distance,
// déplacement, batterie, écoute) que si sa donnée est là. Une action n'est au menu que si son geste existe.

/// Une action du menu de l'aperçu, dans l'ordre du menu.
nonisolated enum FriendPreviewAction: String, CaseIterable, Sendable {
    case profile, write, call, circle
    case directions, whereAreYou, battery, withdrawPosition, rename
    case block
}

/// La loi du menu : trois groupes séparés d'un trait — le joindre, ce que notre lien ouvre, le bloquer.
nonisolated enum FriendPreviewActions {
    static let order: [[FriendPreviewAction]] = [
        [.profile, .write, .call, .circle],
        [.directions, .whereAreYou, .battery, .withdrawPosition, .rename],
        [.block]
    ]

    /// Les groupes à montrer, chacun dans son ordre ; un groupe vide n'existe pas.
    /// - Parameters:
    ///   - gestures: ce que l'hôte sait faire pour cette personne (appeler, renommer…).
    ///   - sharesPosition: elle me partage sa position en ce moment : « Itinéraire » a une destination.
    ///   - circle: mon cercle avec elle, tel que servi : « Tu as la charge ? » n'est offert qu'à un Sang, « Tu es où ? »
    ///     dès Ami (`location.temporary`, #23175).
    ///   - sentMine: ma position exacte est partie chez elle : « Retirer ma position » a un objet.
    static func groups(gestures: Set<FriendPreviewAction>, sharesPosition: Bool,
                       circle: RelationLevel?, sentMine: Bool = false) -> [[FriendPreviewAction]] {
        order
            .map { group in
                group.filter { offered($0, gestures: gestures, sharesPosition: sharesPosition, circle: circle, sentMine: sentMine) }
            }
            .filter { !$0.isEmpty }
    }

    static func offered(_ action: FriendPreviewAction, gestures: Set<FriendPreviewAction>, sharesPosition: Bool,
                        circle: RelationLevel?, sentMine: Bool = false) -> Bool {
        guard gestures.contains(action) else { return false }
        switch action {
        case .directions:
            return sharesPosition
        case .withdrawPosition:
            return sentMine
        case .whereAreYou:
            guard let circle else { return false }
            return circle >= RelationFeature.locationTemporary.minimumLevel
        case .battery:
            guard let circle else { return false }
            return circle >= RelationFeature.deviceBatteryPull.minimumLevel
        case .profile, .write, .call, .circle, .rename, .block:
            return true
        }
    }
}

/// Les mots et les glyphes du menu.
enum FriendPreviewCopy {
    static func title(_ action: FriendPreviewAction) -> String {
        switch action {
        case .profile: return String(localized: "friends.preview.profile", defaultValue: "Voir le profil", bundle: .main)
        case .write: return LocationMapCopy.write
        case .call: return LocationMapCopy.call
        case .circle: return String(localized: "friends.preview.circle", defaultValue: "Voir notre cercle", bundle: .main)
        case .directions: return LocationMapCopy.directions
        case .battery: return BatteryAskWording.action
        case .whereAreYou: return LocationAskWording.action
        case .withdrawPosition: return LocationKnownWording.withdraw
        case .rename: return String(localized: "contacts.list.rename", defaultValue: "Renommer", bundle: .main)
        case .block: return String(localized: "action.block", defaultValue: "Bloquer", bundle: .main)
        }
    }

    static func symbol(_ action: FriendPreviewAction) -> String {
        switch action {
        case .profile: return "person.crop.circle"
        case .write: return "bubble.left"
        case .call: return "phone"
        case .circle: return "person.2.circle"
        case .directions: return "location.north.fill"
        case .battery: return "battery.50"
        case .whereAreYou: return "location.magnifyingglass"
        case .withdrawPosition: return "location.slash"
        case .rename: return "pencil"
        case .block: return "hand.raised"
        }
    }

    static var blockTitle: String {
        String(localized: "conversation.info.block.title", defaultValue: "Bloquer cet utilisateur", bundle: .main)
    }

    static func blockMessage(name: String) -> String {
        String(format: String(localized: "conversation.info.block.message",
                              defaultValue: "Plus aucun message de %@ ; débloquable dans les réglages.", bundle: .main), name)
    }

    static var blockConfirm: String {
        String(localized: "conversation.info.block.confirm", defaultValue: "Bloquer", bundle: .main)
    }

    static var cancel: String {
        String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)
    }
}

// MARK: - Sa position, telle que servie

/// La position qu'un ami me partage, prise au magasin des positions : la même lecture que « Où il est » de sa fiche.
enum FriendPreviewPlace {
    /// Hors de tout acteur (#17042) : `.values` lit cette suite hors du fil principal.
    nonisolated static func position(of userId: String,
                                     in byUser: AnyPublisher<[String: SharedLocationEntry], Never>) -> AnyPublisher<SharedLocationEntry?, Never> {
        byUser
            .map { @Sendable all in all[userId] }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func position(of userId: String) -> AnyPublisher<SharedLocationEntry?, Never> {
        position(of: userId, in: SharedLocationsLiveHolder.live().$byUser.eraseToAnyPublisher())
    }

    /// L'épingle de la mini-carte et de l'itinéraire : la position TELLE QUE SERVIE, sous le nom où je le vois.
    static func pin(of friend: FriendRequestUser, entry: SharedLocationEntry) -> SharedLocationPin {
        let name = friend.shownName
        return SharedLocationPin(
            id: friend.id,
            latitude: entry.latitude,
            longitude: entry.longitude,
            radiusMeters: entry.radiusMeters,
            precision: entry.precision,
            name: name,
            initials: SharedLocationsMapViewModel.initials(of: name),
            presence: nil,
            deadline: entry.deadline,
            avatarURL: friend.avatar,
            circle: entry.circle,
            updatedAt: entry.updatedAt,
            motion: entry.motion,
            arrival: entry.arrival
        )
    }

    /// Ma position, telle que l'appareil la connaît déjà (jamais de demande d'autorisation ici).
    static func me() -> SharedLocationFix? {
        LocationMapOwnPosition.lastKnown()
    }

    /// Ma position, pour la distance de la fiche (`UnifiedMapPersonCardModel`).
    static func point(of fix: SharedLocationFix) -> UnifiedMapPoint {
        UnifiedMapPoint(latitude: fix.latitude, longitude: fix.longitude)
    }
}

// MARK: - La mini-carte (B1)

/// Ce que la mini-carte de l'aperçu cadre, en valeurs : sa position servie, et la mienne quand l'appareil la connaît
/// déjà — le trait entre nous relie alors les deux repères. Sans ma position, la carte ne cadre que la sienne.
enum FriendPreviewMapFrame {
    /// L'air autour des repères : son avatar (et l'orbite de ce qu'il écoute) et le mien tiennent dans la carte.
    static let margin: Double = 2.4

    static func spots(pin: SharedLocationPin, me: SharedLocationFix?) -> [LocationMapSpot] {
        let his: LocationMapSpot = (latitude: pin.latitude, longitude: pin.longitude, radiusMeters: pin.radiusMeters)
        guard let me else { return [his] }
        return [his, (latitude: me.latitude, longitude: me.longitude, radiusMeters: 0)]
    }

    static func region(pin: SharedLocationPin, me: SharedLocationFix?) -> LocationMapRegion? {
        LocationMapRegion.fitting(spots(pin: pin, me: me), margin: margin)
    }

    /// La carte se recadre quand l'une des deux positions bouge, jamais à chaque image.
    static func token(pin: SharedLocationPin, me: SharedLocationFix?) -> Int {
        var hasher = Hasher()
        hasher.combine(ProfileWhereMiniature.token(of: pin))
        if let me {
            hasher.combine((me.latitude * 10_000).rounded())
            hasher.combine((me.longitude * 10_000).rounded())
        }
        return hasher.finalize()
    }
}

/// La mini-carte de l'aperçu (B1) : son avatar en repère là où sa position est servie (ce qu'il écoute en orbite,
/// comme sur la carte), ma position quand l'appareil la connaît déjà, et le trait pointillé entre nous. Rien ne s'y
/// touche, et VoiceOver lit la distance dans les pastilles.
struct FriendPreviewMap: View {
    let pin: SharedLocationPin
    let me: SharedLocationFix?
    let height: CGFloat

    @State private var viewport: LocationMapViewport?

    var body: some View {
        let focus = FriendPreviewMapFrame.region(pin: pin, me: me).map {
            LocationMapFocus(region: $0, token: FriendPreviewMapFrame.token(pin: pin, me: me), animated: false)
        }
        return ZStack {
            LocationMapCanvas(focus: focus, onViewport: { viewport = $0 })
            if let viewport, let me {
                FriendPreviewLink(from: viewport.point(latitude: me.latitude, longitude: me.longitude),
                                  to: viewport.point(latitude: pin.latitude, longitude: pin.longitude))
            }
            LocationMapPinsLayer(viewport: viewport, pins: [pin], selectedId: pin.id, me: me)
        }
        .allowsHitTesting(false)
        .frame(height: height)
        .clipped()
        .accessibilityHidden(true)
    }
}

/// Le trait pointillé entre ma position et la sienne, à l'encre de la marque.
private struct FriendPreviewLink: View {
    let from: CGPoint
    let to: CGPoint

    var body: some View {
        Path { path in
            path.move(to: from)
            path.addLine(to: to)
        }
        .stroke(MeeshyColors.indigo600, style: StrokeStyle(lineWidth: 2.5, lineCap: .round, dash: [5, 5]))
    }
}

// MARK: - Ce que l'aperçu dit

/// Ce que l'aperçu dit d'un ami, en valeurs : « lieu · fraîcheur », puis les pastilles servies. Le cercle et la
/// batterie ne s'y écrivent pas (#24049) : l'avatar les porte, une seule fois, et les dit à VoiceOver.
struct FriendPreviewFacts: Equatable {
    /// « Bastille · il y a 2 min » ; `nil` sans position servie.
    let detail: String?
    /// « 1,2 km » quand sa position et la mienne sont connues ; sinon la distance d'un Sang, tant qu'elle vit.
    let distance: String?
    let motion: SharedLocationMotion?
    let listening: AvatarListening?

    var hasChips: Bool { distance != nil || motion != nil || listening != nil }

    static func make(circle: RelationLevel?, live: FriendLiveSignals, pin: SharedLocationPin?, place: String?,
                     me: UnifiedMapPoint?, now: Date, locale: Locale) -> FriendPreviewFacts {
        let level = AvatarCircleBadge.shownLevel(circle)
        let card = pin.map {
            UnifiedMapPersonCardModel.make(pin: $0, place: place, me: me, isOffline: false,
                                           served: UnifiedMapCardServed(battery: live.battery, listening: live.listening))
        }
        let bloodDistance = level == .blood
            ? BloodDistanceDisplay.visible(live.distance, at: now).map { BloodDistanceWording.figure($0.distance, locale: locale) }
            : nil
        return FriendPreviewFacts(
            detail: card.flatMap { UnifiedMapPeopleCopy.whereAndWhen($0, now: now) },
            distance: card.flatMap { UnifiedMapPeopleCopy.distance($0, locale: locale) } ?? bloodDistance,
            motion: card?.shownMotion(now: now),
            listening: live.listening
        )
    }
}

// MARK: - Le menu et son aperçu

/// Pose l'aperçu et son menu sur l'identité de la ligne d'un ami. « Bloquer » passe par la confirmation et le
/// chemin de blocage existants (`BlockActionCoordinator`, file hors ligne).
struct FriendPreviewMenu: ViewModifier {
    let friend: FriendRequestUser
    let moodEmoji: String?
    let presence: PresenceState
    let circle: RelationLevel?
    let flameDays: Int?
    let live: FriendLiveSignals
    let onOpen: () -> Void
    let onWrite: () -> Void
    let onRename: (() -> Void)?

    @State private var confirmsBlock = false
    /// L'itinéraire qui attend le choix de son app (#24049) ; une seule app confirmée ouvre aussitôt.
    @State private var directions: DirectionsRequest?

    func body(content: Content) -> some View {
        content
            .contextMenu {
                menu
            } preview: {
                FriendPreviewCard(friend: friend, moodEmoji: moodEmoji, presence: presence, circle: circle,
                                  flameDays: flameDays, live: live)
            }
            .alert(FriendPreviewCopy.blockTitle, isPresented: $confirmsBlock) {
                Button(FriendPreviewCopy.cancel, role: .cancel) {}
                Button(FriendPreviewCopy.blockConfirm, role: .destructive) { block() }
            } message: {
                Text(FriendPreviewCopy.blockMessage(name: friend.shownName))
            }
            .modifier(DirectionsRequestChooser(request: $directions))
    }

    @ViewBuilder
    private var menu: some View {
        let call = PersonMapReach.live.onCall(userId: friend.id, displayName: friend.shownName)
        let groups = FriendPreviewActions.groups(gestures: gestures(canCall: call != nil),
                                                 sharesPosition: live.position != nil, circle: circle,
                                                 sentMine: LocationAskCenter.live.hasSentMine(to: friend.id))
        ForEach(Array(groups.enumerated()), id: \.offset) { index, group in
            if index > 0 { Divider() }
            ForEach(group, id: \.self) { action in
                Button(role: action == .block || action == .withdrawPosition ? .destructive : nil) {
                    perform(action, call: call)
                } label: {
                    Label(FriendPreviewCopy.title(action), systemImage: FriendPreviewCopy.symbol(action))
                }
                .accessibilityIdentifier("friends.preview.\(action.rawValue)")
            }
        }
    }

    /// Ce que l'hôte sait faire : écrire, voir le profil, notre cercle, l'itinéraire, la batterie et le blocage
    /// partout ; appeler s'il y a quelqu'un à appeler ; renommer si l'hôte le sait faire.
    private func gestures(canCall: Bool) -> Set<FriendPreviewAction> {
        var gestures: Set<FriendPreviewAction> = [.profile, .write, .circle, .directions, .whereAreYou, .battery,
                                                  .withdrawPosition, .block]
        if canCall { gestures.insert(.call) }
        if onRename != nil { gestures.insert(.rename) }
        return gestures
    }

    private func perform(_ action: FriendPreviewAction, call: (() -> Void)?) {
        switch action {
        case .profile: onOpen()
        case .write: onWrite()
        case .call: call?()
        case .circle: OurCircleChipPresenter.present(userId: friend.id)
        case .directions:
            guard let entry = live.position else { return }
            let pin = FriendPreviewPlace.pin(of: friend, entry: entry)
            directions = DirectionsLauncher.shared.start(to: DirectionsDestination(pin: pin))
        case .battery: Task { await FriendPreviewBattery.ask(friend.id) }
        case .whereAreYou: Task { await LocationAskGestures.ask(friend.id) }
        case .withdrawPosition: Task { await LocationAskGestures.withdraw(friend.id) }
        case .rename: onRename?()
        case .block: confirmsBlock = true
        }
    }

    private func block() {
        let userId = friend.id
        Task {
            await BlockActionCoordinator.shared.block(userId: userId)
            HapticFeedback.success()
        }
    }
}

/// « Tu as la charge ? » depuis l'aperçu : la demande part, son issue se dit en toast.
enum FriendPreviewBattery {
    static func ask(_ userId: String, asker: BatteryAsking = BatteryAskCenter.live) async {
        let outcome = await asker.ask(userId: userId)
        if let notice = BatteryAskWording.notice(for: outcome) {
            FeedbackToastManager.shared.showError(notice)
        } else {
            FeedbackToastManager.shared.showSuccess(BatteryAskWording.requested)
        }
    }
}

/// L'aperçu : la mini-carte s'il me partage sa position, l'avatar (56) avec son cercle, ce qu'il écoute en orbite et sa
/// batterie, son nom et sa flamme, son @pseudo, « lieu · fraîcheur », puis les pastilles servies.
struct FriendPreviewCard: View {
    let friend: FriendRequestUser
    let moodEmoji: String?
    let presence: PresenceState
    let circle: RelationLevel?
    let flameDays: Int?
    let live: FriendLiveSignals

    @StateObject private var places = LocationPlaceNamer()
    /// Ma position, telle que l'appareil la connaît déjà : la distance « de moi » et le trait de la mini-carte.
    @State private var me: SharedLocationFix?
    @Environment(\.locale) private var locale

    static let width: CGFloat = 300
    static let avatarSize: CGFloat = 56
    /// La hauteur de la mini-carte de la maquette.
    static let mapHeight: CGFloat = 150

    private var theme: ThemeManager { ThemeManager.shared }
    private var tint: Color { LocationMapTint.color(for: circle) }

    private var pin: SharedLocationPin? {
        live.position.map { FriendPreviewPlace.pin(of: friend, entry: $0) }
    }

    /// L'écoute peinte en orbite : servie, et sur un avatar assez grand pour qu'elle se lise.
    private var orbit: AvatarListening? {
        guard let listening = live.listening,
              AvatarListeningOverlay.paints(userId: friend.id, avatarSize: Self.avatarSize) else { return nil }
        return listening
    }

    var body: some View {
        let pin = self.pin
        let facts = FriendPreviewFacts.make(circle: circle, live: live, pin: pin, place: pin.flatMap(places.name(for:)),
                                            me: me.map(FriendPreviewPlace.point(of:)), now: Date(), locale: locale)
        VStack(alignment: .leading, spacing: 0) {
            if let pin {
                FriendPreviewMap(pin: pin, me: me, height: Self.mapHeight)
            } else if let known = live.known {
                FriendPreviewKnownMap(pin: FriendPreviewKnownMap.pin(of: friend, known: known), me: me,
                                      height: Self.mapHeight)
            }
            VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                identity(facts)
                if facts.hasChips {
                    chips(facts)
                }
            }
            .padding(.horizontal, FriendRowLayout.leadingInset)
            .padding(.vertical, FriendRowLayout.verticalPadding(isListening: orbit != nil, avatarSize: Self.avatarSize))
        }
        .frame(width: Self.width)
        .background(theme.backgroundPrimary)
        .task(id: pin?.id) {
            me = FriendPreviewPlace.me()
            guard let pin else { return }
            await places.resolve([pin])
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("friends.preview.card")
    }

    private func identity(_ facts: FriendPreviewFacts) -> some View {
        let name = friend.shownName
        return HStack(spacing: FriendRowLayout.identityGap(avatarSize: Self.avatarSize)) {
            avatar(name: name)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                HStack(spacing: MeeshySpacing.xs) {
                    Text(verbatim: name)
                        .font(.headline)
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(1)
                    if let flameDays {
                        FriendFlamePill(days: flameDays).equatable()
                    }
                }
                Text(verbatim: "@\(friend.username)")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(theme.textMuted)
                    .lineLimit(1)
                if let detail = facts.detail {
                    Text(verbatim: detail)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(theme.textSecondary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 0)
        }
    }

    private func avatar(name: String) -> some View {
        MeeshyAvatar(
            name: name,
            context: .custom(Self.avatarSize),
            accentColor: DynamicColorGenerator.colorForName(name),
            avatarURL: friend.avatar,
            moodEmoji: moodEmoji,
            presenceState: presence,
            ring: friend.avatarRing,
            circleUserId: friend.id
        )
        .overlay {
            if let orbit {
                AvatarListeningOrbit(
                    listening: orbit, avatarSize: Self.avatarSize,
                    outerRadius: MeeshyAvatar.paintedOuterRadius(ring: friend.avatarRing, footprint: Self.avatarSize)
                )
                .accessibilityHidden(true)
            }
        }
        .overlay {
            if let battery = live.battery {
                BatteryGlyph(state: battery, layout: AvatarBadgeLayout(footprint: Self.avatarSize))
                    .equatable()
                    .avatarBadge(in: .topLeading, of: AvatarBadgeLayout(footprint: Self.avatarSize))
                    .allowsHitTesting(false)
            }
        }
    }

    /// Les pastilles servies, et elles seules : distance et déplacement — teintées du cercle —, puis l'écoute, seule
    /// en contour (maquette). La batterie n'en est plus : la capsule de l'avatar la montre, une seule fois.
    private func chips(_ facts: FriendPreviewFacts) -> some View {
        FlowLayout(itemSpacing: MeeshySpacing.sm, lineSpacing: MeeshySpacing.sm) {
            if let distance = facts.distance {
                MeeshyBadge(.label(distance), leading: .systemImage(BloodDistanceWording.iconName),
                            surface: .tonal, tint: tint, size: .s28)
            }
            if let motion = facts.motion, let symbol = LocationMotionGlyph.symbol(for: motion) {
                MeeshyBadge(.label(LocationMotionGlyph.label(for: motion)), leading: .systemImage(symbol),
                            surface: .tonal, tint: tint, size: .s28)
            }
            if let listening = facts.listening {
                MeeshyBadge(.label("\(listening.glyph) \(listening.text)"), surface: .outline, tint: tint, size: .s28,
                            label: listening.spoken)
            }
        }
    }
}
