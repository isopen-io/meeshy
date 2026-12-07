import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'aperçu d'un ami au long press (vue Amis v2, B1–B2, #22468 ; v3, K1–K5, #22739)
//
// Un appui long sur la ligne d'un ami ouvre son aperçu, et sous lui le menu de ce qu'on peut faire avec lui. L'aperçu
// ne dit que ce qui est servi : la mini-carte n'existe que s'il me partage sa position, chaque pastille (distance,
// déplacement, batterie, écoute) que si sa donnée est là. Une action n'est au menu que si son geste existe.
//
// v3 : l'aperçu se pose sur la LIGNE ENTIÈRE (K1) — où que le doigt se pose, la carte s'ouvre avec son menu —, son
// en-tête est la bannière de la personne quand elle est servie (K2), et il porte son bloc Jeu (K3,
// `FriendPreviewDress.swift`). Les personnes qui ne sont pas (encore) mes amies ouvrent la même carte
// (`PersonPreview.swift`).

/// Une action du menu de l'aperçu, dans l'ordre du menu.
nonisolated enum FriendPreviewAction: String, CaseIterable, Sendable {
    case profile, write, call, circle
    case directions, battery, rename
    case block
}

/// La loi du menu : trois groupes séparés d'un trait — le joindre, ce que notre lien ouvre, le bloquer.
nonisolated enum FriendPreviewActions {
    static let order: [[FriendPreviewAction]] = [
        [.profile, .write, .call, .circle],
        [.directions, .battery, .rename],
        [.block]
    ]

    /// Les groupes à montrer, chacun dans son ordre ; un groupe vide n'existe pas.
    /// - Parameters:
    ///   - gestures: ce que l'hôte sait faire pour cette personne (appeler, renommer…).
    ///   - sharesPosition: elle me partage sa position en ce moment : « Itinéraire » a une destination.
    ///   - circle: mon cercle avec elle, tel que servi : « Tu as la charge ? » n'est offert qu'à un Sang.
    static func groups(gestures: Set<FriendPreviewAction>, sharesPosition: Bool,
                       circle: RelationLevel?) -> [[FriendPreviewAction]] {
        order
            .map { group in group.filter { offered($0, gestures: gestures, sharesPosition: sharesPosition, circle: circle) } }
            .filter { !$0.isEmpty }
    }

    static func offered(_ action: FriendPreviewAction, gestures: Set<FriendPreviewAction>, sharesPosition: Bool,
                        circle: RelationLevel?) -> Bool {
        guard gestures.contains(action) else { return false }
        switch action {
        case .directions:
            return sharesPosition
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
            motion: entry.motion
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

/// Ce que l'aperçu dit d'un ami, en valeurs : « cercle · lieu · fraîcheur », puis les pastilles servies.
struct FriendPreviewFacts: Equatable {
    /// « Proche · Bastille · il y a 2 min » ; `nil` : ni cercle, ni position.
    let detail: String?
    /// « 1,2 km de moi » quand sa position et la mienne sont connues ; sinon la distance d'un Sang, tant qu'elle vit.
    let distance: String?
    let motion: SharedLocationMotion?
    let battery: BatteryReaderState?
    let listening: AvatarListening?

    var hasChips: Bool { distance != nil || motion != nil || battery != nil || listening != nil }

    static func make(circle: RelationLevel?, live: FriendLiveSignals, pin: SharedLocationPin?, place: String?,
                     me: UnifiedMapPoint?, now: Date, locale: Locale) -> FriendPreviewFacts {
        let level = AvatarCircleBadge.shownLevel(circle)
        let card = pin.map {
            UnifiedMapPersonCardModel.make(pin: $0, place: place, me: me, isOffline: false,
                                           served: UnifiedMapCardServed(battery: live.battery, listening: live.listening))
        }
        let detail = [level.map(CircleLevelNames.title(of:)), card.map { UnifiedMapPeopleCopy.whereAndWhen($0, now: now) }]
            .compactMap { $0 }
            .joined(separator: " · ")
        let bloodDistance = level == .blood
            ? BloodDistanceDisplay.visible(live.distance, at: now).map { BloodDistanceWording.line($0.distance, locale: locale) }
            : nil
        return FriendPreviewFacts(
            detail: detail.isEmpty ? nil : detail,
            distance: card.flatMap { UnifiedMapPeopleCopy.distance($0, locale: locale) } ?? bloodDistance,
            motion: card?.shownMotion(now: now),
            battery: live.battery,
            listening: live.listening
        )
    }
}

// MARK: - Le menu et son aperçu

/// Pose l'aperçu et son menu sur la ligne d'un ami — la ligne ENTIÈRE : l'hôte lui donne sa forme de contact
/// (`contentShape`) avant de le poser. « Bloquer » passe par la confirmation et le chemin de blocage existants
/// (`PersonBlockConfirmation`). Les cercles servis sont remis à la carte : un aperçu ne reçoit pas toujours
/// l'environnement de la liste.
struct FriendPreviewMenu: ViewModifier {
    let friend: FriendRequestUser
    let moodEmoji: String?
    /// Sa présence résolue ; `nil` : aucune présence servie, aucun point.
    let presence: PresenceState?
    let circle: RelationLevel?
    let flameDays: Int?
    let live: FriendLiveSignals
    let onOpen: (() -> Void)?
    let onWrite: (() -> Void)?
    let onRename: (() -> Void)?

    @State private var confirmsBlock = false
    @Environment(\.avatarCircleLevels) private var circleLevels

    func body(content: Content) -> some View {
        content
            .contextMenu {
                menu
            } preview: {
                FriendPreviewCard(friend: friend, moodEmoji: moodEmoji, presence: presence, circle: circle,
                                  flameDays: flameDays, live: live)
                    .environment(\.avatarCircleLevels, circleLevels)
            }
            .modifier(PersonBlockConfirmation(isPresented: $confirmsBlock, userId: friend.id, name: friend.shownName))
    }

    @ViewBuilder
    private var menu: some View {
        let call = PersonMapReach.live.onCall(userId: friend.id, displayName: friend.shownName)
        let groups = FriendPreviewActions.groups(gestures: gestures(canCall: call != nil),
                                                 sharesPosition: live.position != nil, circle: circle)
        ForEach(Array(groups.enumerated()), id: \.offset) { index, group in
            if index > 0 { Divider() }
            ForEach(group, id: \.self) { action in
                Button(role: action == .block ? .destructive : nil) {
                    perform(action, call: call)
                } label: {
                    Label(FriendPreviewCopy.title(action), systemImage: FriendPreviewCopy.symbol(action))
                }
                .accessibilityIdentifier("friends.preview.\(action.rawValue)")
            }
        }
    }

    /// Ce que l'hôte sait faire : notre cercle, l'itinéraire, la batterie et le blocage partout ; voir le profil,
    /// écrire et renommer si l'hôte le sait faire ; appeler s'il y a quelqu'un à appeler.
    private func gestures(canCall: Bool) -> Set<FriendPreviewAction> {
        var gestures: Set<FriendPreviewAction> = [.circle, .directions, .battery, .block]
        if onOpen != nil { gestures.insert(.profile) }
        if onWrite != nil { gestures.insert(.write) }
        if canCall { gestures.insert(.call) }
        if onRename != nil { gestures.insert(.rename) }
        return gestures
    }

    private func perform(_ action: FriendPreviewAction, call: (() -> Void)?) {
        switch action {
        case .profile: onOpen?()
        case .write: onWrite?()
        case .call: call?()
        case .circle: OurCircleChipPresenter.present(userId: friend.id)
        case .directions:
            guard let entry = live.position else { return }
            PersonLocationMapScreen.openDirections(to: FriendPreviewPlace.pin(of: friend, entry: entry))
        case .battery: Task { await FriendPreviewBattery.ask(friend.id) }
        case .rename: onRename?()
        case .block: confirmsBlock = true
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

/// L'aperçu : la bannière de la personne et son cadre quand elle est servie (K2), sinon la mini-carte s'il me partage
/// sa position ; l'avatar (56) avec ce qu'il écoute en orbite et sa batterie, son nom et sa flamme, son @pseudo,
/// « cercle · lieu · fraîcheur », son bloc Jeu (K3), puis les pastilles servies. Sous une bannière, la mini-carte
/// descend sous l'identité.
struct FriendPreviewCard: View {
    let friend: FriendRequestUser
    let moodEmoji: String?
    /// Sa présence résolue ; `nil` : aucune présence servie, aucun point.
    let presence: PresenceState?
    let circle: RelationLevel?
    let flameDays: Int?
    let live: FriendLiveSignals
    /// Sa photo de bannière, quand la liste la sert (une suggestion) ; la bannière de design vient du décor servi.
    var bannerURL: String? = nil
    /// La couleur d'accent qu'elle a choisie, en hexadécimal ; `nil` : la couleur calculée de son nom.
    var accentHex: String? = nil

    @StateObject private var places = LocationPlaceNamer()
    /// Ma position, telle que l'appareil la connaît déjà : la distance « de moi » et le trait de la mini-carte.
    @State private var me: SharedLocationFix?
    @Environment(\.locale) private var locale

    static let width: CGFloat = 300
    static let avatarSize: CGFloat = 56
    /// La hauteur de la mini-carte de la maquette.
    static let mapHeight: CGFloat = 150

    /// Le liseré de fond autour de l'avatar posé sur la bannière.
    static let avatarLip: CGFloat = 3

    private var theme: ThemeManager { ThemeManager.shared }
    private var tint: Color { LocationMapTint.color(for: circle) }
    private var accent: String { accentHex ?? DynamicColorGenerator.colorForName(friend.shownName) }
    private var contentPadding: CGFloat {
        FriendRowLayout.verticalPadding(isListening: orbit != nil, avatarSize: Self.avatarSize)
    }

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
        let hasBanner = FriendPreviewBanner.isServed(photo: bannerURL, decor: friend.profileDecor)
        VStack(alignment: .leading, spacing: 0) {
            if hasBanner {
                banner
            } else {
                miniMap(pin)
            }
            VStack(alignment: .leading, spacing: 0) {
                identity(facts, onBanner: hasBanner)
                FriendPreviewGameBlock(userId: friend.id)
                if hasBanner, pin != nil {
                    miniMap(pin)
                        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
                        .padding(.top, MeeshySpacing.md)
                }
                if facts.hasChips {
                    chips(facts)
                        .padding(.top, MeeshySpacing.md)
                }
            }
            .padding(.horizontal, FriendRowLayout.leadingInset)
            .padding(.vertical, contentPadding)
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

    /// La mini-carte (B1), quand il me partage sa position.
    @ViewBuilder
    private func miniMap(_ pin: SharedLocationPin?) -> some View {
        if let pin {
            FriendPreviewMap(pin: pin, me: me, height: Self.mapHeight)
        }
    }

    /// La bannière de la personne, sous son cadre équipé : la peinture de la carte de suggestion, la même que sa fiche.
    private var banner: some View {
        FriendSuggestionBanner(
            bannerUrl: bannerURL,
            decor: friend.profileDecor ?? .empty,
            accentColor: accent,
            isDark: theme.mode.isDark,
            height: FriendPreviewBanner.height
        )
        .equatable()
    }

    /// L'identité. Sous une bannière, l'avatar se pose DESSUS, à cheval sur son bord bas, cerné du fond de la carte.
    private func identity(_ facts: FriendPreviewFacts, onBanner: Bool) -> some View {
        let name = friend.shownName
        return HStack(alignment: onBanner ? .top : .center, spacing: FriendRowLayout.identityGap(avatarSize: Self.avatarSize)) {
            avatar(name: name)
                .background {
                    if onBanner {
                        Circle().fill(theme.backgroundPrimary).padding(-Self.avatarLip)
                    }
                }
                .frame(width: Self.avatarSize,
                       height: onBanner ? max(Self.avatarSize / 2 - contentPadding, 0) : nil,
                       alignment: .bottom)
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
                if !friend.username.isEmpty {
                    Text(verbatim: "@\(friend.username)")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(theme.textMuted)
                        .lineLimit(1)
                }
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
                AvatarListeningOrbit(listening: orbit, avatarSize: Self.avatarSize)
                    .accessibilityHidden(true)
            }
        }
        .overlay(alignment: .topLeading) {
            if let battery = live.battery {
                BatteryGlyph(state: battery, size: BatteryGlyph.size(onAvatar: Self.avatarSize))
                    .equatable()
                    .modifier(AvatarBatteryPlacement(avatarSize: Self.avatarSize))
            }
        }
    }

    /// Les pastilles servies, et elles seules : distance, déplacement, batterie — teintées du cercle —, puis l'écoute,
    /// seule en contour (maquette).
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
            if let battery = facts.battery {
                MeeshyBadge(.label(UnifiedMapPeopleCopy.battery(battery, locale: locale)),
                            leading: .systemImage(BatteryAnnouncementWording.iconName(for: battery)),
                            surface: .tonal, tint: tint, size: .s28,
                            label: BloodLocationCopy.battery(level: battery.level))
            }
            if let listening = facts.listening {
                MeeshyBadge(.label("\(listening.glyph) \(listening.text)"), surface: .outline, tint: tint, size: .s28,
                            label: listening.spoken)
            }
        }
    }
}
