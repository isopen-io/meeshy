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

/// LES PERSONNES AU-DESSUS DE LA CARTE (#21326) : les épingles de `LocationMapPinsLayer`, habillées de l'avatar
/// complet, posées là où la carte unifiée dit qu'elle montre.
struct UnifiedMapPeoplePins: View {
    @ObservedObject var holder: UnifiedMapViewportHolder
    let pins: [SharedLocationPin]
    let selectedId: String?
    let me: SharedLocationFix?
    let meShare: LocationMapOwnShare
    let isOffline: Bool
    let dress: LocationMapPinDress
    let onSelect: (String) -> Void

    var body: some View {
        LocationMapPinsLayer(viewport: holder.viewport, pins: pins, selectedId: selectedId, me: me, meShare: meShare,
                             isOffline: isOffline, onSelect: onSelect, dress: dress)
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

/// « N personnes voient ta position » (planche A1, loi de transparence) : toujours là dès que quelqu'un me voit ; la
/// toucher ouvre le partage, où il s'arrête d'un geste. Le compte arrive en valeur.
struct UnifiedMapViewersCapsule: View {
    let count: Int
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            MeeshyNote(LocationMapCopy.seenBy(count), form: .live, kind: .ok, lead: .pulse)
                .frame(minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("unifiedMap.viewers")
    }
}

/// Le rail sur un cache vide (planche E4) : trois pastilles d'attente, jamais un indicateur plein écran.
struct UnifiedMapRailSkeleton: View {
    static let count = 3

    var body: some View {
        VStack(spacing: MeeshySpacing.xsPlus) {
            ForEach(0..<Self.count, id: \.self) { _ in
                MeeshySkeleton(shape: .circle(diameter: Double(UnifiedMapPeopleRail.avatarSize)))
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
            }
        }
        .padding(MeeshySpacing.sm)
        .meeshyGlass(in: Capsule(), tone: .theme)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(UnifiedMapScreenCopy.railLoading)
        .accessibilityIdentifier("unifiedMap.rail.skeleton")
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
    /// Ce que la colonne dit quand personne ne me partage sa position ; `nil` tant qu'on ne le sait pas.
    let emptyText: String?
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
                if rows.isEmpty, let emptyText {
                    Text(emptyText)
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                        .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
                        .padding(.vertical, MeeshySpacing.sm)
                        .accessibilityIdentifier("unifiedMap.column.empty")
                }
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

/// UN ÉTAT VIDE POSÉ SUR LA CARTE, jamais à sa place : « personne ne te partage sa position » (planche E1), ou la
/// personne attendue qui ne partage pas. Deux sorties au plus ; la couche Publications reste vivante dessous.
struct UnifiedMapEmptyCard: View {
    let title: String
    let message: String
    let primary: MeeshyStateBlockAction?
    let secondary: MeeshyStateBlockAction?
    let glyph: String
    /// `nil` : l'état ne se ferme pas (il part quand quelqu'un partage).
    let onClose: (() -> Void)?

    var body: some View {
        MeeshyStateBlock(kind: .empty, title: title, message: message, primary: primary, secondary: secondary,
                         art: .glyph, size: .compact) {
            Image(systemName: glyph)
        }
        .padding(MeeshySpacing.lg)
        .frame(maxWidth: CGFloat(UnifiedMapCardRow.maximumCardWidth))
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme)
        .overlay(alignment: .topTrailing) {
            if let onClose {
                MeeshyGlassButton(systemImage: "xmark", label: UnifiedMapPublicationCopy.zoneClose, size: .s36,
                                  action: onClose)
                    .padding(MeeshySpacing.sm)
            }
        }
        .accessibilityIdentifier("unifiedMap.empty")
    }
}
