import MeeshySDK
import MeeshyUI
import SwiftUI

/// N0 — présentation au premier accès : ce qu'est le Kernel, l'échelle en clair.
struct KernelIntroView: View {
    let onCreate: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Image(systemName: "lock.shield.fill").font(.largeTitle).imageScale(.large).foregroundStyle(MeeshyColors.indigo400)
                    .accessibilityHidden(true)
                Text(String(localized: "kernel.intro.title", defaultValue: "My Kernel, ton coffre privé"))
                    .font(.title2.weight(.bold))
                Text(String(localized: "kernel.intro.body", defaultValue: "Garde ici tes images, vidéos, documents et musiques sans les publier. Tout est chiffré sur ton téléphone : Meeshy ne voit ni ton code ni ton contenu."))
                KernelNote(text: String(localized: "kernel.intro.noRecovery", defaultValue: "Personne ne peut récupérer ton code, pas même Meeshy."))
                VStack(alignment: .leading, spacing: 8) {
                    Text(String(localized: "kernel.intro.ladderTitle", defaultValue: "Si quelqu'un se trompe de code"))
                        .font(.headline)
                    ladderRow("3", String(localized: "kernel.intro.ladder3", defaultValue: "pause d'1 h et courriel d'alerte"))
                    ladderRow("5", String(localized: "kernel.intro.ladder5", defaultValue: "pause de 12 h, courriel avec « tout supprimer »"))
                    ladderRow("7", String(localized: "kernel.intro.ladder7", defaultValue: "pause de 48 h à chaque échec"))
                    ladderRow("\(KernelAttemptPolicy.destroyAt)", String(localized: "kernel.intro.ladderDestroy", defaultValue: "le Kernel est détruit"))
                }
                MeeshyButton(String(localized: "kernel.intro.create", defaultValue: "Créer mon code"), width: .fill, action: onCreate)
            }
            .padding(MeeshySpacing.xxl)
        }
    }

    private func ladderRow(_ count: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(count).font(.subheadline.monospacedDigit().weight(.bold)).frame(width: 26)
            Text(text).font(.subheadline)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Une note neutre, sobre.
struct KernelNote: View {
    let text: String
    var tint: Color = MeeshyColors.indigo400

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "info.circle.fill").foregroundStyle(tint).accessibilityHidden(true)
            Text(text).font(.subheadline)
        }
        .padding(MeeshySpacing.mdPlus)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14).fill(tint.opacity(0.12)))
    }
}

/// N1 — création : saisie puis confirmation, refus des codes triviaux. N2 en fin.
struct KernelCreateView: View {
    @ObservedObject var model: KernelVaultModel
    @State private var flow = KernelNewCodeFlow()
    @State private var warning: String?
    @State private var rejection = 0
    @State private var done = false

    var body: some View {
        if done {
            VStack(spacing: 16) {
                Image(systemName: "checkmark.seal.fill").font(.largeTitle).imageScale(.large).foregroundStyle(MeeshyColors.success)
                    .accessibilityHidden(true)
                    .meeshyPopTransition()
                Text(String(localized: "kernel.created.title", defaultValue: "Ton Kernel est prêt")).font(.title3.weight(.semibold))
                Text(String(localized: "kernel.created.body", defaultValue: "Retiens ton code : il n'existe aucune récupération. Au \(KernelAttemptPolicy.destroyAt)e échec de suite, ton Kernel est détruit. Tu peux changer le code, et en donner un propre à chaque catégorie, dans les réglages du Kernel."))
                    .multilineTextAlignment(.center).foregroundStyle(.secondary)
            }
            .padding(MeeshySpacing.xxl)
        } else {
            KernelPinPad(
                title: flow.first == nil
                    ? String(localized: "kernel.create.title", defaultValue: "Choisis ton code")
                    : String(localized: "kernel.create.confirm", defaultValue: "Confirme ton code"),
                subtitle: String(localized: "kernel.create.subtitle", defaultValue: "6 chiffres minimum. Personne ne pourra le retrouver, pas même Meeshy. Au \(KernelAttemptPolicy.destroyAt)e échec consécutif, tout est détruit. Évite 123456, 000000 et ta date de naissance."),
                warning: warning,
                recommendsAlphanumeric: true,
                isWorking: model.isWorking,
                rejection: rejection,
                onSubmit: submit)
        }
    }

    private func submit(_ code: String) {
        switch flow.receive(code) {
        case .confirm:
            warning = nil
        case .rejected(let reason):
            warning = reason
            rejection += 1
        case .save(let code):
            Task {
                switch await model.create(code: code) {
                case .created:
                    done = true
                case .createdButLocked:
                    warning = nil
                case .failed:
                    warning = model.lastError
                    rejection += 1
                }
            }
        }
    }
}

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

    var body: some View {
        if info.nextFailureDestroys && !confirmedLastChance {
            KernelFinalWarningView(onContinue: { confirmedLastChance = true }, onCancel: onCancel)
        } else {
            KernelPinPad(
                title: category.map { String(localized: "kernel.unlock.category", defaultValue: "Code de \(KernelCategoryLabel.title($0))") }
                    ?? String(localized: "kernel.unlock.title", defaultValue: "Ouvre ton Kernel"),
                subtitle: Self.remaining(info) ?? Self.createdNotice(model.createdWhileLeaving),
                warning: warning,
                minimumLength: 6,
                isWorking: model.isWorking,
                rejection: rejection,
                onSubmit: submit)
        }
    }

    static func createdNotice(_ createdWhileLeaving: Bool) -> String? {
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

    private func submit(_ code: String) {
        Task {
            switch await model.unlock(code: code, category: category) {
            case .opened: onOpened()
            case .wrong(let next):
                warning = Self.remaining(next) ?? String(localized: "kernel.unlock.wrong", defaultValue: "Code incorrect.")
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

enum KernelCategoryLabel {
    static func title(_ category: KernelCategory) -> String {
        switch category {
        case .image: return String(localized: "kernel.category.image", defaultValue: "Images")
        case .video: return String(localized: "kernel.category.video", defaultValue: "Vidéos")
        case .document: return String(localized: "kernel.category.document", defaultValue: "Documents")
        case .audio: return String(localized: "kernel.category.audio", defaultValue: "Musique")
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
