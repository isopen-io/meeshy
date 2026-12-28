import MeeshySDK
import MeeshyUI
import SwiftUI

/// N0 → N2d — l'assistant qui crée le Kernel EN PLACE (#22450) : dans l'onglet
/// Meeshy du panneau comme dans Réglages › Sécurité, c'est la même vue. Une
/// décision par écran, une barre de progression, un (i) par écran, retour sans
/// perte. À la fin, on est dans le Kernel ouvert.
///
/// Le flow vit dans le modèle (`model.setupFlow`), en mémoire : démonter cette
/// vue (autre source, autre onglet) ne perd ni une création en vol ni des
/// codes de dossier en attente, et chaque sortie du Kernel ramène l'assistant
/// à ce qui a encore un sens (`KernelVaultModel.setupPageLeft`). Tant qu'il a
/// quitté la bienvenue, `model.setupInProgress` dit à chaque hôte de le garder
/// monté (N2c compris, quand le coffre est déjà `.open`).
struct KernelSetupView: View {
    @ObservedObject var model: KernelVaultModel
    /// Faux quand l'hôte porte déjà « Fermer » dans sa barre : la bienvenue ne le redouble pas.
    var showsClose = true
    /// « Fermer » et « Reprendre plus tard » : l'hôte décide où l'on revient.
    let onClose: () -> Void

    @State private var explaining = false
    @State private var applying = false
    @State private var rejection = 0
    @State private var warning: String?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    @Environment(\.composerPanelNeeds) private var panelNeeds
    @Environment(\.kernelCodeHaptic) private var haptic

    var body: some View {
        VStack(spacing: 0) {
            header
            if explaining {
                Text(KernelSetupCopy.explanation(flow.step))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.bottom, MeeshySpacing.sm)
                    .accessibilityHidden(true)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
            if let number = flow.stepNumber { KernelSetupProgress(step: number) }
            screen.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .meeshyGlassTone(.theme)
        .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: flow.step)
        .task(id: flow.step) { model.startSetupCreation() }
        .adaptiveOnChange(of: flow.step) { _, _ in explaining = false }
        .task(id: flow.stepNumber) { Self.panelNeed(stepNumber: flow.stepNumber).map { panelNeeds?($0) } }
    }

    /// Dès l'étape 1, le champ du code et son bouton tiennent dans le panneau :
    /// il monte à sa grande hauteur, comme pour le pavé (K1). La bienvenue N0
    /// laisse le panneau où il est.
    nonisolated static func panelNeed(stepNumber: Int?) -> ComposerPanelDetent? {
        stepNumber == nil ? nil : .large
    }

    private var flow: KernelSetupFlow { model.setupFlow }

    private func finish() { model.finishSetup() }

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
            trailing
        }
        .accessibilityElement(children: .contain)
        .padding(.horizontal, MeeshySpacing.lg)
    }

    @ViewBuilder private var leading: some View {
        if flow.step == .welcome {
            if showsClose {
                MeeshyGlassButton(systemImage: "xmark", label: KernelSetupCopy.close, size: .s36) { finish(); onClose() }
            }
        } else if flow.canGoBack {
            MeeshyGlassButton(systemImage: "chevron.backward", label: KernelSetupCopy.back, size: .s36) {
                warning = nil
                model.setupFlow.back()
            }
        }
    }

    /// La présentation se passe d'un geste, depuis chaque page qui n'est pas la dernière (elle a déjà « Créer ») ;
    /// les étapes gardent leur explication.
    @ViewBuilder private var trailing: some View {
        if flow.step == .welcome {
            MeeshyButton(KernelIntroCopy.skip, kind: .text, size: .s36) { model.beginSetup() }
                .opacity(flow.introPage.next == nil ? 0 : 1)
                .accessibilityHidden(flow.introPage.next == nil)
                .allowsHitTesting(flow.introPage.next != nil)
        } else {
            MeeshyGlassButton(systemImage: explaining ? "info.circle.fill" : "info.circle",
                              label: KernelSetupCopy.info, value: KernelSetupCopy.explanation(flow.step),
                              size: .s36, activation: .expanded(explaining)) {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { explaining.toggle() }
            }
        }
    }

    private var title: String {
        switch flow.step {
        case .welcome, .ready, .creating, .ownCodesPending: return String(localized: "kernel.title", defaultValue: "Kernel")
        default: return KernelSetupCopy.createTitle
        }
    }

    // MARK: - Écrans

    @ViewBuilder private var screen: some View {
        switch flow.step {
        case .welcome:
            KernelIntroView(page: flow.introPage,
                            alertsByMail: KernelAlertAddress.masked(AuthManager.shared.currentUser?.email) != nil,
                            finalLabel: KernelSetupCopy.createMine,
                            onSelect: { model.setupFlow.showIntroPage($0) },
                            onContinue: { if flow.introPage.next == nil { model.beginSetup() } else { model.setupFlow.continueIntro() } })
        case .codeKind:
            KernelSetupKindChoice(kind: flow.kind, choose: { model.setupFlow.chooseKind($0) }, onContinue: { model.setupFlow.continueFromKind() })
        case .createCode:
            createCode
        case .confirmCode:
            confirmCode
        case .consent:
            KernelSetupConsent(accepted: $model.setupFlow.acceptedNoRecovery,
                               address: KernelAlertAddress.masked(AuthManager.shared.currentUser?.email),
                               onContinue: { model.setupFlow.acceptConsent() })
        case .categories:
            KernelSetupCategories(ownCode: flow.ownCode, toggle: { model.setupFlow.toggle($0) },
                                  onCreate: { model.setupFlow.finishCategories() }, onSkip: { model.setupFlow.skipCategories() })
        case .categoryCode(let category):
            KernelPinPad(title: KernelSetupCopy.categoryCode(category), subtitle: KernelSetupCopy.categoryCodeHint,
                         warning: flow.mismatch ? KernelSetupCopy.mismatch : warning, rejection: rejection) { code, _ in
                warning = model.setupFlow.submitCategoryCode(code, for: category)
                answered(isRefused: warning != nil)
            }
        case .categoryConfirm(let category):
            KernelPinPad(title: KernelSetupCopy.categoryConfirm(category)) { code, _ in
                model.setupFlow.confirmCategoryCode(code, for: category)
                // Refusé, ce pavé a déjà laissé la place à celui du premier code : il ne vibrerait pas.
                haptic(flow.mismatch ? .error : .soft)
            }
        case .creating:
            KernelSetupCreating()
        case .ready:
            KernelSetupReady(ownCount: flow.appliedOwn, onOpen: finish)
        case .interrupted:
            KernelSetupInterrupted(onRetry: { model.setupFlow.retry() }, onLater: { finish(); onClose() })
        case .ownCodesPending:
            KernelSetupOwnCodesPending(model: model, categories: flow.categoryCodes.keys.sorted { $0.rawValue < $1.rawValue },
                                       isApplying: applying,
                                       onApply: { Task { await applyPending() } },
                                       onKeep: { model.setupFlow.abandonOwnCodes(); if !model.isOpen { finish() } })
        }
    }

    @ViewBuilder private var createCode: some View {
        if flow.kind == .alphanumeric {
            KernelSetupCodeField(draft: $model.setupFlow.draft, checklist: checklist, onSwitch: { model.setupFlow.chooseKind(.digits) }) {
                haptic(model.setupFlow.submitCode(personalWords: personalWords) ? .soft : .error)
            }
        } else {
            KernelPinPad(title: KernelSetupCopy.createCode, subtitle: KernelSetupCopy.digitsHint,
                         warning: warning, allowsAlphanumeric: false, rejection: rejection) { code, _ in
                model.setupFlow.draft = code
                let isAccepted = model.setupFlow.submitCode(personalWords: personalWords)
                warning = isAccepted ? nil : KernelSetupCopy.firstBrokenRule(checklist)
                answered(isRefused: !isAccepted)
            }
        }
    }

    @ViewBuilder private var confirmCode: some View {
        if flow.kind == .alphanumeric {
            KernelSetupConfirmField(mismatch: flow.mismatch, onConfirm: { code in
                model.setupFlow.confirm(code)
                haptic(flow.mismatch ? .error : .soft)
            }, onRestart: { model.setupFlow.restart() })
        } else {
            VStack(spacing: MeeshySpacing.sm) {
                KernelPinPad(title: KernelSetupCopy.confirmCode, subtitle: KernelSetupCopy.confirmHint,
                             warning: flow.mismatch ? KernelSetupCopy.mismatch : nil, allowsAlphanumeric: false,
                             rejection: rejection) { code, _ in
                    model.setupFlow.confirm(code)
                    answered(isRefused: flow.mismatch)
                }
                MeeshyButton(KernelSetupCopy.restart, kind: .text, width: .fill) { model.setupFlow.restart() }
                    .padding(.horizontal, MeeshySpacing.lg)
            }
            .padding(.bottom, MeeshySpacing.md)
        }
    }

    /// Un refus vibre et secoue par le pavé, un code accepté vibre d'ici.
    private func answered(isRefused: Bool) {
        if isRefused { rejection += 1 } else { haptic(.soft) }
    }

    private var checklist: KernelCodeChecklist {
        KernelCodeChecklist.evaluate(flow.draft, kind: flow.kind, personalWords: personalWords)
    }

    private var personalWords: [String] {
        guard let user = AuthManager.shared.currentUser else { return [] }
        return [user.username, user.firstName, user.lastName].compactMap { $0 }
    }

    /// Les codes de dossier en attente, posés une fois le Kernel ouvert.
    private func applyPending() async {
        guard !applying, model.isOpen else { return }
        applying = true
        defer { applying = false }
        await model.applyPendingOwnCodes()
    }
}

/// La barre de progression des cinq étapes et « Étape n sur 5 ».
struct KernelSetupProgress: View {
    let step: Int

    var body: some View {
        MeeshyMeter(value: Double(step), total: Double(KernelSetupFlow.totalSteps), label: KernelSetupCopy.stepOf(step),
                    spokenValue: KernelSetupCopy.stepOf(step), form: .stepped(count: KernelSetupFlow.totalSteps), size: .s5,
                    startCaption: KernelSetupCopy.stepOf(step))
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.sm)
    }
}
