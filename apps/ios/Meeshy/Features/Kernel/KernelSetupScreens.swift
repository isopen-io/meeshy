import MeeshySDK
import MeeshyUI
import SwiftUI

/// N1b — le champ alphanumérique, les règles cochées pendant la frappe, la jauge. Le coffre se ferme quand le code convient.
struct KernelSetupCodeField: View {
    @Binding var draft: String
    let checklist: KernelCodeChecklist
    let onSwitch: () -> Void
    let onContinue: () -> Void

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.createCode, sentence: KernelSetupCopy.codeSentence,
                        primary: KernelSetupCopy.continueLabel,
                        disabledReason: checklist.passes ? nil : KernelSetupCopy.firstBrokenRule(checklist),
                        onPrimary: onContinue, secondary: KernelSetupCopy.switchToDigits, onSecondary: onSwitch,
                        visual: { KernelVaultVisual(isClosed: checklist.passes) }) { _ in
            VStack(spacing: MeeshySpacing.md) {
                MeeshyPasswordField(KernelSetupCopy.codePlaceholder, text: $draft, role: .secret)
                    .submitLabel(.continue)
                    .onSubmit { if checklist.passes { onContinue() } }
                    .modifier(KernelCodeFieldSurface())
                MeeshyGroupCard {
                    VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                        KernelCodeRuleRow(isMet: checklist.longEnough, text: KernelSetupCopy.ruleLength)
                        KernelCodeRuleRow(isMet: checklist.mixesLettersAndDigits, text: KernelSetupCopy.ruleMix)
                        KernelCodeRuleRow(isMet: checklist.notASequence, text: KernelSetupCopy.ruleSequence)
                        KernelCodeRuleRow(isMet: checklist.notPersonal, text: KernelSetupCopy.rulePersonal)
                        MeeshyMeter(value: Double(checklist.strength), total: 4, label: KernelSetupCopy.strength,
                                    spokenValue: KernelSetupCopy.strengthLabel(checklist.strength), form: .stepped(count: 4),
                                    kind: checklist.passes ? .ok : .warn, size: .s8,
                                    title: KernelSetupCopy.strength, valueText: KernelSetupCopy.strengthLabel(checklist.strength))
                    }
                    .padding(MeeshySpacing.lg)
                }
            }
        }
    }
}

/// Une règle du code : cochée dès qu'elle est respectée.
private struct KernelCodeRuleRow: View {
    let isMet: Bool
    let text: String
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Label {
            Text(text).font(MeeshyFont.relative(MeeshyFont.bodySize))
        } icon: {
            Image(systemName: isMet ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(isMet ? MeeshyColors.success : MeeshyColors.textMuted(isDark: scheme == .dark))
                .meeshyMotion(.morph, value: isMet)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(isMet ? KernelSetupCopy.ruleMet : KernelSetupCopy.ruleUnmet)
    }
}

/// N1c — la confirmation alphanumérique : une erreur dite, jamais comptée.
struct KernelSetupConfirmField: View {
    let mismatch: Bool
    let onConfirm: (String) -> Void
    let onRestart: () -> Void
    @State private var entry = ""

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.confirmCode, sentence: KernelSetupCopy.confirmHint,
                        primary: KernelSetupCopy.continueLabel,
                        disabledReason: entry.isEmpty ? KernelSetupCopy.confirmHint : nil,
                        onPrimary: submit, secondary: KernelSetupCopy.restart, onSecondary: onRestart,
                        visualShare: 0.26, visual: { KernelVaultVisual(symbol: "key.fill") }) { _ in
            VStack(spacing: MeeshySpacing.md) {
                MeeshyPasswordField(KernelSetupCopy.codePlaceholder, text: $entry, role: .secret)
                    .submitLabel(.continue)
                    .onSubmit(submit)
                    .modifier(KernelCodeFieldSurface())
                if mismatch { KernelCodeMismatchNote() }
            }
        }
    }

    private func submit() {
        guard !entry.isEmpty else { return }
        onConfirm(entry)
        entry = ""
    }
}

/// Les deux codes diffèrent : la largeur du champ, la hauteur de la phrase.
private struct KernelCodeMismatchNote: View {
    var body: some View {
        MeeshyGroupCard(tint: MeeshyColors.warning) {
            MeeshyNote(KernelSetupCopy.mismatch, kind: .warn, announces: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(MeeshySpacing.lg)
        }
    }
}

/// N2a — l'échelle d'échecs, l'adresse des alertes masquée, l'accord explicite.
struct KernelSetupConsent: View {
    @Binding var accepted: Bool
    let address: String?
    let onContinue: () -> Void

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.forgotTitle, sentence: KernelSetupCopy.forgotDetail,
                        primary: KernelSetupCopy.continueLabel,
                        disabledReason: accepted ? nil : KernelSetupCopy.consentRequired, onPrimary: onContinue,
                        visual: { KernelVaultVisual(symbol: "key.slash.fill") }) { _ in
            VStack(spacing: MeeshySpacing.md) {
                KernelAttemptLadderCard(address: address)
                MeeshyGroupCard(surface: accepted ? .accent : .raised, layout: .group, tint: MeeshyColors.brandPrimary) {
                    MeeshyToggleRow(KernelSetupCopy.noRecoveryConsent, accessory: .checkbox(isChecked: accepted),
                                    tint: MeeshyColors.brandPrimary) { accepted.toggle() }
                }
            }
        }
    }
}

/// « Si quelqu'un essaie » : les paliers de la loi, le mail et son adresse quand le compte en a une.
private struct KernelAttemptLadderCard: View {
    let address: String?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        MeeshyGroupCard {
            VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                Text(KernelSetupCopy.attemptsTitle).font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold))
                    .accessibilityAddTraits(.isHeader)
                ladder
                if let address {
                    MeeshyNote(KernelSetupCopy.attemptsMail, lead: .systemImage("envelope.fill"),
                               detail: "\(KernelSetupCopy.alertsTo) \(address)")
                }
            }
            .padding(MeeshySpacing.lg)
        }
    }

    private var ladder: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: MeeshySpacing.md)) : AnyLayout(HStackLayout(spacing: MeeshySpacing.xs))
        return layout {
            ForEach(KernelAttemptLadder.rungs) { rung in
                VStack(spacing: MeeshySpacing.xs) {
                    MeeshyMedallion(value: KernelIntroCopy.attempts(rung), kind: rung.destroys ? .err : .warn,
                                    tint: scheme == .dark ? nil : (rung.destroys ? MeeshyColors.errorInk : MeeshyColors.warningInk), size: .s44)
                    Text(KernelIntroCopy.pause(rung)).font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .foregroundStyle(rung.destroys ? (scheme == .dark ? MeeshyColors.error : MeeshyColors.errorInk)
                                            : MeeshyColors.textPrimary(isDark: scheme == .dark))
                }
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(KernelIntroCopy.attempts(rung)), \(KernelIntroCopy.pause(rung))")
            }
        }
    }
}

/// N2b — hériter du code du Kernel ou un code propre, réglable plus tard.
struct KernelSetupCategories: View {
    let ownCode: Set<KernelCategory>
    let toggle: (KernelCategory) -> Void
    let onCreate: () -> Void
    let onSkip: () -> Void

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.categoriesTitle, sentence: KernelSetupCopy.categoriesBody,
                        primary: KernelSetupCopy.createMine, onPrimary: onCreate,
                        secondary: ownCode.isEmpty ? nil : KernelSetupCopy.skipCategories, onSecondary: onSkip,
                        visual: { KernelVaultVisual(isClosed: false) }) { _ in
            VStack(spacing: MeeshySpacing.md) {
                MeeshyGroupCard(layout: .group) {
                    MeeshyGroupCardRows(KernelCategory.allCases) { category in row(category) }
                }
                if !ownCode.isEmpty { MeeshyNote(KernelSetupCopy.ownCodeNext, kind: .info) }
            }
        }
    }

    private func row(_ category: KernelCategory) -> some View {
        let isOwn = ownCode.contains(category)
        return MeeshyToggleRow(
            content: MeeshyToggleRowContent(title: KernelCategoryLabel.title(category),
                                            subtitle: isOwn ? KernelSetupCopy.ownCode : KernelSetupCopy.kernelCode,
                                            accessory: .toggle(isOn: isOwn), tint: MeeshyColors.brandPrimary),
            action: { toggle(category) },
            leading: {
                MeeshyMedallion(systemImage: KernelCategoryLabel.icon(category), tint: KernelCategoryLabel.tint(category),
                                shape: .squircle, size: .s36)
                    .padding(.trailing, MeeshySpacing.md)
            },
            titleAccessory: { EmptyView() }, trailing: { EmptyView() })
    }
}

/// La création : le coffre se referme pendant que les clés se fabriquent.
struct KernelSetupCreating: View {
    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.creating, sentence: KernelSetupCopy.creatingSentence, visualShare: 0.3,
                        visual: {
                            ZStack {
                                MeeshyProgressRing(progress: nil, label: nil, diameter: 184, showsPercent: false) { EmptyView() }
                                KernelVaultArt(side: 112)
                            }
                        }) { _ in }
    }
}

/// N2c — prêt : ce qui a été créé, et comment ajouter (#23117 : l'appui long
/// « Ajouter au Kernel » des autres navigations, jamais une porte vers la
/// pellicule ou l'app Fichiers depuis le Kernel).
struct KernelSetupReady: View {
    let ownCount: Int
    let onOpen: () -> Void

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.readyTitle, sentence: KernelSetupCopy.readyBody,
                        primary: KernelSetupCopy.openKernel, onPrimary: onOpen,
                        visualShare: 0.3, visual: { KernelVaultVisual(symbol: "checkmark").meeshyPopTransition() }) { _ in
            VStack(spacing: MeeshySpacing.md) {
                MeeshyGroupCard {
                    MeeshyNoteList(items: [KernelSetupCopy.readyKey, KernelSetupCopy.readyCode,
                                           KernelSetupCopy.readyCategories(KernelCategory.allCases.count, own: ownCount)]
                        .map { MeeshyNoteItem(systemImage: "checkmark.circle.fill", text: $0) }, kind: .ok)
                        .padding(MeeshySpacing.lg)
                }
                MeeshyNote(KernelHomeCopy.addHint, lead: .systemImage(MessageActionVerb.keepInKernel.symbol))
            }
        }
    }
}

/// N2d — rien n'est créé tant que la création n'a pas abouti ; on reprend à l'étape.
struct KernelSetupInterrupted: View {
    let onRetry: () -> Void
    let onLater: () -> Void

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.interruptedTitle, sentence: KernelSetupCopy.interruptedBody,
                        primary: KernelSetupCopy.retry, onPrimary: onRetry,
                        secondary: KernelSetupCopy.resumeLater, onSecondary: onLater,
                        visual: { MeeshyMedallion(systemImage: "wifi.exclamationmark", kind: .warn, decor: .dashed, size: .s96) }) { _ in }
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

    @ViewBuilder var body: some View {
        if case .locked(let info) = model.phase {
            VStack(spacing: MeeshySpacing.sm) {
                MeeshyNote(KernelSetupCopy.pendingBody(categories), form: .banner, kind: .warn, detail: KernelSetupCopy.pendingUnlock)
                    .padding(.horizontal, MeeshySpacing.lg)
                KernelUnlockView(model: model, info: info, onCancel: onKeep, onOpened: onApply)
                MeeshyButton(KernelSetupCopy.pendingKeep, kind: .text, width: .fill, action: onKeep)
                    .padding(.horizontal, MeeshySpacing.lg)
            }
            .padding(.bottom, MeeshySpacing.md)
        } else {
            KernelSetupPage(heading: KernelSetupCopy.pendingTitle, sentence: KernelSetupCopy.pendingBody(categories),
                            primary: model.isOpen ? KernelSetupCopy.retry : nil, isPending: isApplying, onPrimary: onApply,
                            secondary: KernelSetupCopy.pendingKeep, onSecondary: onKeep,
                            visual: { MeeshyMedallion(systemImage: "folder.badge.questionmark", kind: .warn, decor: .dashed, size: .s96) }) { _ in }
        }
    }
}
