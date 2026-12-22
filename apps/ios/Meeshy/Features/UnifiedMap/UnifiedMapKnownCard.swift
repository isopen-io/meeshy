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
    /// La demande, son issue rendue à la fiche qui la dit au-dessus du bouton (#25808), comme la fiche d'un ami.
    let onAsk: () async -> LocationAskNote
    let onWrite: (() -> Void)?
    let onCall: (() -> Void)?
    let onWithdraw: () -> Void
    /// Un Sang : son dernier relevé se date en jour et heure (#25070).
    var isBlood = false
    /// Une page de la rangée de fiches (#25070) : la rangée lui donne ses marges et sa hauteur, sans détentes.
    var isPage = false

    @State private var askNote: AnchoredOutcomeNote?
    @State private var asking = false

    /// La hauteur de la feuille : la carte reste visible au-dessus, et le cadrage s'y pose.
    static let height: CGFloat = 228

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
        return VStack(alignment: .leading, spacing: UnifiedMapSizing.cardSpacing) {
            HStack(spacing: MeeshySpacing.md) {
                UnifiedMapPersonAvatar(userId: pin.id, face: face, size: UnifiedMapSizing.cardAvatar)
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
                if canWithdraw { overflowMenu }
            }
            HStack(alignment: .top, spacing: MeeshySpacing.sm) {
                UnifiedMapCompactAction(title: LocationAskWording.action, systemImage: "location.magnifyingglass",
                                        tint: tint, action: { ask() })
                    .disabled(asking)
                    .modifier(AnchoredOutcomeNoteModifier(note: $askNote, alignment: .leading))
                    .accessibilityIdentifier("unifiedMap.known.ask")
                if let onWrite {
                    UnifiedMapCompactAction(title: LocationMapCopy.write, systemImage: "bubble.left", tint: tint,
                                            action: onWrite)
                        .accessibilityIdentifier("unifiedMap.known.write")
                }
                if let onCall {
                    UnifiedMapCompactAction(title: LocationMapCopy.call, systemImage: "phone", tint: tint,
                                            action: onCall)
                        .accessibilityIdentifier("unifiedMap.known.call")
                }
            }
        }
        .accessibilityIdentifier("unifiedMap.known.card")
    }

    private func ask() {
        guard !asking else { return }
        asking = true
        Task {
            askNote = AnchoredOutcomeNote(await onAsk())
            asking = false
        }
    }

    /// « Retirer ma position » est destructif : il vit derrière ⋯, au même dessin que la fiche d'une personne localisée
    /// (`UnifiedMapPersonCard.overflowMenu`), jamais en disque au repos (#25808, règle 2).
    private var overflowMenu: some View {
        Menu {
            Button(role: .destructive, action: onWithdraw) {
                Label(LocationKnownWording.withdraw, meeshySymbol: UnifiedMapPersonCard.symbol(of: .withdrawMine))
            }
            .accessibilityIdentifier("unifiedMap.known.withdraw")
        } label: {
            Image(systemName: "ellipsis")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(ThemeManager.shared.textSecondary)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(UnifiedMapPeopleCopy.more)
        .accessibilityIdentifier("unifiedMap.known.more")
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
}
