import MeeshySDK
import MeeshyUI
import SwiftUI

/// N0 → N2d — l'assistant qui crée le Kernel EN PLACE (#22450) : dans l'onglet
/// Meeshy du panneau comme dans Réglages › Sécurité, c'est la même vue. Une
/// décision par écran, une barre de progression, un (i) par écran, retour sans
/// perte. À la fin, on est dans le Kernel ouvert.
///
/// Tant qu'il a quitté la bienvenue, `model.setupInProgress` dit à chaque hôte
/// de le garder monté (N2c compris, quand le coffre est déjà `.open`).
struct KernelSetupView: View {
    @ObservedObject var model: KernelVaultModel
    /// « Fermer » et « Reprendre plus tard » : l'hôte décide où l'on revient.
    let onClose: () -> Void

    @State private var flow = KernelSetupFlow()
    @State private var explaining = false
    @State private var adding = false
    @State private var applying = false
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
        .sheet(isPresented: $adding, onDismiss: finish) { KernelAddView(model: model) }
        .task(id: flow.step) { if flow.step == .creating { await create() } }
        // N2c ne survit pas à un Kernel refermé : « Ajouter mes premiers fichiers » n'aurait plus d'effet.
        .adaptiveOnChange(of: model.isOpen) { _, open in if !open, flow.step == .ready { finish() } }
        // Page quittée (autre onglet, panneau fermé) : rien de l'assistant ne reste en mémoire,
        // sauf une création en vol et des codes de dossier pas encore posés.
        .adaptiveOnChange(of: model.epoch) { _, _ in
            flow.pageLeft()
            if flow.step == .welcome { model.setupInProgress = false }
        }
    }

    private func finish() {
        model.setupInProgress = false
        flow = KernelSetupFlow()
    }

    // MARK: - En-tête

    /// Le titre est DANS la rangée, entre les deux boutons : il passe à la ligne
    /// aux grandes tailles de texte au lieu de les chevaucher, et VoiceOver le lit en premier.
    private var header: some View {
        HStack(spacing: MeeshySpacing.sm) {
            leading.frame(minWidth: MeeshyControlSize.tapTarget, alignment: .leading)
            Text(title).font(.headline).multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)
                .accessibilitySortPriority(1)
            Button { explaining = true } label: {
                Image(systemName: "info.circle").font(.title3)
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
            }
            .accessibilityLabel(KernelSetupCopy.info)
        }
        .accessibilityElement(children: .contain)
        .padding(.horizontal, MeeshySpacing.lg)
    }

    @ViewBuilder private var leading: some View {
        if flow.step == .welcome {
            Button(KernelSetupCopy.close) { finish(); onClose() }
        } else if flow.canGoBack {
            Button(KernelSetupCopy.back) { warning = nil; flow.back() }
        }
    }

    private var title: String {
        switch flow.step {
        case .welcome, .ready, .creating, .ownCodesPending: return String(localized: "kernel.title", defaultValue: "My Kernel")
        default: return KernelSetupCopy.createTitle
        }
    }

    // MARK: - Écrans

    @ViewBuilder private var screen: some View {
        switch flow.step {
        case .welcome:
            KernelSetupWelcome { flow.start(); model.setupInProgress = true }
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
            KernelSetupReady(ownCount: flow.appliedOwn, onAdd: { adding = true }, onLater: finish)
        case .interrupted:
            KernelSetupInterrupted(onRetry: { flow.retry() }, onLater: { finish(); onClose() })
        case .ownCodesPending:
            KernelSetupOwnCodesPending(model: model, categories: flow.categoryCodes.keys.sorted { $0.rawValue < $1.rawValue },
                                       isApplying: applying,
                                       onApply: { Task { await applyPending() } },
                                       onKeep: { flow.abandonOwnCodes(); if !model.isOpen { finish() } })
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
        let chosen = flow.categoryCodes
        switch await model.create(code: code) {
        case .created:
            let remaining = await model.applyOwnCodes(chosen)
            flow.created(remaining: remaining, applied: chosen.count - remaining.count)
        case .createdButLocked:
            flow.created(remaining: chosen, applied: 0)
        case .unconfirmed:
            await model.refresh()
            if case .locked = model.phase {
                flow.created(remaining: chosen, applied: 0)
            } else {
                flow.creationFailed()
            }
        case .failed:
            flow.creationFailed()
        }
        if flow.step == .ready, !model.isOpen { finish() }
    }

    /// Les codes de dossier en attente, posés une fois le Kernel ouvert.
    private func applyPending() async {
        guard !applying, model.isOpen else { return }
        applying = true
        defer { applying = false }
        let pending = flow.categoryCodes
        let remaining = await model.applyOwnCodes(pending)
        flow.created(remaining: remaining, applied: pending.count - remaining.count)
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
