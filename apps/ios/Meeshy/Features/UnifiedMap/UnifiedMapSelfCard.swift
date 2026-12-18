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
/// plus fin, jusqu'à quand au plus tôt, et ce qui part AVEC ma position (batterie, point choisi). Mes Sangs me voient
/// d'office, en direct, sans aucun partage (#24113) : ils comptent parmi ceux qui me voient, chacun une fois. Le
/// fantôme me masque à tous, Sang compris : personne ne me voit et rien ne part, mais mes partages restent à gérer.
nonisolated struct UnifiedMapSelfCardModel: Equatable, Sendable {
    let viewers: [UnifiedMapSelfViewer]
    let finestPrecision: SharedLocationPrecision?
    let soonestEnd: Date?
    let sharesBattery: Bool
    let isFixedPoint: Bool
    /// Mes Sangs, qui me voient en direct ; aucun en fantôme.
    let bloods: Int
    /// Tous ceux qui me voient, partages et Sangs, chacun une fois ; personne en fantôme.
    let seenBy: Int
    let isGhost: Bool

    /// Un partage existe, donc se gère (même en fantôme, où il reprendra).
    var isShared: Bool { !viewers.isEmpty }

    static func make(shares: [UnifiedMapSelfShare], known: [ShareMyLocationRecipient], someone: String,
                     sharesBattery: Bool, isFixedPoint: Bool, bloods: [String] = [], isGhost: Bool = false,
                     now: Date) -> UnifiedMapSelfCardModel {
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
        let bloodIds = Set(bloods.map { $0.lowercased() })
        let seen = bloodIds.union(viewers.map { $0.id.lowercased() })
        let isVisible = !isGhost
        let order = SharedLocationPrecision.allCases
        return UnifiedMapSelfCardModel(
            viewers: viewers,
            finestPrecision: order.first { precision in viewers.contains { $0.precision == precision } },
            soonestEnd: viewers.compactMap(\.until).min(),
            sharesBattery: isVisible && sharesBattery && !viewers.isEmpty,
            isFixedPoint: isVisible && isFixedPoint && !viewers.isEmpty,
            bloods: isVisible ? bloodIds.count : 0,
            seenBy: isVisible ? seen.count : 0,
            isGhost: isGhost
        )
    }

    /// Ce qui suit, en petits signes, la ligne de ma fiche : ce que je montre et ce qui part avec, puis mes Sangs quand
    /// le compte en tête les mêle à mes partages. Rien en fantôme.
    var signals: [UnifiedMapSelfSignal] {
        guard !isGhost, isShared else { return [] }
        let precision = finestPrecision.map { [UnifiedMapSelfSignal.precision($0)] } ?? []
        let point: [UnifiedMapSelfSignal] = isFixedPoint ? [.fixedPoint] : []
        let battery: [UnifiedMapSelfSignal] = sharesBattery ? [.battery] : []
        let blood: [UnifiedMapSelfSignal] = bloods > 0 ? [.bloods(bloods)] : []
        return precision + point + battery + blood
    }

    private static func rank(_ circle: RelationLevel?) -> Int {
        circle.flatMap { RelationLevel.allCases.firstIndex(of: $0) } ?? -1
    }
}

/// Un signe de ma ligne : la précision montrée, le point choisi, la batterie qui part, mes Sangs.
nonisolated enum UnifiedMapSelfSignal: Equatable, Hashable, Sendable {
    case precision(SharedLocationPrecision)
    case fixedPoint
    case battery
    case bloods(Int)
}

/// Ce que ma fiche ou ma poignée dit de ma position : un glyphe et un mot à l'écran, la phrase pour VoiceOver.
nonisolated struct UnifiedMapSelfStatus: Equatable, Sendable {
    let systemImage: String?
    let text: String
    let spoken: String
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

    /// La ligne sous le titre de ma fiche : « (œil) 3 · jusqu'à 18:00 », « (goutte) 2 · en direct » quand seuls mes
    /// Sangs me voient, « (masques) En pause » en fantôme, « (œil barré) Personne », ou pourquoi ma position manque. Le
    /// compte est celui de TOUS ceux qui me voient. La précision ne s'y redit pas : un signe la suit. VoiceOver garde
    /// la phrase.
    static func headline(_ model: UnifiedMapSelfCardModel, given: UnifiedMapSelfAccess, locale: Locale) -> UnifiedMapSelfStatus {
        if let problem = access(given) {
            return UnifiedMapSelfStatus(systemImage: nil, text: problem, spoken: problem)
        }
        let seen = ProfileActionsCopy.positionStatus(recipients: model.seenBy, isGhost: model.isGhost, locale: locale)
        guard !model.isGhost, model.seenBy > 0 else {
            return UnifiedMapSelfStatus(systemImage: seen.systemImage, text: seen.text, spoken: seen.spoken)
        }
        guard model.isShared else {
            return UnifiedMapSelfStatus(systemImage: bloodSymbol, text: "\(seen.text) · \(live)",
                                        spoken: bloodsSeeMe(model.bloods))
        }
        let end = model.soonestEnd.map { until($0, locale: locale) } ?? untilStopped
        let bloods = model.bloods > 0 ? [bloodsSeeMe(model.bloods)] : []
        return UnifiedMapSelfStatus(systemImage: seen.systemImage, text: "\(seen.text) · \(end)",
                                    spoken: ([status(model, locale: locale)] + bloods).joined(separator: ", "))
    }

    /// Ce que ma poignée repliée dit : rien quand mes partages sont vus — « qui me voit », en tête de carte, le dit ;
    /// en fantôme ou quand seuls mes Sangs me voient, la capsule se tait, la poignée le dit.
    static func handleStatus(_ model: UnifiedMapSelfCardModel, given: UnifiedMapSelfAccess, locale: Locale) -> UnifiedMapSelfStatus? {
        guard access(given) != nil || model.isGhost || !model.isShared else { return nil }
        return headline(model, given: given, locale: locale)
    }

    static func viewerDetail(_ viewer: UnifiedMapSelfViewer, locale: Locale) -> String {
        let end = viewer.until.map { until($0, locale: locale) } ?? untilStopped
        return "\(LocationMapCopy.precisionWord(viewer.precision)) · \(end)"
    }

    /// La goutte du Sang, celle de mes Sangs qui me voient en direct.
    static let bloodSymbol = "drop.fill"

    static var live: String {
        String(localized: "unifiedMap.self.live", defaultValue: "en direct", bundle: .main)
    }

    static func bloodsSeeMe(_ count: Int) -> String {
        String(format: String(localized: "unifiedMap.self.bloodsSeeMe",
                              defaultValue: "Mes Sangs me voient en direct : %lld", bundle: .main), count)
    }

    /// Ce que VoiceOver dit des signes de ma ligne : ce que je montre, puis ce qui part avec.
    static func spoken(_ signals: [UnifiedMapSelfSignal]) -> String? {
        let shown = signals.compactMap { signal -> String? in
            switch signal {
            case .precision(let precision): return LocationMapCopy.precisionPill(precision)
            case .fixedPoint: return fixedPoint
            case .battery: return battery
            case .bloods: return nil
            }
        }
        return shown.isEmpty ? nil : ([Self.shown] + shown).joined(separator: ", ")
    }

    // MARK: - Les boutons de ma fiche : un mot court sous le disque, la phrase entière pour VoiceOver

    static var manageShort: String {
        String(localized: "unifiedMap.self.manageShort", defaultValue: "Gérer", bundle: .main)
    }

    static var enableShort: String {
        String(localized: "unifiedMap.self.enableShort", defaultValue: "Activer", bundle: .main)
    }

    static var ghost: String {
        String(localized: "unifiedMap.self.ghost", defaultValue: "Fantôme", bundle: .main)
    }

    static var conversation: String {
        String(localized: "unifiedMap.self.conversation", defaultValue: "Discussion", bundle: .main)
    }

    static var newConversation: String {
        String(localized: "unifiedMap.self.newConversation", defaultValue: "Créer une conversation", bundle: .main)
    }

    static var story: String {
        String(localized: "unifiedMap.self.story", defaultValue: "Story", bundle: .main)
    }

    static var newStory: String {
        String(localized: "unifiedMap.self.newStory", defaultValue: "Créer une story", bundle: .main)
    }
}

/// Ce que ma fiche sait faire : l'hôte fournit chaque geste. Un geste absent retire son bouton.
struct UnifiedMapSelfHandlers {
    /// Partager, ou régler le partage en cours (précision, durée, arrêt) : la feuille de partage.
    let onManage: () -> Void
    /// Régler le partage avec UNE personne.
    let onViewer: (String) -> Void
    let onStopAll: () -> Void
    let onSettings: () -> Void
    /// Replier la carte en sa poignée (VoiceOver ; au doigt, la rangée se tire vers le bas).
    let onFold: () -> Void
    /// Demander l'accès à ma position, ou ouvrir les réglages du système s'il a été refusé.
    let onEnableLocation: () -> Void
    /// Le fantôme : masquer ma position à tous, Sang compris, ou la rendre (#24113).
    let onGhost: () -> Void
    /// Quitter la carte pour écrire à quelqu'un de neuf, ou publier une story (#24113).
    let onNewConversation: (() -> Void)?
    let onNewStory: (() -> Void)?
}

/// MA FICHE, PREMIÈRE PAGE DE LA RANGÉE (#21420, #22199 ; demi-hauteur par #24113) : DEUX rangées, comme celle d'un
/// proche. En haut, moi, ma batterie en pour cent, et ce que ma position est — qui me voit (mes Sangs compris), jusqu'à
/// quand, ou « En pause » en fantôme — suivi de ce que je montre ; ⋯ porte qui me voit une à une, les réglages et
/// « Tout arrêter ». En bas, les boutons : activer ma position s'il le faut, partager ou gérer, le fantôme, une
/// conversation, une story. Ni distance, ni joindre : elle n'a rien d'une fiche d'ami.
struct UnifiedMapSelfCard: View {
    let model: UnifiedMapSelfCardModel
    let access: UnifiedMapSelfAccess
    let userId: String
    let face: UnifiedMapPersonFace
    let battery: UnifiedMapSelfBattery?
    /// Le fantôme change : son bouton attend la réponse.
    let isGhostBusy: Bool
    let handlers: UnifiedMapSelfHandlers

    @Environment(\.locale) private var locale

    static let avatarSize: CGFloat = UnifiedMapSizing.cardAvatar
    private var theme: ThemeManager { ThemeManager.shared }
    private var tint: Color { MeeshyColors.brandPrimary }

    var body: some View {
        VStack(alignment: .leading, spacing: UnifiedMapSizing.cardSpacing) {
            header
            actions
        }
        .accessibilityIdentifier("unifiedMap.self.card")
    }

    // MARK: - Moi, ma batterie, ce que ma position est

    private var header: some View {
        let status = UnifiedMapSelfCopy.headline(model, given: access, locale: locale)
        return HStack(alignment: .center, spacing: MeeshySpacing.md) {
            UnifiedMapPersonAvatar(userId: userId, face: face, size: Self.avatarSize)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                HStack(spacing: MeeshySpacing.sm) {
                    Text(verbatim: UnifiedMapSelfCopy.title)
                        .font(.headline)
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(1)
                    if let battery {
                        batteryMark(battery)
                    }
                }
                statusLine(status)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken(status))
            .accessibilityAction(named: Text(verbatim: UnifiedMapSelfCopy.fold)) { handlers.onFold() }
            overflowMenu
        }
    }

    /// Ce que VoiceOver dit de ma fiche : le titre, ma position, ce que je montre, ma batterie.
    private func spoken(_ status: UnifiedMapSelfStatus) -> String {
        let said: [String?] = [UnifiedMapSelfCopy.title, status.spoken, UnifiedMapSelfCopy.spoken(model.signals),
                               battery.map { UnifiedMapSelfCopy.batteryLevel($0.percent(locale: locale)) }]
        return said.compactMap { $0 }.joined(separator: ", ")
    }

    /// Ma batterie, juste après le titre : son glyphe et « 80 % » — ce que l'avatar ne peut pas écrire.
    private func batteryMark(_ battery: UnifiedMapSelfBattery) -> some View {
        HStack(spacing: MeeshySpacing.xxs) {
            Image(systemName: battery.systemImage)
            Text(verbatim: battery.percent(locale: locale))
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(theme.textSecondary)
        .fixedSize()
    }

    private func statusLine(_ status: UnifiedMapSelfStatus) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.xs) {
                if let systemImage = status.systemImage {
                    Image(systemName: systemImage)
                }
                Text(verbatim: status.text).lineLimit(1)
            }
            .layoutPriority(1)
            ForEach(model.signals, id: \.self) { signal in
                signalView(signal)
            }
        }
        .font(.footnote)
        .foregroundStyle(theme.textSecondary)
    }

    @ViewBuilder
    private func signalView(_ signal: UnifiedMapSelfSignal) -> some View {
        switch signal {
        case .precision(let precision):
            HStack(spacing: MeeshySpacing.xxs) {
                Image(systemName: "scope")
                Text(verbatim: LocationMapCopy.precisionPill(precision))
            }
            .foregroundStyle(tint)
            .lineLimit(1)
        case .fixedPoint:
            Image(systemName: MeeshySymbol.pin).foregroundStyle(tint)
        case .battery:
            Image(systemName: "battery.50").foregroundStyle(tint)
        case .bloods(let count):
            HStack(spacing: MeeshySpacing.xxs) {
                Image(systemName: UnifiedMapSelfCopy.bloodSymbol)
                Text(verbatim: count.formatted(.number.locale(locale)))
            }
            .foregroundStyle(LocationMapTint.color(for: .blood))
            .fixedSize()
        }
    }

    /// ⋯ : qui me voit, une personne à la fois (la toucher règle le partage avec elle), les réglages de ce qui part
    /// avec ma position, et « Tout arrêter ».
    private var overflowMenu: some View {
        Menu {
            if model.isShared {
                Menu {
                    ForEach(model.viewers) { viewer in
                        Button(action: { handlers.onViewer(viewer.id) }) {
                            Text(verbatim: viewer.name)
                            Text(verbatim: UnifiedMapSelfCopy.viewerDetail(viewer, locale: locale))
                        }
                    }
                } label: {
                    Label(UnifiedMapSelfCopy.viewers, systemImage: "eye")
                }
            }
            Button(action: handlers.onSettings) {
                Label(UnifiedMapSelfCopy.settings, systemImage: "gearshape")
            }
            if model.isShared {
                Button(role: .destructive, action: handlers.onStopAll) {
                    Label(UnifiedMapSelfCopy.stopAll, systemImage: "stop.circle")
                }
            }
        } label: {
            Image(systemName: "ellipsis")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.textSecondary)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(UnifiedMapPeopleCopy.more)
        .accessibilityIdentifier("unifiedMap.self.more")
    }

    // MARK: - Les boutons sous le pouce

    private var actions: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.sm) {
            if access.offersToEnable {
                UnifiedMapCompactAction(title: UnifiedMapSelfCopy.enableShort, systemImage: "location.fill", tint: tint,
                                        label: UnifiedMapSelfCopy.enableLocation, action: handlers.onEnableLocation)
                    .accessibilityIdentifier("unifiedMap.self.enableLocation")
            }
            UnifiedMapCompactAction(
                title: model.isShared ? UnifiedMapSelfCopy.manageShort : ProfileActionsCopy.positionShare,
                systemImage: MeeshySymbol.pin, tint: tint,
                label: model.isShared ? UnifiedMapSelfCopy.manage : LocationMapCopy.shareMyPosition,
                action: handlers.onManage)
                .accessibilityIdentifier("unifiedMap.self.manage")
            UnifiedMapCompactAction(
                title: UnifiedMapSelfCopy.ghost, systemImage: model.isGhost ? "theatermasks.fill" : "theatermasks",
                tint: model.isGhost ? MeeshyColors.warning : tint, label: BloodLocationCopy.ghostTitle,
                value: ToggleStateLabel.text(isActive: model.isGhost), hint: ProfileActionsCopy.ghostSubtitle,
                action: handlers.onGhost)
                .disabled(isGhostBusy)
                .accessibilityIdentifier("unifiedMap.self.ghost")
            if let onNewConversation = handlers.onNewConversation {
                UnifiedMapCompactAction(title: UnifiedMapSelfCopy.conversation, systemImage: "square.and.pencil",
                                        tint: tint, label: UnifiedMapSelfCopy.newConversation, action: onNewConversation)
                    .accessibilityIdentifier("unifiedMap.self.newConversation")
            }
            if let onNewStory = handlers.onNewStory {
                UnifiedMapCompactAction(title: UnifiedMapSelfCopy.story, systemImage: "plus.circle", tint: tint,
                                        label: UnifiedMapSelfCopy.newStory, action: onNewStory)
                    .accessibilityIdentifier("unifiedMap.self.newStory")
            }
        }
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
                    MeeshyGlassButton(systemImage: "xmark", label: UnifiedMapSelfCopy.close,
                                      size: UnifiedMapSizing.chromeButton,
                                      action: { dismiss() })
                }
            }
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("unifiedMap.self.settingsSheet")
    }
}
