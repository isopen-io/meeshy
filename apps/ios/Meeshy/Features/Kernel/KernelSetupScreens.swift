import MeeshySDK
import MeeshyUI
import SwiftUI

/// N0 — trois promesses, montrées une fois ; rien n'est créé tant que l'étape 5 n'est pas validée.
struct KernelSetupWelcome: View {
    let onCreate: () -> Void

    var body: some View {
        KernelSetupPage(primary: KernelSetupCopy.createMine, onPrimary: onCreate) {
            Image(systemName: "shield").font(.title.weight(.semibold)).foregroundStyle(MeeshyColors.indigo300)
                .frame(width: 72, height: 72)
                .background(Circle().fill(MeeshyColors.indigo500.opacity(0.35)))
                .frame(maxWidth: .infinity)
                .accessibilityHidden(true)
            Text(KernelSetupCopy.welcomeTitle).font(.title2.weight(.bold)).multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
            Text(KernelSetupCopy.welcomeBody).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
            KernelSetupCard(title: KernelSetupCopy.promiseDevice, detail: KernelSetupCopy.promiseDeviceDetail)
            KernelSetupCard(title: KernelSetupCopy.promiseKey, detail: KernelSetupCopy.promiseKeyDetail)
            KernelSetupCard(title: KernelSetupCopy.promiseAttempts, detail: KernelSetupCopy.promiseAttemptsDetail)
        }
    }
}

/// N1a — alphanumérique recommandé, ou six chiffres.
struct KernelSetupKindChoice: View {
    let kind: KernelCodeKind
    let choose: (KernelCodeKind) -> Void
    let onContinue: () -> Void
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.kindTitle, primary: KernelSetupCopy.continueLabel, onPrimary: onContinue) {
            option(.alphanumeric, title: KernelSetupCopy.alphanumeric, detail: KernelSetupCopy.alphanumericDetail, strength: 4)
            option(.digits, title: KernelSetupCopy.digits, detail: KernelSetupCopy.digitsDetail, strength: 2)
        }
    }

    private func option(_ value: KernelCodeKind, title: String, detail: String, strength: Int) -> some View {
        Button { meeshyWithMotion(.morph, reduceMotion: reduceMotion) { choose(value) } } label: {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                HStack {
                    Text(title).font(.headline)
                    Spacer()
                    if value == .alphanumeric {
                        MeeshyBadge(.label(KernelSetupCopy.recommended), kind: .accent)
                    }
                }
                Text(detail).font(.footnote).foregroundStyle(.secondary)
                KernelStrengthBar(strength: strength, tint: value == .alphanumeric ? MeeshyColors.success : MeeshyColors.warning)
            }
            .padding(MeeshySpacing.mdPlus)
            .frame(maxWidth: .infinity, alignment: .leading)
            .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
            .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.lg).strokeBorder(kind == value ? MeeshyColors.indigo500 : .clear, lineWidth: 2))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(kind == value ? .isSelected : [])
    }
}

/// N1b — le champ alphanumérique, les règles cochées pendant la frappe, la jauge.
struct KernelSetupCodeField: View {
    @Binding var draft: String
    let checklist: KernelCodeChecklist
    let onSwitch: () -> Void
    let onContinue: () -> Void

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.createCode, primary: KernelSetupCopy.continueLabel,
                        disabledReason: checklist.passes ? nil : KernelSetupCopy.firstBrokenRule(checklist),
                        onPrimary: onContinue) {
            MeeshyPasswordField(KernelSetupCopy.codePlaceholder, text: $draft, role: .secret)
                .submitLabel(.continue)
                .onSubmit { if checklist.passes { onContinue() } }
                .modifier(KernelCodeFieldSurface())
            rule(checklist.longEnough, KernelSetupCopy.ruleLength)
            rule(checklist.mixesLettersAndDigits, KernelSetupCopy.ruleMix)
            rule(checklist.notASequence, KernelSetupCopy.ruleSequence)
            rule(checklist.notPersonal, KernelSetupCopy.rulePersonal)
            HStack {
                Text(KernelSetupCopy.strength).font(.caption).foregroundStyle(.secondary)
                KernelStrengthBar(strength: checklist.strength, tint: MeeshyColors.success)
                Text(KernelSetupCopy.strengthLabel(checklist.strength)).font(.caption.weight(.semibold))
            }
            .accessibilityElement(children: .combine)
            Button(KernelSetupCopy.switchToDigits, action: onSwitch).font(.footnote)
        }
    }

    private func rule(_ met: Bool, _ text: String) -> some View {
        Label {
            Text(text).font(.subheadline)
        } icon: {
            Image(systemName: met ? "checkmark.circle.fill" : "circle").foregroundStyle(met ? MeeshyColors.success : .secondary)
        }
        .accessibilityValue(met ? KernelSetupCopy.ruleMet : KernelSetupCopy.ruleUnmet)
    }
}

/// N1c — la confirmation alphanumérique : une erreur dite, jamais comptée.
struct KernelSetupConfirmField: View {
    let mismatch: Bool
    let onConfirm: (String) -> Void
    @State private var entry = ""

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.confirmCode, primary: KernelSetupCopy.continueLabel,
                        disabledReason: entry.isEmpty ? KernelSetupCopy.confirmHint : nil,
                        onPrimary: submit) {
            Text(KernelSetupCopy.confirmHint).foregroundStyle(.secondary)
            MeeshyPasswordField(KernelSetupCopy.codePlaceholder, text: $entry, role: .secret)
                .submitLabel(.continue)
                .onSubmit(submit)
                .padding(MeeshySpacing.md)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus).fill(Color(.secondarySystemBackground)))
            if mismatch {
                Text(KernelSetupCopy.mismatch).font(.footnote.weight(.semibold)).foregroundStyle(MeeshyColors.error)
            }
        }
    }

    private func submit() {
        guard !entry.isEmpty else { return }
        onConfirm(entry)
        entry = ""
    }
}

/// N2a — l'échelle d'échecs, l'adresse des alertes masquée, l'accord explicite.
struct KernelSetupConsent: View {
    @Binding var accepted: Bool
    let address: String?
    let onContinue: () -> Void

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.consentTitle, primary: KernelSetupCopy.continueLabel,
                        disabledReason: accepted ? nil : KernelSetupCopy.consentRequired, onPrimary: onContinue) {
            KernelSetupCard(title: KernelSetupCopy.forgotTitle, detail: KernelSetupCopy.forgotDetail)
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                Text(KernelSetupCopy.attemptsTitle).font(.subheadline.weight(.semibold))
                HStack(spacing: MeeshySpacing.xs) {
                    ladder("3", KernelSetupCopy.pause1h, danger: false)
                    ladder("5", KernelSetupCopy.pause12h, danger: false)
                    ladder("7–9", KernelSetupCopy.pause48h, danger: false)
                    ladder("\(KernelAttemptPolicy.destroyAt)", KernelSetupCopy.destroyed, danger: true)
                }
                Text(KernelSetupCopy.attemptsMail).font(.caption).foregroundStyle(.secondary)
            }
            .padding(MeeshySpacing.mdPlus)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.lg).fill(Color(.secondarySystemBackground)))
            if let address {
                HStack {
                    Text(KernelSetupCopy.alertsTo).font(.subheadline)
                    Spacer()
                    Text(address).font(.subheadline.weight(.semibold))
                }
                .padding(MeeshySpacing.mdPlus)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.lg).fill(Color(.secondarySystemBackground)))
                .accessibilityElement(children: .combine)
            }
            Toggle(isOn: $accepted) { Text(KernelSetupCopy.noRecoveryConsent).font(.subheadline) }
                .toggleStyle(KernelCheckboxStyle())
        }
    }

    private func ladder(_ count: String, _ consequence: String, danger: Bool) -> some View {
        VStack(spacing: 2) {
            Text(count).font(.caption.weight(.bold))
            Text(consequence).font(.caption2)
        }
        .foregroundStyle(danger ? MeeshyColors.error : .primary)
        .frame(maxWidth: .infinity, minHeight: 40)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.xs).fill(danger ? MeeshyColors.error.opacity(0.15) : Color(.tertiarySystemBackground)))
        .accessibilityElement(children: .combine)
    }
}

/// N2b — hériter du code du Kernel ou un code propre, réglable plus tard.
struct KernelSetupCategories: View {
    let ownCode: Set<KernelCategory>
    let toggle: (KernelCategory) -> Void
    let onCreate: () -> Void
    let onSkip: () -> Void

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.categoriesTitle, primary: KernelSetupCopy.createMine, onPrimary: onCreate,
                        secondary: KernelSetupCopy.skipCategories, onSecondary: onSkip) {
            Text(KernelSetupCopy.categoriesBody).foregroundStyle(.secondary)
            VStack(spacing: 0) {
                ForEach(KernelCategory.allCases) { category in
                    Toggle(isOn: Binding(get: { ownCode.contains(category) }, set: { _ in toggle(category) })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(KernelCategoryLabel.title(category)).font(.subheadline.weight(.semibold))
                            Text(ownCode.contains(category) ? KernelSetupCopy.ownCode : KernelSetupCopy.kernelCode)
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .tint(MeeshyColors.indigo500)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .frame(minHeight: 56)
                }
            }
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.lg).fill(Color(.secondarySystemBackground)))
            if !ownCode.isEmpty {
                Text(KernelSetupCopy.ownCodeNext).font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

/// N2c — prêt : ce qui a été créé, et comment ajouter (#23117 : l'appui long
/// « Ajouter au Kernel » des autres navigations, jamais une porte vers la
/// pellicule ou l'app Fichiers depuis le Kernel).
struct KernelSetupReady: View {
    let ownCount: Int
    let onOpen: () -> Void

    var body: some View {
        KernelSetupPage(primary: KernelSetupCopy.openKernel, onPrimary: onOpen) {
            Image(systemName: "checkmark").font(.title.weight(.bold)).foregroundStyle(MeeshyColors.success)
                .frame(width: 72, height: 72)
                .background(Circle().fill(MeeshyColors.success.opacity(0.2)))
                .frame(maxWidth: .infinity)
                .accessibilityHidden(true)
                .meeshyPopTransition()
            Text(KernelSetupCopy.readyTitle).font(.title2.weight(.bold)).frame(maxWidth: .infinity)
            Text(KernelSetupCopy.readyBody).foregroundStyle(.secondary).frame(maxWidth: .infinity)
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                done(KernelSetupCopy.readyKey)
                done(KernelSetupCopy.readyCode)
                done(KernelSetupCopy.readyCategories(KernelCategory.allCases.count, own: ownCount))
            }
            .padding(MeeshySpacing.mdPlus)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.lg).fill(Color(.secondarySystemBackground)))
            Text(KernelHomeCopy.addHint).font(.footnote).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func done(_ text: String) -> some View {
        Label { Text(text).font(.subheadline) } icon: {
            Image(systemName: "checkmark.circle.fill").foregroundStyle(MeeshyColors.success)
        }
    }
}

/// N2d — sans réseau rien n'est créé ; on reprend à l'étape.
struct KernelSetupInterrupted: View {
    let onRetry: () -> Void
    let onLater: () -> Void

    var body: some View {
        KernelSetupPage(primary: KernelSetupCopy.retry, onPrimary: onRetry,
                        secondary: KernelSetupCopy.resumeLater, onSecondary: onLater) {
            Image(systemName: "exclamationmark").font(.title.weight(.bold)).foregroundStyle(MeeshyColors.warning)
                .frame(width: 64, height: 64)
                .background(Circle().fill(MeeshyColors.warning.opacity(0.2)))
                .frame(maxWidth: .infinity)
                .accessibilityHidden(true)
            Text(KernelSetupCopy.interruptedTitle).font(.title3.weight(.bold)).frame(maxWidth: .infinity)
            Text(KernelSetupCopy.interruptedBody).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
        }
    }
}

/// N2d bis — le Kernel existe, mais des codes de dossier n'ont pas été posés
/// (Kernel refermé pendant la création, réponse perdue, refus) : on le DIT, on
/// ne montre jamais « prêt ». Kernel ouvert : « Réessayer ». Refermé : on
/// l'ouvre d'abord (un essai qui compte, comme toute ouverture), puis on pose.
struct KernelSetupOwnCodesPending: View {
    @ObservedObject var model: KernelVaultModel
    let categories: [KernelCategory]
    let isApplying: Bool
    let onApply: () -> Void
    let onKeep: () -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: MeeshySpacing.lg) {
                Image(systemName: "exclamationmark").font(.title.weight(.bold)).foregroundStyle(MeeshyColors.warning)
                    .frame(width: 64, height: 64)
                    .background(Circle().fill(MeeshyColors.warning.opacity(0.2)))
                    .accessibilityHidden(true)
                Text(KernelSetupCopy.pendingTitle).font(.title3.weight(.bold)).multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                Text(KernelSetupCopy.pendingBody(categories)).foregroundStyle(.secondary).multilineTextAlignment(.center)
                action
                MeeshyButton(KernelSetupCopy.pendingKeep, kind: .text, width: .fill, action: onKeep)
            }
            .padding(MeeshySpacing.lg)
        }
    }

    @ViewBuilder private var action: some View {
        switch model.phase {
        case .open:
            MeeshyButton(KernelSetupCopy.retry, width: .fill, isPending: isApplying, action: onApply)
        case .locked(let info):
            Text(KernelSetupCopy.pendingUnlock).font(.subheadline.weight(.semibold))
            KernelUnlockView(model: model, info: info, onCancel: onKeep, onOpened: onApply)
        default:
            EmptyView()
        }
    }
}
