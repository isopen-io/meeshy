import SwiftUI
import MeeshySDK
import MeeshyUI

/// Un partage de MA position, tel que le registre le tient : avec qui, à quelle précision, jusqu'à quand (`nil` :
/// jusqu'à ce que je l'arrête).
nonisolated struct UnifiedMapSelfShare: Equatable, Sendable {
    let userId: String
    let precision: SharedLocationPrecision
    let until: Date?
}

/// Une personne qui voit ma position, sur ma fiche.
nonisolated struct UnifiedMapSelfViewer: Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let avatarURL: String?
    let circle: RelationLevel?
    let precision: SharedLocationPrecision
    let until: Date?
}

/// MA FICHE (#21420), hors de la vue : qui me voit (du cercle le plus proche au plus lointain), à quelle précision au
/// plus fin, jusqu'à quand au plus tôt, et ce qui part AVEC ma position (batterie, point choisi). Sans personne qui me
/// voit, rien ne part : la fiche le dit et ne montre aucune donnée.
nonisolated struct UnifiedMapSelfCardModel: Equatable, Sendable {
    let viewers: [UnifiedMapSelfViewer]
    let finestPrecision: SharedLocationPrecision?
    let soonestEnd: Date?
    let sharesBattery: Bool
    let isFixedPoint: Bool

    var isShared: Bool { !viewers.isEmpty }

    static func make(shares: [UnifiedMapSelfShare], known: [ShareMyLocationRecipient], someone: String,
                     sharesBattery: Bool, isFixedPoint: Bool, now: Date) -> UnifiedMapSelfCardModel {
        let knownById = Dictionary(known.map { ($0.userId.lowercased(), $0) }, uniquingKeysWith: { first, _ in first })
        let live = shares.filter { share in share.until.map { $0 > now } ?? true }
        let viewers = live.map { share -> UnifiedMapSelfViewer in
            let person = knownById[share.userId.lowercased()]
            return UnifiedMapSelfViewer(id: share.userId, name: person?.name ?? someone, avatarURL: person?.avatarURL,
                                        circle: person?.circle, precision: share.precision, until: share.until)
        }
        .sorted { lhs, rhs in
            let left = rank(lhs.circle), right = rank(rhs.circle)
            return left == right ? (lhs.name, lhs.id) < (rhs.name, rhs.id) : left > right
        }
        let order = SharedLocationPrecision.allCases
        return UnifiedMapSelfCardModel(
            viewers: viewers,
            finestPrecision: order.first { precision in viewers.contains { $0.precision == precision } },
            soonestEnd: viewers.compactMap(\.until).min(),
            sharesBattery: sharesBattery && !viewers.isEmpty,
            isFixedPoint: isFixedPoint && !viewers.isEmpty
        )
    }

    private static func rank(_ circle: RelationLevel?) -> Int {
        circle.flatMap { RelationLevel.allCases.firstIndex(of: $0) } ?? -1
    }
}

/// Les mots de ma fiche.
enum UnifiedMapSelfCopy {
    static var title: String {
        String(localized: "unifiedMap.self.title", defaultValue: "Ma position", bundle: .main)
    }

    static var close: String {
        String(localized: "unifiedMap.self.close", defaultValue: "Fermer ma fiche", bundle: .main)
    }

    static var fold: String {
        String(localized: "unifiedMap.self.fold", defaultValue: "Replier ma carte", bundle: .main)
    }

    static var enableLocation: String {
        String(localized: "unifiedMap.self.enableLocation", defaultValue: "Activer ma position", bundle: .main)
    }

    static func batteryLevel(_ percent: String) -> String {
        String(format: String(localized: "unifiedMap.self.batteryLevel", defaultValue: "Ma batterie : %@",
                              bundle: .main), percent)
    }

    /// Sans ma position, la ligne sous le titre dit pourquoi, et la carte propose de l'activer.
    static func access(_ access: UnifiedMapSelfAccess) -> String? {
        switch access {
        case .located: return nil
        case .locating:
            return String(localized: "unifiedMap.self.locating", defaultValue: "Recherche de ta position…",
                          bundle: .main)
        case .askable:
            return String(localized: "unifiedMap.self.askable",
                          defaultValue: "Active ta position pour te voir sur la carte", bundle: .main)
        case .refused:
            return String(localized: "unifiedMap.self.refused",
                          defaultValue: "Position non autorisée · active-la dans les réglages", bundle: .main)
        }
    }

    static var open: String {
        String(localized: "unifiedMap.self.open", defaultValue: "Ouvrir ma fiche", bundle: .main)
    }

    static var viewers: String {
        String(localized: "unifiedMap.self.viewers", defaultValue: "Qui me voit", bundle: .main)
    }

    static var shown: String {
        String(localized: "unifiedMap.self.shown", defaultValue: "Ce que je montre", bundle: .main)
    }

    static var fixedPoint: String {
        String(localized: "unifiedMap.self.fixedPoint", defaultValue: "Un point choisi", bundle: .main)
    }

    static var battery: String {
        String(localized: "unifiedMap.self.battery", defaultValue: "Batterie", bundle: .main)
    }

    static var untilStopped: String {
        String(localized: "unifiedMap.self.untilStopped", defaultValue: "jusqu'à l'arrêt", bundle: .main)
    }

    static func until(_ date: Date, locale: Locale) -> String {
        let hour = date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(locale))
        return String(format: String(localized: "unifiedMap.self.until", defaultValue: "jusqu'à %@", bundle: .main), hour)
    }

    static var manage: String {
        String(localized: "unifiedMap.self.manage", defaultValue: "Gérer le partage", bundle: .main)
    }

    static var stopAll: String {
        String(localized: "unifiedMap.self.stopAll", defaultValue: "Tout arrêter", bundle: .main)
    }

    static var settings: String {
        String(localized: "unifiedMap.self.settings", defaultValue: "Réglages", bundle: .main)
    }

    /// La ligne sous le titre : à qui, à quelle précision, jusqu'à quand ; ou « visible par personne ».
    static func status(_ model: UnifiedMapSelfCardModel, locale: Locale) -> String {
        guard model.isShared else { return LocationMapCopy.nobodySeesMe }
        let precision = model.finestPrecision.map { LocationMapCopy.precisionPill($0) }
        let end = model.soonestEnd.map { until($0, locale: locale) } ?? untilStopped
        return ([LocationMapCopy.seenBy(model.viewers.count)] + [precision].compactMap { $0 } + [end])
            .joined(separator: " · ")
    }

    static func viewerDetail(_ viewer: UnifiedMapSelfViewer, locale: Locale) -> String {
        let end = viewer.until.map { until($0, locale: locale) } ?? untilStopped
        return "\(LocationMapCopy.precisionWord(viewer.precision)) · \(end)"
    }
}

/// Ce que ma fiche sait faire : l'hôte fournit chaque geste.
struct UnifiedMapSelfHandlers {
    /// Partager, ou régler le partage en cours (précision, durée, arrêt) : la feuille de partage.
    let onManage: () -> Void
    /// Régler le partage avec UNE personne.
    let onViewer: (String) -> Void
    let onStopAll: () -> Void
    let onSettings: () -> Void
    /// Replier la carte en sa poignée.
    let onFold: () -> Void
    /// Demander l'accès à ma position, ou ouvrir les réglages du système s'il a été refusé.
    let onEnableLocation: () -> Void
}

/// MA CARTE DE CONFIGURATION, posée d'office en bas de la carte (#21420, #22199) : ce que je partage et avec qui, ce
/// qui part avec, les réglages sous le pouce, et sans ma position de quoi l'activer. Elle se replie par son chevron ou
/// en la glissant vers le bas. Elle n'a rien d'une fiche d'ami : ni distance, ni joindre.
struct UnifiedMapSelfCard: View {
    let model: UnifiedMapSelfCardModel
    let access: UnifiedMapSelfAccess
    let userId: String
    let face: UnifiedMapPersonFace
    let faces: [String: UnifiedMapPersonFace]
    let handlers: UnifiedMapSelfHandlers

    @Environment(\.locale) private var locale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Ma fiche tirée vers le bas : elle suit le doigt, et revient si on relâche avant les trois quarts.
    @State private var pull: Double = 0

    static let avatarSize: CGFloat = 48
    static let viewerAvatarSize: CGFloat = 36
    private var theme: ThemeManager { ThemeManager.shared }
    private var tint: Color { MeeshyColors.brandPrimary }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            header
                .contentShape(Rectangle())
                .gesture(foldGesture)
            if model.isShared {
                viewersRow
                shownRow
            }
            actions
        }
        .padding(MeeshySpacing.lg)
        .frame(maxWidth: CGFloat(UnifiedMapCardRow.maximumCardWidth))
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme)
        .offset(y: CGFloat(pull))
        .accessibilityIdentifier("unifiedMap.self.card")
    }

    /// Tirer l'en-tête vers le bas : ma fiche suit le doigt ; relâchée au-delà des trois quarts, elle se replie.
    private var foldGesture: some Gesture {
        DragGesture(minimumDistance: MeeshySpacing.lg, coordinateSpace: .global)
            .onChanged { drag in
                pull = UnifiedMapPull.offset(translationX: Double(drag.translation.width),
                                             translationY: Double(drag.translation.height))
            }
            .onEnded { _ in
                let commits = UnifiedMapPull.commits(offset: pull)
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { pull = 0 }
                guard commits else { return }
                handlers.onFold()
            }
    }

    private var header: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            UnifiedMapPersonAvatar(userId: userId, face: face, size: Self.avatarSize)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(verbatim: UnifiedMapSelfCopy.title)
                    .font(.headline)
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)
                Text(verbatim: UnifiedMapSelfCopy.access(access) ?? UnifiedMapSelfCopy.status(model, locale: locale))
                    .font(.footnote)
                    .foregroundStyle(theme.textSecondary)
                    .lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            MeeshyGlassButton(systemImage: "chevron.down", label: UnifiedMapSelfCopy.fold, size: .s44,
                              action: handlers.onFold)
                .accessibilityIdentifier("unifiedMap.self.fold")
        }
    }

    /// Qui me voit, une personne par ligne (#21560) : son avatar complet (décor, présence, humeur, pastille de
    /// cercle), son nom, ce qu'elle voit et jusqu'à quand, et son cercle. La toucher règle le partage avec elle.
    private var viewersRow: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            sectionTitle(UnifiedMapSelfCopy.viewers)
            ScrollView(.vertical, showsIndicators: model.viewers.count > Self.visibleViewers) {
                VStack(spacing: 0) {
                    ForEach(Array(model.viewers.enumerated()), id: \.element.id) { index, viewer in
                        viewerCell(viewer, showsDivider: index < model.viewers.count - 1)
                    }
                }
            }
            .frame(maxHeight: Self.viewerListMaximumHeight)
            .fixedSize(horizontal: false, vertical: model.viewers.count <= Self.visibleViewers)
        }
    }

    static let visibleViewers = 4
    static var viewerListMaximumHeight: CGFloat { CGFloat(visibleViewers) * (viewerAvatarSize + MeeshySpacing.md) }

    private func viewerCell(_ viewer: UnifiedMapSelfViewer, showsDivider: Bool) -> some View {
        MeeshyPersonRow(
            title: viewer.name,
            subtitle: UnifiedMapSelfCopy.viewerDetail(viewer, locale: locale),
            size: .regular,
            showsDivider: showsDivider,
            onPress: { handlers.onViewer(viewer.id) },
            avatar: {
                UnifiedMapPersonAvatar(
                    userId: viewer.id,
                    face: faces[viewer.id] ?? UnifiedMapPersonFace(name: viewer.name, avatarURL: viewer.avatarURL),
                    size: Self.viewerAvatarSize)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            },
            trailing: { circleBadge(viewer.circle) })
            .accessibilityIdentifier("unifiedMap.self.viewer.\(viewer.id)")
    }

    @ViewBuilder
    private func circleBadge(_ circle: RelationLevel?) -> some View {
        if let circle {
            MeeshyBadge(.label(CircleLevelNames.title(of: circle)),
                        leading: .systemImage(PersonLocationCard.circleSymbol(circle)),
                        surface: .outline, tint: LocationMapTint.color(for: circle), size: .s28)
        }
    }

    private var shownRow: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            sectionTitle(UnifiedMapSelfCopy.shown)
            HStack(spacing: MeeshySpacing.sm) {
                if let precision = model.finestPrecision {
                    MeeshyBadge(.label(LocationMapCopy.precisionPill(precision)), leading: .systemImage("scope"),
                                surface: .outline, tint: tint, size: .s28)
                }
                if model.isFixedPoint {
                    MeeshyBadge(.label(UnifiedMapSelfCopy.fixedPoint), leading: .systemImage(MeeshySymbol.pin),
                                surface: .outline, tint: tint, size: .s28)
                }
                if model.sharesBattery {
                    MeeshyBadge(.label(UnifiedMapSelfCopy.battery), leading: .systemImage("battery.50"),
                                surface: .outline, tint: tint, size: .s28)
                }
            }
        }
    }

    private var actions: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.sm) {
            if access.offersToEnable {
                MeeshyLabeledAction(title: UnifiedMapSelfCopy.enableLocation, systemImage: "location.fill", tint: tint,
                                    action: handlers.onEnableLocation)
                    .accessibilityIdentifier("unifiedMap.self.enableLocation")
            }
            MeeshyLabeledAction(title: model.isShared ? UnifiedMapSelfCopy.manage : LocationMapCopy.shareMyPosition,
                                systemImage: MeeshySymbol.pin, tint: tint, action: handlers.onManage)
                .accessibilityIdentifier("unifiedMap.self.manage")
            if model.isShared {
                MeeshyLabeledAction(title: UnifiedMapSelfCopy.stopAll, systemImage: "stop.circle",
                                    tint: MeeshyColors.error, action: handlers.onStopAll)
                    .accessibilityIdentifier("unifiedMap.self.stopAll")
            }
            MeeshyLabeledAction(title: UnifiedMapSelfCopy.settings, systemImage: "gearshape", tint: tint,
                                action: handlers.onSettings)
                .accessibilityIdentifier("unifiedMap.self.settings")
        }
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.caption.weight(.semibold))
            .foregroundStyle(theme.textSecondary)
            .accessibilityAddTraits(.isHeader)
    }
}

/// LES RÉGLAGES DE MA POSITION (#21561), ouverts par la roue de ma fiche sans quitter la carte : ce qui part avec ma
/// position — batterie, joignabilité, inactivité, appel, heure locale, chute, sommeil, mouvement. Les mêmes sections
/// que « Ce que je partage avec mes proches » de mon profil, jamais redessinées.
struct UnifiedMapLocationSettingsSheet: View {
    @Environment(\.dismiss) private var dismiss

    private let accent = MeeshyColors.brandPrimaryHex

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    BatterySharingSettingsSection(accentColor: accent)
                    PhoneReachabilitySharingSettingsSection(accentColor: accent)
                    InactivityCheckSettingsSection(accentColor: accent)
                    PhoneCallSharingSettingsSection(accentColor: accent)
                    LocalTimeSharingSettingsSection(accentColor: accent)
                    FallConsentSettingsSection(accentColor: accent)
                    SleepConsentSettingsSection(accentColor: accent)
                    MotionSharingSettingsSection(accentColor: accent)
                }
                .padding(MeeshySpacing.lg)
            }
            .navigationTitle(ProfileActionsCopy.sharingTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    MeeshyGlassButton(systemImage: "xmark", label: UnifiedMapSelfCopy.close, size: .s44,
                                      action: { dismiss() })
                }
            }
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("unifiedMap.self.settingsSheet")
    }
}
