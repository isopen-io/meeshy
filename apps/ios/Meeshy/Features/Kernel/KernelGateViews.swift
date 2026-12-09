import MeeshySDK
import MeeshyUI
import SwiftUI

/// N3 + N5 — ouverture, avec les essais restants, et le dernier avertissement.
struct KernelUnlockView: View {
    @ObservedObject var model: KernelVaultModel
    let info: KernelLockInfo
    var category: KernelCategory?
    /// « Annuler » du dernier avertissement : rendu à l'hôte.
    let onCancel: () -> Void
    var onOpened: () -> Void = {}
    @State private var rejection = 0
    @State private var warning: String?
    @State private var confirmedLastChance = false
    @Environment(\.composerPanelNeeds) private var panelNeeds
    @Environment(\.kernelUnlockIsForKeeping) private var forKeeping

    var body: some View {
        if info.nextFailureDestroys && !confirmedLastChance {
            KernelFinalWarningView(onContinue: { confirmedLastChance = true }, onCancel: onCancel)
        } else {
            KernelPinPad(
                title: Self.title(category: category, forKeeping: forKeeping),
                subtitle: Self.remaining(info) ?? Self.createdNotice(createdWhileLeaving: model.createdWhileLeaving, unconfirmed: model.creationUnconfirmed) ?? String(localized: "kernel.unlock.prompt", defaultValue: "Saisis ton code"),
                warning: warning,
                minimumLength: 6,
                isWorking: model.isWorking,
                rejection: rejection,
                onSubmit: submit)
            // K1 — le pavé entier tient dans le panneau : il monte à sa grande hauteur.
            .onAppear { panelNeeds?(.large) }
        }
    }

    /// G6 nomme le CODE qu'on saisit pour garder (« Ton code Kernel ») ; N3,
    /// le coffre qu'on ouvre (« Ton Kernel »).
    static func title(category: KernelCategory?, forKeeping: Bool = false) -> String {
        if let category {
            return String(localized: "kernel.unlock.category", defaultValue: "Code de \(KernelCategoryLabel.title(category))")
        }
        guard forKeeping else { return String(localized: "kernel.unlock.title", defaultValue: "Ton Kernel") }
        return String(localized: "kernel.unlock.title.keep", defaultValue: "Ton code Kernel")
    }

    /// Une création non confirmée ne se dit jamais « la tienne » : le Kernel
    /// trouvé peut avoir été créé sur un autre appareil au même moment, et
    /// chaque code faux compte sur l'échelle des échecs.
    static func createdNotice(createdWhileLeaving: Bool, unconfirmed: Bool) -> String? {
        if unconfirmed {
            return String(localized: "kernel.created.unconfirmed", defaultValue: "Création non confirmée. Si ce Kernel vient d'un autre appareil, saisis le code choisi là-bas.")
        }
        guard createdWhileLeaving else { return nil }
        return String(localized: "kernel.created.locked", defaultValue: "Ton Kernel est créé. Ouvre-le avec ton code.")
    }

    static func remaining(_ info: KernelLockInfo) -> String? {
        guard info.failures > 0 else { return nil }
        let n = info.attemptsBeforeNextConsequence
        if info.nextConsequenceIsDestroy {
            return String(localized: "kernel.unlock.beforeDestroy", defaultValue: "Encore \(n) essai(s) avant la destruction du Kernel.")
        }
        let pause = MediaFormat.duration(info.nextPause, style: .approximate)
        return String(localized: "kernel.unlock.beforePause", defaultValue: "Encore \(n) essai(s) avant une pause de \(pause).")
    }

    /// N3 : le sous-titre relit déjà les essais restants ; l'alerte dit seulement que le code est faux.
    static func warningAfterWrong() -> String {
        String(localized: "kernel.unlock.wrong", defaultValue: "Code incorrect.")
    }

    private func submit(_ code: String) {
        Task {
            switch await model.unlock(code: code, category: category) {
            case .opened: onOpened()
            case .wrong:
                warning = Self.warningAfterWrong()
                rejection += 1
            case .paused, .destroyed:
                rejection += 1
            case .error(let message):
                warning = message
                rejection += 1
            }
        }
    }
}

/// N5 — écran plein avant l'essai qui détruirait le Kernel.
struct KernelFinalWarningView: View {
    let onContinue: () -> Void
    let onCancel: () -> Void

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "exclamationmark.octagon.fill").font(.largeTitle).imageScale(.large).foregroundStyle(.white)
                .accessibilityHidden(true)
            Text(String(localized: "kernel.final.title", defaultValue: "Un échec de plus détruit définitivement ton Kernel"))
                .font(.title3.weight(.bold)).multilineTextAlignment(.center).foregroundStyle(.white)
            Text(String(localized: "kernel.final.body", defaultValue: "Tout son contenu sera effacé, sans récupération possible."))
                .multilineTextAlignment(.center).foregroundStyle(.white.opacity(0.9))
            MeeshyButton(String(localized: "kernel.final.continue", defaultValue: "Saisir mon code"), kind: .glass, width: .fill, action: onContinue)
            MeeshyButton(String(localized: "kernel.final.cancel", defaultValue: "Annuler"), kind: .text, width: .fill, action: onCancel)
        }
        .padding(MeeshySpacing.xxxl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(MeeshyColors.errorDark.ignoresSafeArea())
    }
}

/// N4 — pause imposée : compte à rebours lu à la demande.
struct KernelLockoutView: View {
    let until: Date
    let failures: Int
    /// La pause finie, l'hôte relit l'état : le pavé revient.
    let onElapsed: () -> Void
    let onDestroyRequest: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "hourglass").font(.largeTitle).imageScale(.large).accessibilityHidden(true)
            Text(String(localized: "kernel.pause.title", defaultValue: "Ton Kernel est en pause")).font(.title3.weight(.semibold))
            Text(String(localized: "kernel.pause.body", defaultValue: "\(failures) essais ratés de suite. Un courriel t'a été envoyé avec l'heure, le lieu et l'appareil."))
                .multilineTextAlignment(.center).foregroundStyle(.secondary)
            Text(until, style: .relative).font(.largeTitle.monospacedDigit().weight(.semibold))
                .accessibilityLabel(String(localized: "kernel.pause.until", defaultValue: "Prochain essai possible") + " " + until.formatted(date: .abbreviated, time: .shortened))
            MeeshyButton(String(localized: "kernel.pause.notMe", defaultValue: "Ce n'était pas moi : tout supprimer"), kind: .danger, width: .fill, action: onDestroyRequest)
        }
        .padding(MeeshySpacing.xxl)
        .task(id: until) { await Self.waitOut(until, onElapsed: onElapsed) }
    }

    /// La pause attendue jusqu'à son terme, puis l'hôte relit l'état. Une vue
    /// partie avant (tâche annulée) ne relit rien.
    static func waitOut(_ until: Date, now: Date = Date(),
                        sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
                        onElapsed: () -> Void) async {
        do {
            try await sleep(.seconds(max(0, until.timeIntervalSince(now))))
        } catch {
            return
        }
        onElapsed()
    }
}

/// N6 — Kernel détruit.
struct KernelDestroyedView: View {
    let at: Date?
    let byFailures: Bool
    let onRecreate: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "trash.slash.fill").font(.largeTitle).imageScale(.large).foregroundStyle(MeeshyColors.error)
                .accessibilityHidden(true)
            Text(String(localized: "kernel.destroyed.title", defaultValue: "Ton Kernel a été détruit")).font(.title3.weight(.semibold))
            if let at {
                Text(byFailures
                     ? String(localized: "kernel.destroyed.failures", defaultValue: "Le \(at.formatted(date: .long, time: .shortened)), après \(KernelAttemptPolicy.destroyAt) échecs consécutifs.")
                     : String(localized: "kernel.destroyed.request", defaultValue: "Le \(at.formatted(date: .long, time: .shortened)), à ta demande."))
                    .multilineTextAlignment(.center).foregroundStyle(.secondary)
            }
            MeeshyButton(String(localized: "kernel.destroyed.recreate", defaultValue: "Recréer un Kernel"), width: .fill, action: onRecreate)
        }
        .padding(MeeshySpacing.xxl)
    }
}

private struct KernelUnlockIsForKeepingKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Le pavé s'ouvre dans la feuille G6 « Ajouter au Kernel ».
    var kernelUnlockIsForKeeping: Bool {
        get { self[KernelUnlockIsForKeepingKey.self] }
        set { self[KernelUnlockIsForKeepingKey.self] = newValue }
    }
}

enum KernelCategoryLabel {
    static func title(_ category: KernelCategory) -> String {
        switch category {
        case .image: return String(localized: "kernel.category.image", defaultValue: "Images")
        case .video: return String(localized: "kernel.category.video", defaultValue: "Vidéos")
        case .document: return String(localized: "kernel.category.document", defaultValue: "Documents")
        case .audio: return String(localized: "kernel.category.audio", defaultValue: "Musique")
        }
    }

    static func tint(_ category: KernelCategory) -> Color {
        switch category {
        case .image: return MeeshyColors.tileAmethyst
        case .video: return MeeshyColors.tileRose
        case .document: return MeeshyColors.tileBlue
        case .audio: return MeeshyColors.tileEmerald
        }
    }

    static func icon(_ category: KernelCategory) -> String {
        switch category {
        case .image: return "photo.fill"
        case .video: return "video.fill"
        case .document: return "doc.fill"
        case .audio: return "music.note"
        }
    }
}
