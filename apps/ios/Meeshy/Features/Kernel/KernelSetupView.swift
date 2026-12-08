import MeeshySDK
import MeeshyUI
import SwiftUI

/// N0 → N2d — l'assistant qui crée le Kernel EN PLACE (#22450) : dans l'onglet
/// Meeshy du panneau comme dans Réglages › Sécurité, c'est la même vue. Une
/// décision par écran, une barre de progression, un (i) par écran, retour sans
/// perte. À la fin, on est dans le Kernel ouvert.
struct KernelSetupView: View {
    @ObservedObject var model: KernelVaultModel
    /// L'assistant a quitté la bienvenue : l'hôte le garde à l'écran jusqu'à `onDone`.
    let onStart: () -> Void
    /// Création finie (Kernel ouvert, ou créé mais verrouillé) : l'hôte rend le Kernel.
    let onDone: () -> Void
    /// « Fermer » et « Reprendre plus tard » : l'hôte décide où l'on revient.
    let onClose: () -> Void

    @State private var flow = KernelSetupFlow()
    @State private var explaining = false
    @State private var adding = false
    @State private var ownApplied = 0
    @State private var rejection = 0
    @State private var warning: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 0) {
            header
            if let number = flow.stepNumber { KernelSetupProgress(step: number) }
            screen.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: flow.step)
        .sheet(isPresented: $explaining) { KernelSetupInfoSheet(step: flow.step) }
        .sheet(isPresented: $adding, onDismiss: onDone) { KernelAddView(model: model) }
        .task(id: flow.step) { if flow.step == .creating { await create() } }
    }

    // MARK: - En-tête

    private var header: some View {
        HStack {
            if flow.step == .welcome {
                Button(KernelSetupCopy.close, action: onClose)
            } else if flow.canGoBack {
                Button(KernelSetupCopy.back) { warning = nil; flow.back() }
            }
            Spacer(minLength: 0)
            Button { explaining = true } label: {
                Image(systemName: "info.circle").font(.title3)
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
            }
            .accessibilityLabel(KernelSetupCopy.info)
        }
        .overlay { Text(title).font(.headline).accessibilityAddTraits(.isHeader) }
        .padding(.horizontal, MeeshySpacing.lg)
    }

    private var title: String {
        switch flow.step {
        case .welcome, .ready, .creating: return String(localized: "kernel.title", defaultValue: "My Kernel")
        default: return KernelSetupCopy.createTitle
        }
    }

    // MARK: - Écrans

    @ViewBuilder private var screen: some View {
        switch flow.step {
        case .welcome:
            KernelSetupWelcome { flow.start(); onStart() }
        case .codeKind:
            KernelSetupKindChoice(kind: flow.kind, choose: { flow.chooseKind($0) }, onContinue: { flow.continueFromKind() })
        case .createCode:
            createCode
        case .confirmCode:
            confirmCode
        case .consent:
            KernelSetupConsent(accepted: $flow.acceptedNoRecovery,
                               address: KernelAlertAddress.masked(AuthManager.shared.currentUser?.email),
                               onContinue: { flow.acceptConsent() })
        case .categories:
            KernelSetupCategories(ownCode: flow.ownCode, toggle: { flow.toggle($0) },
                                  onCreate: { flow.finishCategories() }, onSkip: { flow.skipCategories() })
        case .categoryCode(let category):
            KernelPinPad(title: KernelSetupCopy.categoryCode(category), subtitle: KernelSetupCopy.categoryCodeHint,
                         warning: flow.mismatch ? KernelSetupCopy.mismatch : warning, rejection: rejection) { code in
                warning = flow.submitCategoryCode(code, for: category)
                if warning != nil { rejection += 1 }
            }
        case .categoryConfirm(let category):
            KernelPinPad(title: KernelSetupCopy.categoryConfirm(category), rejection: rejection) { code in
                flow.confirmCategoryCode(code, for: category)
                if flow.mismatch { rejection += 1 }
            }
        case .creating:
            VStack(spacing: MeeshySpacing.lg) {
                ProgressView().controlSize(.large)
                Text(KernelSetupCopy.creating).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .ready:
            KernelSetupReady(ownCount: ownApplied, onAdd: { adding = true }, onLater: onDone)
        case .interrupted:
            KernelSetupInterrupted(onRetry: { flow.retry() }, onLater: onClose)
        }
    }

    @ViewBuilder private var createCode: some View {
        if flow.kind == .alphanumeric {
            KernelSetupCodeField(draft: $flow.draft, checklist: checklist, onSwitch: { flow.chooseKind(.digits) }) {
                _ = flow.submitCode(personalWords: personalWords)
            }
        } else {
            KernelPinPad(title: KernelSetupCopy.createCode, subtitle: KernelSetupCopy.digitsHint,
                         warning: warning, allowsAlphanumeric: false, rejection: rejection) { code in
                flow.draft = code
                if flow.submitCode(personalWords: personalWords) { warning = nil } else {
                    warning = KernelSetupCopy.firstBrokenRule(checklist)
                    rejection += 1
                }
            }
        }
    }

    @ViewBuilder private var confirmCode: some View {
        VStack(spacing: MeeshySpacing.md) {
            if flow.kind == .alphanumeric {
                KernelSetupConfirmField(mismatch: flow.mismatch) { flow.confirm($0) }
            } else {
                KernelPinPad(title: KernelSetupCopy.confirmCode, subtitle: KernelSetupCopy.confirmHint,
                             warning: flow.mismatch ? KernelSetupCopy.mismatch : nil, allowsAlphanumeric: false,
                             rejection: rejection) { code in
                    flow.confirm(code)
                    if flow.mismatch { rejection += 1 }
                }
            }
            Button(KernelSetupCopy.restart) { flow.restart() }.font(.footnote)
        }
    }

    private var checklist: KernelCodeChecklist {
        KernelCodeChecklist.evaluate(flow.draft, kind: flow.kind, personalWords: personalWords)
    }

    private var personalWords: [String] {
        guard let user = AuthManager.shared.currentUser else { return [] }
        return [user.username, user.firstName, user.lastName].compactMap { $0 }
    }

    // MARK: - Création (tout ou rien)

    private func create() async {
        guard let code = flow.code else { return }
        switch await model.create(code: code) {
        case .created:
            var applied = 0
            for (category, own) in flow.categoryCodes.sorted(by: { $0.key.rawValue < $1.key.rawValue })
            where await model.setOwnCode(own, for: category) {
                applied += 1
            }
            ownApplied = applied
            flow.created()
        case .createdButLocked:
            flow.created()
            onDone()
        case .failed:
            await model.refresh()
            if case .locked = model.phase {
                flow.created()
                onDone()
            } else {
                flow.creationFailed()
            }
        }
    }
}

/// La barre de progression des cinq étapes et « Étape n sur 5 ».
struct KernelSetupProgress: View {
    let step: Int

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            HStack(spacing: MeeshySpacing.xs) {
                ForEach(1...KernelSetupFlow.totalSteps, id: \.self) { index in
                    Capsule().fill(index <= step ? MeeshyColors.indigo500 : Color.secondary.opacity(0.25)).frame(height: 3)
                }
            }
            Text(KernelSetupCopy.stepOf(step)).font(.caption).foregroundStyle(.secondary)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.sm)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(KernelSetupCopy.stepOf(step))
    }
}
