import SwiftUI
import MeeshySDK
import MeeshyUI

/// La batterie sur la fiche d'une personne (#14147), dès Proche :
/// 1. le détail de SA batterie pendant un épisode (rien hors épisode) ;
/// 2. au Sang, « Tu as la charge ? » — mon niveau joint, limité par la passerelle ;
/// 3. MON partage avec elle : à Proche, offert UNE fois, case non cochée ; entre Sangs, actif d'office et coupable.
struct ProfileBatteryRow: View {
    @StateObject private var viewModel: ProfileBatteryViewModel
    let displayName: String
    let canPull: Bool
    let asksConsent: Bool
    /// Faux sous « Son téléphone » (#19433) : la tuile Batterie dit déjà son relevé.
    let showsDetail: Bool
    let tint: Color
    private var theme: ThemeManager { ThemeManager.shared }

    init(userId: String, displayName: String, canPull: Bool, asksConsent: Bool, showsDetail: Bool = true,
         tint: Color = MeeshyColors.indigo500) {
        _viewModel = StateObject(wrappedValue: ProfileBatteryViewModel(
            userId: userId,
            service: BatteryService.shared,
            consent: UserDefaultsBatteryConsentMemory.shared,
            viewerId: { AuthManager.shared.currentUser?.id }
        ))
        self.displayName = displayName
        self.canPull = canPull
        self.asksConsent = asksConsent
        self.showsDetail = showsDetail
        self.tint = tint
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if showsDetail {
                BatteryDetailSection(userId: viewModel.userId)
            }
            if canPull {
                pullRow
            }
            if viewModel.showsConsentOffer {
                consentOffer
            } else if let settings = viewModel.settings, settings.lockedByLevel != true {
                shareToggle(settings)
            }
        }
        .task(id: viewModel.userId) { await viewModel.load(asksConsent: asksConsent) }
        .adaptiveOnChange(of: viewModel.notice) { _, new in
            guard let new else { return }
            FeedbackToastManager.shared.showError(new)
            viewModel.notice = nil
        }
    }

    private var pullRow: some View {
        HStack(spacing: MeeshySpacing.md) {
            Text(viewModel.askState == .requested ? BatteryAskWording.requested : BatteryAskWording.explain)
                .font(.footnote)
                .foregroundStyle(theme.textSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
            MeeshyButton(BatteryAskWording.action, systemImage: "battery.100.bolt", kind: .tinted, size: .s36,
                         tint: tint) {
                Task { if let outcome = await viewModel.askCharge() { GestureOutcomePill.show(outcome) } }
            }
            .disabled(viewModel.askState != .idle)
            .accessibilityHint(BatteryAskWording.hint(name: displayName))
            .accessibilityIdentifier("battery.ask")
        }
    }

    private var consentOffer: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(BatteryProfileWording.consentTitle(name: displayName))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.textPrimary)
            Text(BatteryProfileWording.consentBody)
                .font(.footnote)
                .foregroundStyle(theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            MeeshyToggleRow(BatteryProfileWording.shareWith(name: displayName),
                            accessory: .checkbox(isChecked: viewModel.consentChecked), tint: tint) {
                viewModel.consentChecked.toggle()
            }
            .accessibilityIdentifier("battery.consent.checkbox")
            MeeshyButton(BatteryProfileWording.consentConfirm(isChecked: viewModel.consentChecked, name: displayName),
                         kind: .primary, size: .s44, width: .fill) {
                Task { await viewModel.answerConsent() }
            }
            .meeshyMotion(.morph, value: viewModel.consentChecked)
            .accessibilityIdentifier("battery.consent.confirm")
        }
        .padding(MeeshySpacing.md)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme, tint: tint)
    }

    private func shareToggle(_ settings: BatteryPersonSettings) -> some View {
        MeeshyToggleRow(BatteryProfileWording.shareWith(name: displayName), systemImage: "battery.25",
                        subtitle: BatteryProfileWording.shareFootnote,
                        accessory: .toggle(isOn: settings.isShared), tint: tint) {
            Task { await viewModel.setShared(!settings.isShared) }
        }
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
        .accessibilityIdentifier("battery.share.person")
    }
}

/// La mémoire de l'offre de partage, par compte et par personne (aucune donnée sensible).
final class UserDefaultsBatteryConsentMemory: BatteryConsentRemembering {
    static let shared = UserDefaultsBatteryConsentMemory()
    private let defaults: UserDefaults

    nonisolated deinit {}

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    func wasOffered(viewerId: String, peerId: String) -> Bool {
        defaults.bool(forKey: Self.key(viewerId, peerId))
    }

    func markOffered(viewerId: String, peerId: String) {
        defaults.set(true, forKey: Self.key(viewerId, peerId))
    }

    private static func key(_ viewerId: String, _ peerId: String) -> String {
        "me.meeshy.battery.consentOffered.\(viewerId).\(peerId)"
    }
}

/// Les mots de la batterie sur une fiche.
enum BatteryProfileWording {
    static func shareWith(name: String) -> String {
        String(format: String(localized: "battery.share.with", defaultValue: "Partager ma batterie avec %@", bundle: .main), name)
    }
    static var shareFootnote: String {
        String(localized: "battery.share.footnote", defaultValue: "Seulement quand elle est basse, jamais au-dessus du seuil bas", bundle: .main)
    }
    static func consentTitle(name: String) -> String {
        String(format: String(localized: "battery.consent.title", defaultValue: "%@ est maintenant un Proche", bundle: .main), name)
    }
    static var consentBody: String {
        String(localized: "battery.consent.body", defaultValue: "Tu peux lui montrer quand ta batterie est basse, pour qu'il sache pourquoi tu ne réponds plus. Ce réglage reste modifiable ici.", bundle: .main)
    }
    /// « Continuer » cachait ce qu'il faisait, alors que l'offre ne revient jamais (`markOffered`) : le bouton dit
    /// la conséquence de la case, telle qu'elle est cochée à l'instant.
    static func consentConfirm(isChecked: Bool, name: String) -> String {
        isChecked
            ? String(format: String(localized: "battery.consent.confirm.share", defaultValue: "Partager avec %@", bundle: .main), name)
            : String(localized: "battery.consent.confirm.skip", defaultValue: "Ne pas partager", bundle: .main)
    }
}
