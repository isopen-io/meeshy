import SwiftUI
import MeeshySDK
import MeeshyUI

/// LA FICHE D'UN AMI DONT JE CONNAIS LA DERNIÈRE POSITION (#24949), ouverte depuis le rail : qui, depuis quand, et ce
/// que je peux faire — lui redemander où il est, lui écrire, l'appeler, ou retirer ma position de chez lui. Ce n'est pas
/// une position en direct : l'âge le dit, et l'horloge avance à la minute.
struct UnifiedMapKnownCard: View {
    let pin: LocationKnownPin
    let face: UnifiedMapPersonFace
    /// Ma position exacte est chez cette personne : « Retirer ma position » s'offre.
    let canWithdraw: Bool
    let onAsk: () -> Void
    let onWrite: (() -> Void)?
    let onCall: (() -> Void)?
    let onWithdraw: () -> Void
    /// Un Sang : son dernier relevé se date en jour et heure (#25070).
    var isBlood = false
    /// Une page de la rangée de fiches (#25070) : la rangée lui donne ses marges et sa hauteur, sans détentes.
    var isPage = false

    /// La hauteur de la feuille : la carte reste visible au-dessus, et le cadrage s'y pose.
    static let height: CGFloat = 228
    static let avatarSize: CGFloat = 52

    private var accentColor: String { DynamicColorGenerator.profileAccentHex(userId: pin.id, name: pin.name) }

    @ViewBuilder
    var body: some View {
        if isPage {
            content
        } else {
            content
                .padding(MeeshySpacing.xl)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .presentationDetents([.height(Self.height)])
                .presentationDragIndicator(.visible)
        }
    }

    private var content: some View {
        let tint = Color(hex: accentColor)
        return VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
            HStack(spacing: MeeshySpacing.md) {
                UnifiedMapPersonAvatar(userId: pin.id, face: face, size: Self.avatarSize)
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(verbatim: pin.name)
                        .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold))
                        .foregroundStyle(ThemeManager.shared.textPrimary)
                        .lineLimit(1)
                    TimelineView(.periodic(from: .now, by: 60)) { context in
                        Label(UnifiedMapKnownCopy.lastSeen(
                                UnifiedMapKnownCopy.age(at: pin.at, now: context.date, isBlood: isBlood)),
                              systemImage: "clock")
                            .meeshyScaledFont(MeeshyFont.footnoteSize)
                            .foregroundStyle(ThemeManager.shared.textSecondary)
                            .lineLimit(2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
            }
            HStack(alignment: .top, spacing: MeeshySpacing.sm) {
                UnifiedMapCompactAction(title: LocationAskWording.action, systemImage: "location.magnifyingglass",
                                        tint: tint, action: onAsk)
                    .accessibilityIdentifier("unifiedMap.known.ask")
                if let onWrite {
                    UnifiedMapCompactAction(title: LocationMapCopy.write, systemImage: "bubble.left.fill", tint: tint,
                                            action: onWrite)
                        .accessibilityIdentifier("unifiedMap.known.write")
                }
                if let onCall {
                    UnifiedMapCompactAction(title: LocationMapCopy.call, systemImage: "phone.fill", tint: tint,
                                            action: onCall)
                        .accessibilityIdentifier("unifiedMap.known.call")
                }
                if canWithdraw {
                    UnifiedMapCompactAction(title: UnifiedMapKnownCopy.withdrawShort, systemImage: "location.slash",
                                            tint: MeeshyColors.error, label: LocationKnownWording.withdraw,
                                            action: onWithdraw)
                        .accessibilityIdentifier("unifiedMap.known.withdraw")
                }
            }
        }
        .accessibilityIdentifier("unifiedMap.known.card")
    }
}

/// Les mots de la fiche d'une dernière position connue (sept langues dans `Localizable.xcstrings`).
enum UnifiedMapKnownCopy {
    /// Depuis quand : en jour et heure pour un Sang, dont le serveur garde la position (#25070) ; sinon l'âge relatif.
    static func age(at: Date, now: Date, isBlood: Bool) -> String {
        isBlood ? LocationDayTime.text(at, now: now) : LocationKnownAge.text(since: at, now: now)
    }

    /// « Dernière position connue · il y a 3 h ».
    static func lastSeen(_ age: String) -> String {
        String(format: String(localized: "unifiedMap.known.lastSeen", defaultValue: "Dernière position connue · %@",
                              bundle: .main), age)
    }

    static var withdrawShort: String {
        String(localized: "unifiedMap.known.withdrawShort", defaultValue: "Retirer", bundle: .main)
    }
}
