import SwiftUI
import MeeshySDK
import MeeshyUI

/// La teinte d'une épingle : le cercle servi (Ami, Proche, Sang), un indigo neutre quand il n'est pas servi.
enum LocationMapTint {
    static func color(for circle: RelationLevel?) -> Color {
        circle.map(CircleLevelColor.color(for:)) ?? MeeshyColors.indigo500
    }
}

/// L'identité de voyage d'un avatar sur la carte (K29) : la même chaîne pour la fiche et pour l'épingle.
enum LocationMapMorph {
    static func id(_ userId: String) -> String { "locationMap.avatar.\(userId)" }
}

/// Ce que l'épingle dit de l'âge de la position : en direct (onde), posée, ou la dernière connue hors ligne (K36 `stale`,
/// grisée, disque pointillé) — l'appareil ne peut plus rien apprendre de neuf.
enum LocationMapPinFreshness: Equatable {
    case live
    case settled
    case lastKnown
}

/// Des personnes posées au même point (#19851 : la précision « ville » les arrondit toutes au même centre) s'écartent en
/// éventail autour de ce point : aucune n'en cache une autre, et chacune garde l'avatar et le cercle de SA personne. Le
/// groupement est glouton sur la distance à l'écran ; l'ordre des identifiants rend l'éventail stable d'un rendu à l'autre.
nonisolated enum LocationMapFan {
    static func spread(_ points: [(String, CGPoint)], minimumDistance: Double) -> [String: CGPoint] {
        let ordered = points.sorted { $0.0 < $1.0 }
        let groups = ordered.reduce(into: [[(String, CGPoint)]]()) { groups, entry in
            let index = groups.firstIndex { group in
                group.contains { distance($0.1, entry.1) < minimumDistance }
            }
            if let index { groups[index].append(entry) } else { groups.append([entry]) }
        }
        return groups.reduce(into: [String: CGPoint]()) { placed, group in
            guard group.count > 1 else {
                group.forEach { placed[$0.0] = $0.1 }
                return
            }
            let n = Double(group.count)
            let centreX: Double = group.reduce(0.0) { $0 + Double($1.1.x) } / n
            let centreY: Double = group.reduce(0.0) { $0 + Double($1.1.y) } / n
            let radius: Double = max(minimumDistance * 0.6, minimumDistance / (2 * sin(Double.pi / n)))
            for (index, entry) in group.enumerated() {
                let angle: Double = -Double.pi / 2 + 2 * Double.pi * Double(index) / n
                placed[entry.0] = CGPoint(x: centreX + radius * cos(angle), y: centreY + radius * sin(angle))
            }
        }
    }

    private static func distance(_ a: CGPoint, _ b: CGPoint) -> Double {
        let dx = Double(a.x - b.x)
        let dy = Double(a.y - b.y)
        return (dx * dx + dy * dy).squareRoot()
    }
}

/// L'HABIT COMPLET D'UNE ÉPINGLE (#21325, carte unifiée) : le contour de story et le décor de profil servis de chaque
/// personne, lus en valeurs. L'épingle ne les ouvre pas : la toucher choisit la personne, la story s'ouvre de la fiche.
struct LocationMapPinDress {
    let storyState: (String) -> StoryRingState
    let ring: (String) -> ServedProfileDecorItem?

    /// L'habit d'une carte qui ne sait rien de plus (#24950) : le décor servi avec l'épingle, sinon celui que le cache
    /// des personnes connaît. Toute carte habille ses amis comme la carte unifiée ; seul le contour de story attend
    /// l'hôte qui le sert.
    static func served(_ pins: [SharedLocationPin]) -> LocationMapPinDress {
        let served = Dictionary(pins.map { ($0.id, $0.ring) }, uniquingKeysWith: { first, _ in first })
        return LocationMapPinDress(storyState: { _ in .none },
                                   ring: { id in KnownPeopleCache.shared.ring(for: id, served: served[id] ?? nil) })
    }
}

/// LES ÉPINGLES AU-DESSUS DE LA CARTE (#18872) : chaque personne est son avatar (K36) posé là où la carte montre sa
/// position SERVIE, entourée du flou servi à l'échelle de la carte ; la mienne est une petite épingle « own ». Rien ne
/// se dessine hors champ, et rien ne se dessine avant que la carte ait dit ce qu'elle montre.
struct LocationMapPinsLayer: View {
    let viewport: LocationMapViewport?
    let pins: [SharedLocationPin]
    var selectedId: String?
    /// La personne dont l'avatar voyage depuis la fiche : son épingle n'apparaît qu'à l'arrivée.
    var travellingId: String?
    var hasArrived = true
    var me: SharedLocationFix?
    /// Ce que dit mon épingle : ma position part-elle, et vers la personne regardée ?
    var meShare: LocationMapOwnShare = .notShared
    /// Mon visage sur mon épingle (#21420) : `nil`, l'épingle de soi du kit ; servi, mon avatar complet.
    var meFace: UnifiedMapPersonFace?
    var meId: String?
    var meIsSelected = false
    /// Ma batterie lue sur l'appareil, en badge sur mon épingle (#22199) ; `nil` : aucun badge.
    var meBattery: UnifiedMapSelfBattery?
    /// Toucher mon épingle : l'hôte ouvre ma fiche.
    var onSelectMe: (() -> Void)?
    var focusedName: String?
    /// L'opacité des épingles d'amis (la carte unifiée les atténue côté publications, #22640) ; la mienne reste pleine.
    var friendsOpacity: Double = 1
    /// Hors ligne, chaque épingle servie n'est plus que la dernière position connue.
    var isOffline = false
    var onSelect: ((String) -> Void)?
    /// Un appui long sur l'avatar d'un Proche ou d'un Sang lui parle par talkie (#19885) ; `nil` : la carte n'en propose pas.
    var talkie: TalkieSender?
    /// L'avatar COMPLET (story, décor servi, pastille de cercle) ; `nil` : l'épingle nue des écrans existants.
    var dress: LocationMapPinDress?
    /// Au-delà de 30 épingles, toucher la pastille d'un groupe (#22664) ; `nil` : la carte ne regroupe pas.
    var onGroup: (([String]) -> Void)?
    /// Le nom de chaque personne, en petit sous son épingle (#24115, carte unifiée).
    var showsNames = false
    /// La fin du dernier appui long (`.distantFuture` pendant qu'il dure) : le relâchement qui le termine n'ouvre pas la
    /// personne.
    @State private var heldAt: Date?
    /// Ma batterie quand l'hôte ne la lit pas lui-même (#24950) : toute carte la pose sur mon avatar.
    @StateObject private var deviceBattery = UnifiedMapSelfBatteryMonitor()

    var body: some View {
        if let viewport {
            ZStack {
                if let me, viewport.contains(latitude: me.latitude, longitude: me.longitude, margin: 40) {
                    ownPin.position(viewport.point(latitude: me.latitude, longitude: me.longitude))
                }
                let shown = visiblePins(in: viewport)
                let grouping = grouped(shown, viewport: viewport)
                let alone = Set(grouping.singles)
                let singles = shown.filter { alone.contains($0.id) }
                let placed = LocationMapFan.spread(
                    singles.map { ($0.id, viewport.point(latitude: $0.latitude, longitude: $0.longitude)) },
                    minimumDistance: MeeshyMapPinRecipe.selectedDiameter + 4)
                ForEach(singles) { pin in
                    pinView(pin, viewport: viewport, at: placed[pin.id])
                        .opacity(friendsOpacity)
                }
                ForEach(grouping.groups, id: \.ids) { group in
                    LocationMapGroupPin(members: LocationMapGroupPin.members(of: group.ids, in: shown)) { onGroup?(group.ids) }
                        .position(group.center)
                        .opacity(friendsOpacity)
                }
            }
            .frame(width: CGFloat(viewport.width), height: CGFloat(viewport.height))
            .onAppear { if meBattery == nil, me != nil { deviceBattery.start() } }
            .onDisappear { deviceBattery.stop() }
        }
    }

    /// L'habit de mes amis : celui de l'hôte, sinon le décor que la carte connaît.
    private var worn: LocationMapPinDress { dress ?? .served(pins) }
    /// Mon visage : celui de l'hôte, sinon le mien, avec mon décor équipé.
    private var ownFace: UnifiedMapPersonFace? { meFace ?? UnifiedMapPersonFace.mine(AuthManager.shared.currentUser) }
    private var ownId: String? { meId ?? AuthManager.shared.currentUser?.id }
    private var ownBatteryReading: UnifiedMapSelfBattery? { meBattery ?? deviceBattery.battery }

    private func grouped(_ shown: [SharedLocationPin], viewport: LocationMapViewport) -> LocationMapGrouping.Result {
        guard onGroup != nil else { return LocationMapGrouping.Result(singles: shown.map(\.id), groups: []) }
        return LocationMapGrouping.groups(
            shown.map { ($0.id, viewport.point(latitude: $0.latitude, longitude: $0.longitude)) },
            keepApart: Set([selectedId, travellingId].compactMap { $0 }))
    }

    private func visiblePins(in viewport: LocationMapViewport) -> [SharedLocationPin] {
        pins.filter { pin in
            let margin = viewport.points(forMeters: pin.radiusMeters) + 60
            return viewport.contains(latitude: pin.latitude, longitude: pin.longitude, margin: margin)
                && (pin.id != travellingId || hasArrived)
        }
    }

    private func pinView(_ pin: SharedLocationPin, viewport: LocationMapViewport, at fanned: CGPoint?) -> some View {
        let point = fanned ?? viewport.point(latitude: pin.latitude, longitude: pin.longitude)
        let precision = Self.precision(of: pin, viewport: viewport)
        let lift = precision.radius == 0 ? (MeeshyMapPinRecipe.defaultDiameter + MeeshyMapPinRecipe.tipSide) / 2 : 0
        let freshness = Self.freshness(of: pin, isOffline: isOffline)
        let stamp = Self.ageStamp(of: pin, isOffline: isOffline)
        return ZStack {
            pinBody(pin, precision: precision, freshness: freshness, stamp: stamp)
                .position(x: point.x, y: point.y - CGFloat(lift))
            if let caption = Self.caption(name: showsNames ? pin.name : nil, stamp: stamp) {
                let drop = Self.stampDrop(precision: precision, isSelected: pin.id == selectedId)
                LocationMapPinStamp(text: caption, isName: showsNames)
                    .position(x: point.x, y: point.y + CGFloat(drop))
            }
        }
    }

    private func pinBody(_ pin: SharedLocationPin, precision: MeeshyMapPinPrecision, freshness: LocationMapPinFreshness,
                         stamp: String?) -> some View {
        MeeshyMapPin(
            label: Self.spoken(Self.label(of: pin), freshness: freshness, stamp: stamp),
            tint: LocationMapTint.color(for: pin.circle),
            precision: precision,
            isLive: freshness == .live,
            isSelected: pin.id == selectedId,
            isStale: freshness == .lastKnown,
            onPress: onSelect.map { select in {
                guard !TalkieLongHold.justEnded(at: heldAt, now: Date()) else { return }
                select(pin.id)
            } },
            content: { LocationMapPinAvatar(pin: pin, travels: pin.id == travellingId, size: Self.diameter(pin.id == selectedId),
                                            showsLife: false) },
            badge: { pinLife(pin, isStale: freshness == .lastKnown) },
            above: { EmptyView() },
            below: { EmptyView() }
        )
        .modifier(PinTalkie(sender: talkie, pin: pin, onHold: { holding in heldAt = holding ? .distantFuture : Date() }))
    }

    /// Le point de présence, et par-dessus l'avatar ce que vit la personne (#19885). L'épingle découpe son contenu en
    /// cercle : la vie se pose dans son badge, qui ne l'est pas, à la taille de l'avatar. L'habit complet s'y pose
    /// aussi (#21325) : son contour, son décor et sa pastille de cercle débordent du disque. Le point de présence
    /// reste celui de l'épingle, la batterie tient le coin haut gauche et le mouvement monte en haut à droite pour
    /// laisser à la pastille de cercle le coin bas gauche (#24115).
    private func pinLife(_ pin: SharedLocationPin, isStale: Bool) -> some View {
        let diameter = CGFloat(Self.diameter(pin.id == selectedId))
        let ring = worn.ring(pin.id)
        return LocationMapPinDressedFace(pin: pin, diameter: diameter, isStale: isStale, dress: worn)
            .overlay {
                MeeshyMapPinPresenceDot(color: pin.presence?.dotColor, footprint: diameter,
                                        outerRadius: MeeshyAvatar.paintedOuterRadius(ring: ring, footprint: diameter))
            }
            .overlay {
                if let motion = LocationMotionGlyph.drawn(pin.shownMotion()) {
                    LocationMotionBadge(motion: motion)
                        .avatarBadge(centeredAt: Self.motionCenter(ring: ring, diameter: diameter), footprint: diameter)
                }
            }
            .modifier(PeerLiveOverlays(userId: pin.id, avatarSize: diameter, ring: ring))
            .overlay(alignment: .top) {
                LocationMapPinUnwellMark(userId: pin.id, circle: pin.circle)
                    .offset(y: -LocationMapPinUnwellMark.lift)
            }
            .offset(x: -2, y: -2)
            .allowsHitTesting(false)
    }

    @ViewBuilder
    private var ownPin: some View {
        let label = LocationMapCopy.myPosition(meShare, name: focusedName)
        let hint = onSelectMe == nil ? nil : UnifiedMapSelfCopy.open
        if let meFace = ownFace, let meId = ownId {
            MeeshyMapPin(label: label, isLive: meShare != .notShared, isSelected: meIsSelected, hint: hint,
                         onPress: onSelectMe,
                         content: {
                             UnifiedMapPersonAvatar(userId: meId, face: meFace, size: CGFloat(Self.diameter(meIsSelected)))
                                 .accessibilityHidden(true)
                         },
                         badge: { ownBattery(diameter: CGFloat(Self.diameter(meIsSelected))) },
                         above: { EmptyView() }, below: { EmptyView() })
        } else {
            MeeshyMapPin(label: label, kind: .own, isSelected: meIsSelected, hint: hint, onPress: onSelectMe) {
                MeeshyMapPinOwnContent()
            }
        }
    }

    /// Ma batterie en haut à gauche de mon avatar, comme celle d'un ami (#24115) ; le pourcentage est sur ma fiche.
    /// Le badge de l'épingle se pose à son coin bas droit : un cadre à la taille de l'avatar le ramène sur lui.
    @ViewBuilder
    private func ownBattery(diameter: CGFloat) -> some View {
        if let meBattery = ownBatteryReading {
            let badges = AvatarBadgeLayout.wearing(ownFace?.ring, footprint: diameter)
            Color.clear
                .frame(width: diameter, height: diameter)
                .overlay {
                    UnifiedMapSelfBatteryGlyph(battery: meBattery, layout: badges).equatable()
                        .avatarBadge(in: .topLeading, of: badges, holding: .battery)
                }
                .offset(x: -2, y: -2)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    /// Ce qui pend sous une épingle : le nom de la personne en petit, puis l'âge d'une dernière position connue.
    static func caption(name: String?, stamp: String?) -> String? {
        let shownName = name.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        let parts = [shownName, stamp].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// La place du mouvement : en haut côté fin, la batterie tenant le haut côté début et la pastille de cercle le bas
    /// côté début (#24115). C'est le point de 👀, de la même taille : sur le cercle, ou hors du contour (#20532).
    static func motionCenter(ring: ServedProfileDecorItem?, diameter: CGFloat) -> CGPoint {
        AvatarBadgeLayout.wearing(ring, footprint: diameter).peekCenter
    }

    /// Le nom et la précision, puis ce que fait la personne quand son mouvement est frais et dessiné (#19887), puis
    /// dans combien de temps elle arrive (#24806).
    static func label(of pin: SharedLocationPin, now: Date = Date(), locale: Locale = .current) -> String {
        let motion = LocationMotionGlyph.drawn(pin.shownMotion(now: now)).map(LocationMotionGlyph.label(for:))
        let arrival = pin.shownArrival(now: now).map { LocationMapCopy.arrival($0, locale: locale) }
        return ([LocationMapCopy.pinLabel(name: pin.name, precision: pin.precision)] + [motion, arrival].compactMap { $0 })
            .joined(separator: ", ")
    }

    /// Le flou à l'échelle de la carte : sous 32 points, l'épingle porte une pointe au lieu d'un disque.
    static func precision(of pin: SharedLocationPin, viewport: LocationMapViewport) -> MeeshyMapPinPrecision {
        guard pin.precision != .exact else { return .exact }
        let radius = viewport.points(forMeters: pin.radiusMeters)
        guard radius >= MeeshyMapPinRecipe.discMinimumRadius else { return .exact }
        return pin.precision == .city ? .wide(radius: min(radius, 2_000)) : .area(radius: min(radius, 2_000))
    }

    static func diameter(_ isSelected: Bool) -> Double {
        isSelected ? MeeshyMapPinRecipe.selectedDiameter : MeeshyMapPinRecipe.defaultDiameter
    }

    /// Hors ligne : la dernière position connue ; sinon en direct sous deux minutes, posée au-delà.
    static func freshness(of pin: SharedLocationPin, isOffline: Bool, now: Date = Date()) -> LocationMapPinFreshness {
        guard !isOffline else { return .lastKnown }
        return isLive(pin, now: now) ? .live : .settled
    }

    /// Hors ligne, l'épingle dit depuis quand sa position est la dernière connue (#22662, vue E2 : « épingles grisées
    /// datées ») : « il y a 7 min », puis l'heure. En ligne, rien.
    static func lastKnownStamp(of pin: SharedLocationPin, isOffline: Bool, now: Date = Date()) -> String? {
        guard freshness(of: pin, isOffline: isOffline, now: now) == .lastKnown else { return nil }
        return ProfileWhereStamp.of(pin.updatedAt, now: now)?.text(now: now)
    }

    /// L'âge que l'épingle porte sous elle (#25267) : dès que sa position n'est plus en direct — posée en ligne comme
    /// dernière connue hors ligne. En direct, rien : l'onde le dit.
    static func ageStamp(of pin: SharedLocationPin, isOffline: Bool, now: Date = Date()) -> String? {
        guard freshness(of: pin, isOffline: isOffline, now: now) != .live else { return nil }
        return ProfileWhereStamp.of(pin.updatedAt, now: now)?.text(now: now)
    }

    /// Ce que le lecteur d'écran dit d'une épingle : son nom, puis l'âge d'une position posée ; hors ligne, « dernière
    /// position connue » et son âge.
    static func spoken(_ label: String, freshness: LocationMapPinFreshness, stamp: String?) -> String {
        if freshness == .settled { return stamp.map { "\(label) · \($0)" } ?? label }
        guard freshness == .lastKnown else { return label }
        let lastKnown = "\(label), \(LocationMapCopy.lastKnownPosition)"
        return stamp.map { "\(lastKnown) · \($0)" } ?? lastKnown
    }

    /// L'horodatage pend sous l'avatar : sous la pointe d'une épingle précise, sous l'avatar d'un disque flou.
    static func stampDrop(precision: MeeshyMapPinPrecision, isSelected: Bool) -> Double {
        let gap = Double(MeeshySpacing.xs) + LocationMapPinStamp.height / 2
        return precision.radius == 0 ? gap : diameter(isSelected) / 2 + gap
    }

    /// En direct : mise à jour depuis moins de deux minutes.
    static func isLive(_ pin: SharedLocationPin, now: Date = Date()) -> Bool {
        if case .live = SharedLocationFreshness(updatedAt: pin.updatedAt, now: now) { return true }
        return false
    }
}

/// L'avatar posé dans une épingle : la photo servie, sinon les initiales sur la teinte du cercle. Il voyage (K29) quand
/// il arrive de la fiche.
struct LocationMapPinAvatar: View {
    let pin: SharedLocationPin
    var travels = false
    var size: Double = MeeshyMapPinRecipe.defaultDiameter
    /// Ce que vit la personne (écoute, batterie, appel…) posé sur l'avatar ; l'épingle le pose elle-même, hors découpe.
    var showsLife = true

    var body: some View {
        if travels {
            MeeshyAvatarMorph(id: LocationMapMorph.id(pin.id), size: size) { face }
        } else {
            face
        }
    }

    private var face: some View {
        let ring = KnownPeopleCache.shared.ring(for: pin.id, served: pin.ring)
        return MeeshyAvatar(name: pin.name, context: .custom(CGFloat(size)),
                     accentColor: DynamicColorGenerator.colorForName(pin.name), avatarURL: pin.avatarURL,
                     presenceState: pin.presence, ring: ring)
            .accessibilityHidden(true)
            .modifier(PeerLiveOverlays(userId: showsLife ? pin.id : nil, avatarSize: CGFloat(size), ring: ring))
    }
}

/// Le fond du badge d'une épingle, à la taille de l'avatar : vide pour l'épingle nue, l'avatar complet sinon — sans
/// présence (l'épingle porte la sienne), sans geste (l'épingle porte le sien), muet (l'épingle se nomme elle-même).
/// L'âge d'une dernière position connue, sous son épingle grisée (#22662) : une capsule de verre, muette au lecteur
/// d'écran, qui entend l'âge dans le libellé de l'épingle.
struct LocationMapPinStamp: View {
    let text: String
    /// Le nom de la personne, en petit (#24115) : un poids plus léger que l'âge seul.
    var isName = false

    static let height: Double = 22
    /// Un nom long se coupe : l'étiquette ne couvre pas les épingles voisines.
    static let nameMaxWidth: CGFloat = 120

    var body: some View {
        Text(verbatim: text)
            .meeshyScaledFont(MeeshyFont.footnoteSize, weight: isName ? .semibold : .bold)
            .lineLimit(1)
            .truncationMode(.tail)
            .fixedSize(horizontal: !isName, vertical: false)
            .frame(maxWidth: isName ? Self.nameMaxWidth : nil)
            .padding(.horizontal, MeeshySpacing.smPlus)
            .frame(height: CGFloat(Self.height))
            .meeshyGlass(in: Capsule(), tone: .theme)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

private struct LocationMapPinDressedFace: View {
    let pin: SharedLocationPin
    let diameter: CGFloat
    let isStale: Bool
    let dress: LocationMapPinDress?
    @Environment(\.meeshyMoodEmojiResolver) private var mood

    var body: some View {
        Group {
            if let dress {
                MeeshyAvatar(name: pin.name, context: .custom(diameter),
                             accentColor: DynamicColorGenerator.colorForName(pin.name), avatarURL: pin.avatarURL,
                             storyState: dress.storyState(pin.id), moodEmoji: mood?(pin.id), ring: dress.ring(pin.id),
                             circleUserId: pin.id)
                    .saturation(isStale ? 0 : 1)
                    .accessibilityHidden(true)
            } else {
                Color.clear
            }
        }
        .frame(width: diameter, height: diameter)
    }
}

/// LE MALAISE SUR L'ÉPINGLE (#25267) : au-dessus de l'avatar, là où la personne est, le cœur d'alerte — rien sans
/// état servi, rien sous un cercle qui ne l'ouvre pas, rien passé `expiresAt`. Muet : la fiche le dit en entier.
struct LocationMapPinUnwellMark: View {
    /// Il coiffe l'avatar sans le couvrir : la moitié de sa hauteur dépasse au-dessus du liseré.
    static let lift: CGFloat = 10

    let userId: String
    let circle: RelationLevel?
    @State private var state: UnwellState?

    var body: some View {
        Group {
            if let state, let circle, circle >= RelationFeature.healthUnwell.minimumLevel {
                TimelineView(.everyMinute) { context in
                    if UnwellDisplay.visible(state, at: context.date) != nil {
                        Image(systemName: "heart.fill")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.white)
                            .padding(MeeshySpacing.xxs)
                            .background(Circle().fill(MeeshyColors.warning))
                            .accessibilityHidden(true)
                    }
                }
            }
        }
        .allowsHitTesting(false)
        .task(id: userId) {
            state = nil
            for await next in UnwellLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}

/// Le talkie d'une épingle : seulement pour un Proche ou un Sang, et seulement quand la carte en tient un.
private struct PinTalkie: ViewModifier {
    let sender: TalkieSender?
    let pin: SharedLocationPin
    let onHold: (Bool) -> Void

    @ViewBuilder
    func body(content: Content) -> some View {
        if let sender, TalkieLongHold.offers(circle: pin.circle) {
            content.modifier(TalkieLongHoldModifier(sender: sender, userId: pin.id, displayName: pin.name, onHold: onHold))
        } else {
            content
        }
    }
}

/// L'épingle d'une personne en pause par son mode fantôme (K36 `ghost`, #19562) : pointillée, sans avatar, posée hors de
/// toute position — la passerelle n'en sert aucune. Son nom dit pourquoi.
struct LocationMapGhostPin: View {
    let ghost: SharedLocationGhostPin

    var body: some View {
        MeeshyMapPin(label: LocationMapCopy.ghostPinLabel(name: ghost.name), kind: .ghost) {
            EmptyView()
        }
    }
}
