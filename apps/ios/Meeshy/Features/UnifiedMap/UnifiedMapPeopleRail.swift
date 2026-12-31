import SwiftUI
import MeeshySDK
import MeeshyUI

/// LE RAIL, INDEX DES PERSONNES (#21325, vues A1 et P1), au bord de tête (à droite en RTL) : moi, toujours, les
/// personnes dans l'ordre du rail, puis, estompés, les partages qui viennent de finir. Chacun porte son nom en petit et,
/// en haut à gauche de l'avatar, sa batterie (#24115). Côté publications il se replie en poignée.
/// Une liste pour VoiceOver ; des valeurs et des closures, aucun modèle observé.
struct UnifiedMapPeopleRail: View {
    let isExpanded: Bool
    let entries: [UnifiedMapRailEntry]
    let faces: [String: UnifiedMapPersonFace]
    /// Mon visage en tête de rail ; `nil` : la pastille « moi » montre le glyphe de position.
    let me: UnifiedMapPersonFace?
    /// Ma batterie lue sur l'appareil, en haut à gauche de ma pastille ; le pourcentage est sur ma fiche.
    var myBattery: UnifiedMapSelfBattery? = nil
    let onMe: () -> Void
    let onPerson: (String) -> Void
    /// Toucher un ami dont je connais la dernière position : la carte y va et sa fiche s'ouvre (#24949).
    var onKnown: (String) -> Void = { _ in }
    /// Toucher un partage fini : l'hôte propose de redemander.
    let onEnded: (String) -> Void
    let onExpand: () -> Void

    static let avatarSize: CGFloat = 36
    static let width: CGFloat = MeeshyControlSize.tapTarget + MeeshySpacing.sm * 2
    /// Une entrée : la cible de 44 pt, puis son nom en petit.
    static let entryHeight: CGFloat = MeeshyControlSize.tapTarget + MeeshySpacing.xxs + nameHeight
    static let nameHeight: CGFloat = 12

    var body: some View {
        Group {
            if isExpanded {
                expanded
            } else {
                handle
            }
        }
        .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
    }

    private var expanded: some View {
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(spacing: MeeshySpacing.xsPlus) {
                ForEach(entries) { entry in
                    let isMe = entry.kind == .me
                    UnifiedMapRailCell(entry: entry, face: isMe ? me : faces[entry.id],
                                       name: isMe ? UnifiedMapPeopleCopy.railMeName : faces[entry.id]?.name,
                                       myBattery: isMe ? myBattery : nil, onTap: { tapped(entry) })
                        .equatable()
                }
            }
            .padding(.vertical, MeeshySpacing.sm)
        }
        .frame(width: Self.width)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(UnifiedMapPeopleCopy.railLabel)
        .accessibilityIdentifier("unifiedMap.rail")
    }

    private var handle: some View {
        let summary = UnifiedMapRailModel.handle(rail: entries.filter { $0.kind == .person }.map(\.id))
        return Button(action: onExpand) {
            VStack(spacing: MeeshySpacing.xsPlus) {
                if let leadId = summary.leadId, let face = faces[leadId] {
                    UnifiedMapPersonAvatar(userId: leadId, face: face, size: Self.avatarSize)
                        .allowsHitTesting(false)
                } else {
                    Image(systemName: "person.2.fill")
                        .foregroundStyle(ThemeManager.shared.textSecondary)
                }
                if summary.others > 0 {
                    Text(verbatim: "+\(summary.others)")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(ThemeManager.shared.textPrimary)
                }
            }
            .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
            .padding(MeeshySpacing.sm)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(UnifiedMapPeopleCopy.railHandle)
        .accessibilityIdentifier("unifiedMap.rail.handle")
    }

    private func tapped(_ entry: UnifiedMapRailEntry) {
        switch entry.kind {
        case .me: onMe()
        case .person: onPerson(entry.id)
        case .known: onKnown(entry.id)
        case .ended: onEnded(entry.id)
        }
    }
}

/// Une cellule du rail : un avatar dans une cible de 44 pt, son nom en petit dessous, sa batterie en haut à gauche.
/// La pastille de cercle d'un ami se touche et ouvre « Notre cercle » (#24115) ; le reste de la cellule ouvre sa fiche.
/// Comparée sur ses valeurs : un rail qui ne change pas ne se redessine pas.
struct UnifiedMapRailCell: View, Equatable {
    let entry: UnifiedMapRailEntry
    let face: UnifiedMapPersonFace?
    /// Le nom écrit sous l'avatar : celui que je donne, sinon le nom affiché, sinon le pseudo ; « Moi » pour moi.
    let name: String?
    let myBattery: UnifiedMapSelfBattery?
    let onTap: () -> Void

    @Environment(\.avatarCircleLevels) private var circleLevels
    @Environment(\.avatarCircleTap) private var circleTap

    static func == (lhs: UnifiedMapRailCell, rhs: UnifiedMapRailCell) -> Bool {
        lhs.entry == rhs.entry && lhs.face == rhs.face && lhs.name == rhs.name && lhs.myBattery == rhs.myBattery
    }

    var body: some View {
        Button(action: onTap) {
            VStack(spacing: MeeshySpacing.xxs) {
                avatar
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                    .overlay {
                        if entry.isSelected {
                            Circle().strokeBorder(MeeshyColors.brandPrimary, lineWidth: MeeshyBorder.strong)
                        } else if entry.kind == .known {
                            Circle().strokeBorder(ThemeManager.shared.textSecondary,
                                                  style: StrokeStyle(lineWidth: MeeshyBorder.emphasis, dash: [4, 3]))
                        }
                    }
                nameLabel
            }
            .opacity(entry.kind == .ended ? MeeshyOpacity.heavy : 1)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(entry.isSelected ? [.isButton, .isSelected] : .isButton)
        .accessibilityActions { circleAction }
        .accessibilityIdentifier(UnifiedMapRailCell.identifier(of: entry.kind))
    }

    @ViewBuilder
    private var avatar: some View {
        let size = UnifiedMapPeopleRail.avatarSize
        if let face {
            let badges = AvatarBadgeLayout.wearing(face.ring, footprint: size)
            UnifiedMapPersonAvatar(userId: entry.id, face: face, size: size)
                // La pastille de cercle d'un ami prend le doigt ; le reste de l'avatar le laisse à la cellule.
                .allowsHitTesting(entry.kind == .person)
                .accessibilityHidden(true)
                .modifier(AvatarBatteryOverlay(userId: entry.kind == .person ? entry.id : nil, avatarSize: size,
                                               outerRadius: MeeshyAvatar.paintedOuterRadius(ring: face.ring, footprint: size)))
                .overlay {
                    if let myBattery {
                        UnifiedMapSelfBatteryGlyph(battery: myBattery, layout: badges).equatable()
                            .avatarBadge(in: .topLeading, of: badges, holding: .battery)
                    }
                }
        } else {
            Image(systemName: entry.kind == .me ? "location.fill" : "person.fill")
                .foregroundStyle(ThemeManager.shared.textSecondary)
                .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private var nameLabel: some View {
        if let name, !name.trimmingCharacters(in: .whitespaces).isEmpty {
            Text(verbatim: name)
                .meeshyScaledFont(MeeshyFont.captionSize, weight: entry.isSelected ? .bold : .semibold)
                .foregroundStyle(ThemeManager.shared.textPrimary)
                .lineLimit(1)
                .truncationMode(.tail)
                .minimumScaleFactor(0.85)
                .frame(width: UnifiedMapPeopleRail.width - MeeshySpacing.xs, height: UnifiedMapPeopleRail.nameHeight)
                .accessibilityHidden(true)
        }
    }

    /// « Voir notre cercle », offert à VoiceOver quand la pastille s'ouvre : l'avatar, lui, est muet dans la cellule.
    @ViewBuilder
    private var circleAction: some View {
        if entry.kind == .person, let circleTap, let level = circleLevels.level(for: entry.id) {
            Button(AvatarCircleBadge.openLabel) { circleTap.open(entry.id, level) }
        }
    }

    static func identifier(of kind: UnifiedMapRailEntry.Kind) -> String {
        switch kind {
        case .me: return "unifiedMap.rail.me"
        case .known: return "unifiedMap.rail.known"
        case .person, .ended: return "unifiedMap.rail.person"
        }
    }

    private var label: String {
        guard entry.kind != .me else { return UnifiedMapPeopleCopy.railMe }
        return face.map { $0.spoken.isEmpty ? $0.name : $0.spoken } ?? LocationMapCopy.someone
    }
}

/// MA batterie posée en haut à gauche de mon avatar, sur la carte et dans le rail (#24115) : la capsule d'un ami
/// (`AvatarBatteryBadge`), à la taille que la loi des badges donne à l'empreinte de l'avatar, le niveau écrit dans
/// l'icône quand la loi le permet. Sous son seuil, rien ne se peint. Le pourcentage est sur ma fiche.
struct UnifiedMapSelfBatteryGlyph: View, Equatable {
    let battery: UnifiedMapSelfBattery
    let layout: AvatarBadgeLayout

    var body: some View {
        if layout.drawsCornerBadge {
            AvatarBatteryBadge(level: battery.level, charging: battery.charging, tint: tint, layout: layout).equatable()
                .accessibilityHidden(true)
        }
    }

    private var tint: Color {
        switch battery.tone {
        case .charging: return MeeshyColors.success
        case .critical: return MeeshyColors.error
        case .low: return MeeshyColors.warning
        case .normal: return MeeshyColors.success
        }
    }
}
