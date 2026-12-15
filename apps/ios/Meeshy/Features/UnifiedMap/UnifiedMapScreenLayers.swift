import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que la carte montre, image par image. Seule la couche des épingles l'observe : un glissé de carte ne redessine
/// ni le rail, ni les fiches, ni les boutons.
@MainActor
final class UnifiedMapViewportHolder: ObservableObject {
    @Published private(set) var viewport: LocationMapViewport?

    nonisolated deinit {}

    func publish(_ viewport: LocationMapViewport) {
        guard viewport != self.viewport else { return }
        self.viewport = viewport
    }
}

/// La carte bouge sous le doigt, ou non. Seuls les lecteurs du chrome l'observent : un geste ne redessine pas l'écran.
@MainActor
final class UnifiedMapMotionHolder: ObservableObject {
    @Published private(set) var isMoving = false

    nonisolated deinit {}

    func publish(_ isMoving: Bool) {
        guard isMoving != self.isMoving else { return }
        self.isMoving = isMoving
    }
}

/// Ce qui se dessine selon que la carte bouge : la seule vue qui observe le mouvement.
struct UnifiedMapMotionReader<Content: View>: View {
    @ObservedObject var motion: UnifiedMapMotionHolder
    @ViewBuilder let content: (Bool) -> Content

    var body: some View {
        content(motion.isMoving)
    }
}

/// Ce que la carte montre, pour les seules vues qui en dépendent (le bouton « ma position », #24118) : l'écran ne se
/// redessine pas quand la carte bouge.
struct UnifiedMapViewportReader<Content: View>: View {
    @ObservedObject var holder: UnifiedMapViewportHolder
    @ViewBuilder let content: (LocationMapViewport?) -> Content

    var body: some View {
        content(holder.viewport)
    }
}

/// Une pièce du chrome telle que la loi la sert (`UnifiedMapChrome`) : montrée, estompée à sa place, ou absente.
struct UnifiedMapChromePresenceModifier: ViewModifier {
    let presence: UnifiedMapChromePresence

    @ViewBuilder
    func body(content: Content) -> some View {
        if presence.isMounted {
            content
                .opacity(presence.opacity)
                .allowsHitTesting(presence.takesTouches)
                .accessibilityHidden(!presence.takesTouches)
                .meeshyAnimation(.easeInOut(duration: UnifiedMapChrome.fade(to: presence)), reduced: nil, value: presence)
        }
    }
}

/// Le titre de lieu tel que son teneur le sait : la seule vue qui l'observe.
struct UnifiedMapPlaceTitleHost: View {
    @ObservedObject var titler: UnifiedMapPlaceTitler
    let isOverImagery: Bool

    var body: some View {
        UnifiedMapPlaceTitleView(title: titler.title, isOverImagery: isOverImagery)
    }
}

/// LES PERSONNES AU-DESSUS DE LA CARTE (#21326) : les épingles de `LocationMapPinsLayer`, habillées de l'avatar
/// complet, posées là où la carte unifiée dit qu'elle montre.
struct UnifiedMapPeoplePins: View {
    @ObservedObject var holder: UnifiedMapViewportHolder
    let pins: [SharedLocationPin]
    let selectedId: String?
    let me: SharedLocationFix?
    let meShare: LocationMapOwnShare
    let meFace: UnifiedMapPersonFace?
    let meId: String?
    let meIsSelected: Bool
    let meBattery: UnifiedMapSelfBattery?
    let isOffline: Bool
    /// Côté publications, les épingles d'amis s'atténuent (#22640) ; la mienne reste pleine.
    let friendsOpacity: Double
    /// Maintenir l'épingle d'un Proche ou d'un Sang lui parle (#21408) : le même talkie que les fiches.
    let talkie: TalkieSender
    let dress: LocationMapPinDress
    /// Le trait de moi à la personne choisie (#22643), sous les épingles ; `nil` : aucun. Il ne redit pas la distance :
    /// la fiche la porte, en bouton d'itinéraire.
    let trace: UnifiedMapPersonTrace?
    let traceTint: Color
    let onSelect: (String) -> Void
    let onSelectMe: () -> Void
    /// Au-delà de 30 épingles, toucher la pastille d'un groupe (#22664).
    let onGroup: ([String]) -> Void

    @Environment(\.locale) private var locale

    var body: some View {
        ZStack {
            traceLayer
            pinsLayer
        }
    }

    @ViewBuilder
    private var traceLayer: some View {
        if let viewport = holder.viewport, let trace,
           let label = UnifiedMapPublicationCopy.fromMe(trace.distance, locale: locale) {
            MeeshyMapTrace(label: label,
                           points: [viewport.point(latitude: trace.from.latitude, longitude: trace.from.longitude),
                                    viewport.point(latitude: trace.to.latitude, longitude: trace.to.longitude)],
                           kind: .link, tint: traceTint) {
                EmptyView()
            }
            .frame(width: CGFloat(viewport.width), height: CGFloat(viewport.height))
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }

    private var pinsLayer: some View {
        LocationMapPinsLayer(viewport: holder.viewport, pins: pins, selectedId: selectedId, me: me, meShare: meShare,
                             meFace: meFace, meId: meId, meIsSelected: meIsSelected, meBattery: meBattery,
                             onSelectMe: onSelectMe, friendsOpacity: friendsOpacity,
                             isOffline: isOffline, onSelect: onSelect, talkie: talkie, dress: dress,
                             onGroup: onGroup, showsNames: true)
    }
}

/// LES BANNIÈRES D'ÉTAT (planche E2 à E4) : hors ligne, une couche en échec (avec « Réessayer »), position non
/// autorisée. Elles disent et s'annoncent ; la carte reste dessous, entière.
struct UnifiedMapNoticeStack: View {
    let banners: [UnifiedMapNotice]
    let onRetry: (UnifiedMapLayer) -> Void

    var body: some View {
        VStack(spacing: MeeshySpacing.xsPlus) {
            ForEach(Array(banners.enumerated()), id: \.offset) { _, banner in
                row(banner)
            }
        }
        .accessibilityIdentifier("unifiedMap.notices")
    }

    @ViewBuilder
    private func row(_ banner: UnifiedMapNotice) -> some View {
        if case .layerFailed(let layer) = banner {
            MeeshyNote(UnifiedMapScreenCopy.notice(banner), kind: .warn,
                       lead: .systemImage(UnifiedMapScreenCopy.symbol(banner)), announces: true) {
                Button(UnifiedMapScreenCopy.retry) { onRetry(layer) }
                    .font(.footnote.weight(.semibold))
                    .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
                    .accessibilityIdentifier("unifiedMap.notice.retry.\(layer.rawValue)")
            }
        } else {
            MeeshyNote(UnifiedMapScreenCopy.notice(banner), kind: banner == .offline ? .warn : .info,
                       lead: .systemImage(UnifiedMapScreenCopy.symbol(banner)), announces: true)
        }
    }
}

/// « (œil) N » (planche A1, loi de transparence) : là dès que quelqu'un me voit, sauf quand ma fiche le dit déjà ; la
/// toucher ouvre le partage, où il s'arrête d'un geste. VoiceOver dit « Visible par N personne(s) ». Le compte arrive
/// en valeur.
struct UnifiedMapViewersCapsule: View {
    let count: Int
    let onOpen: () -> Void

    @Environment(\.locale) private var locale

    var body: some View {
        let status = ProfileActionsCopy.positionStatus(recipients: count, isGhost: false, locale: locale)
        Button(action: onOpen) {
            MeeshyBadge(.label(status.text), leading: .systemImage(status.systemImage), surface: .glass, kind: .ok,
                        size: .s28)
                .frame(minWidth: UnifiedMapSizing.target, minHeight: UnifiedMapSizing.target)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(status.spoken)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("unifiedMap.viewers")
    }
}

/// Une ligne de la colonne des personnes (grand écran) : qui, et à quelle distance de moi.
struct UnifiedMapColumnRow: Identifiable, Equatable {
    let id: String
    let name: String
    let distance: UnifiedMapDistance
    let isSelected: Bool

    /// Les personnes localisées, dans l'ordre du rail.
    static func rows(rail: [String], pins: [SharedLocationPin], me: UnifiedMapPoint?,
                     selected: String?) -> [UnifiedMapColumnRow] {
        let byId = Dictionary(pins.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return rail.compactMap { id in
            byId[id].map { pin in
                UnifiedMapColumnRow(
                    id: id, name: pin.name,
                    distance: UnifiedMapDistance.resolve(
                        from: me, to: UnifiedMapPoint(latitude: pin.latitude, longitude: pin.longitude),
                        precision: pin.precision),
                    isSelected: id == selected)
            }
        }
    }
}

/// LA COLONNE LIBELLÉE (planche « Grand écran ») : quand la largeur le permet, le rail devient une colonne — avatar
/// complet, nom, distance. Toucher une ligne choisit la personne ; sans personne, elle le dit (#21397). Des valeurs et
/// une closure.
struct UnifiedMapPeopleColumn: View {
    let rows: [UnifiedMapColumnRow]
    let faces: [String: UnifiedMapPersonFace]
    let onPerson: (String) -> Void

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.locale) private var locale

    private var isDark: Bool { colorScheme == .dark }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                Text(UnifiedMapPeopleCopy.railLabel)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                    .accessibilityAddTraits(.isHeader)
                ForEach(rows) { row in
                    Button(action: { onPerson(row.id) }) { label(row) }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(row.isSelected ? [.isButton, .isSelected] : .isButton)
                        .accessibilityIdentifier("unifiedMap.column.\(row.id)")
                }
            }
            .padding(MeeshySpacing.lg)
        }
        .accessibilityIdentifier("unifiedMap.column")
    }

    private func label(_ row: UnifiedMapColumnRow) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            UnifiedMapPersonAvatar(userId: row.id, face: faces[row.id] ?? UnifiedMapPersonFace(name: row.name),
                                   size: UnifiedMapPeopleRail.avatarSize)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(row.name)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: row.isSelected ? .bold : .regular))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                    .lineLimit(1)
                if let distance = UnifiedMapPublicationCopy.fromMe(row.distance, locale: locale) {
                    Text(distance)
                        .font(MeeshyFont.relative(MeeshyFont.smallSize))
                        .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(minHeight: MeeshyControlSize.tapTarget)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
