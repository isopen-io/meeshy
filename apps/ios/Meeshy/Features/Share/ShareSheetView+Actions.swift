import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Zone 2 : ce qu'on peut en faire

extension ShareSheetView {

    /// Publier (cochable comme un destinataire, D2), « Modifier dans le
    /// studio », puis Enregistrer, Copier, Imager, Partager hors de Meeshy. Une
    /// entrée interdite n'apparaît pas ; une ligne grise dit pourquoi.
    @ViewBuilder
    func actionsZone(_ plan: SharePlan) -> some View {
        let publications = model.offeredPublications
        let studio = plan.offers(.studio) && actions.onCompose != nil && model.studioHasMatter
        let tools = toolActions(plan)
        let reason = withheldLine(plan)
        // Après un envoi, l'extension doit encore relayer ses cibles chiffrées : remettre le partage au Kernel les perdrait.
        let kernelKeep = model.hasSent || model.hasNothingToSend ? nil : actions.kernelKeep
        if !publications.isEmpty || studio || !tools.isEmpty || kernelKeep != nil || reason != nil {
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                if !publications.isEmpty || studio {
                    sectionHeader(ShareSheetCopy.publishZone).padding(.horizontal, -MeeshySpacing.lg)
                    publicationRow(publications, studio: studio)
                }
                if !tools.isEmpty || kernelKeep != nil {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: MeeshySpacing.sm) {
                            // « Partager » garde la tête (#21306) ; le Kernel suit, visible sans défiler (#26192).
                            if tools.contains(.shareOut) { toolChip(.shareOut, plan: plan) }
                            if let keep = kernelKeep { kernelChip(keep) }
                            ForEach(tools.filter { $0 != .shareOut }, id: \.self) { tool in toolChip(tool, plan: plan) }
                        }
                        .padding(.vertical, 1)
                        .meeshyMotion(.morph, value: copiedTool)
                    }
                    .task(id: copiedTool) {
                        guard copiedTool != nil, await cancellableSleep(for: .seconds(2)) else { return }
                        copiedTool = nil
                    }
                }
                if let reason {
                    MeeshyInfoNoted(note: withheldReason(plan).flatMap(ShareSheetCopy.withheldNote), openNoteID: $openNoteID, tint: theme.textMuted) {
                        Label(reason, systemImage: "info.circle")
                            .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                            .foregroundStyle(theme.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
        }
    }

    /// Les outils que le plan offre ET que l'hôte sait exécuter.
    func toolActions(_ plan: SharePlan) -> [ShareAction] {
        // #21306 : « Partager » (hors de Meeshy) en tête, bien visible ; puis
        // Enregistrer et les copies.
        [ShareAction.shareOut, .save, .copyLink, .copyText, .imager].filter { action in
            // Un fichier remis à l'écran sort de Meeshy quand son hôte sait le remettre (#26952).
            guard plan.offers(action) || (action == .shareOut && holdsHostFiles) else { return false }
            switch action {
            case .save: return actions.onSave != nil
            case .imager: return actions.onImageDiscussion != nil
            case .shareOut: return actions.onShareOut != nil || shareURL != nil || copyableText != nil
            case .copyLink: return shareURL != nil || copyableText != nil
            case .copyText: return copyableText != nil
            default: return false
            }
        }
    }

    private var holdsHostFiles: Bool {
        guard actions.onShareOut != nil, case .incoming(let incoming) = model.subject else { return false }
        return !incoming.media.isEmpty
    }

    /// La raison la plus parlante de ce qui n'est pas rendu — une seule ligne.
    func withheldLine(_ plan: SharePlan) -> String? {
        withheldReason(plan).map(ShareSheetCopy.withheld)
    }

    func withheldReason(_ plan: SharePlan) -> ShareWithheldReason? {
        let priority: [ShareWithheldReason] = [.flame, .blurred, .encrypted, .citesProtected, .tooManyForPublication, .singlePhotoNotAReel]
        return priority.first { reason in plan.withheld.contains { $0.reason == reason } }
    }

    /// Story, Post, Reel : des puces du kit à choix multiple ; « Modifier dans le studio » est une puce
    /// d'ACTION de la même rangée, qui ferme la feuille et ouvre le studio.
    private func publicationRow(_ publications: [PublicationTarget], studio: Bool) -> some View {
        let chips = publications.map { target in
            MeeshyChip(id: SharePublishChip.target(target), title: ShareSheetCopy.publication(target),
                       systemImage: Self.symbol(for: target), tint: accent, isEnabled: !model.hasSent)
        } + (studio ? [MeeshyChip(id: SharePublishChip.studio, title: ShareSheetCopy.studio,
                                  systemImage: FullscreenChromeSymbol.compose, kind: .action, tint: accent,
                                  isEnabled: !model.isPreparing,
                                  hint: model.isPreparing ? ShareSheetCopy.preparing : nil)] : [])
        return MeeshyChipRow(
            chips,
            selection: Set(model.publications.map(SharePublishChip.target)),
            label: ShareSheetCopy.publishZone,
            mode: .multiple,
            surface: .theme,
            size: .compact,
            onChange: { _, tapped in choosePublication(tapped) },
            onAction: { _ in close(); actions.onCompose?() }
        )
    }

    private func choosePublication(_ chip: SharePublishChip) {
        guard case .target(let target) = chip else { return }
        let isOn = model.publications.contains(target)
        if !isOn, let piece = model.publishableAttachment,
           PublicationTargetRule.needsCaptureConfirmation(capturedInApp: piece.capturedInApp, target: target) {
            pendingCapture = target
        } else {
            model.togglePublication(target)
        }
    }

    private static func symbol(for target: PublicationTarget) -> String {
        switch target {
        case .story: return "circle.dashed"
        case .post: return "square.grid.2x2"
        case .reel: return "play.rectangle"
        }
    }

    @ViewBuilder
    private func toolChip(_ tool: ShareAction, plan: SharePlan) -> some View {
        switch tool {
        case .shareOut:
            if let prepare = actions.onShareOut {
                // Un média part en FICHIER, avec sa légende (#25184).
                Button {
                    isPreparingShareOut = true
                    Task {
                        let items = await prepare()
                        isPreparingShareOut = false
                        outgoingItems = items.map(ShareOutgoingItems.init(items:))
                    }
                } label: { shareOutLabel }
                    .buttonStyle(.plain)
                    .disabled(isPreparingShareOut)
            } else if model.linkableCard != nil {
                // Une carte suivie : la feuille du système part avec le lien de
                // l'utilisateur, frappé à l'ouverture (#14310) ou retenté ici.
                Button {
                    Task {
                        guard let url = await model.ensureCardLink() else { return }
                        outgoingLink = ShareOutgoingLink(url: url)
                    }
                } label: { shareOutLabel }
                    .buttonStyle(.plain)
            } else if let url = shareURL {
                ShareLink(item: url) { shareOutLabel }
            } else if let text = copyableText {
                ShareLink(item: text) { shareOutLabel }
            }
        case .copyLink:
            Button {
                if model.linkableCard != nil {
                    Task { copy(await model.ensureCardLink()?.absoluteString, from: .copyLink) }
                } else {
                    copy(shareURL?.absoluteString ?? copyableText, from: .copyLink)
                }
            } label: { toolLabel(ShareSheetCopy.copyLink, copiedTool == .copyLink ? "checkmark" : "link") }
                .buttonStyle(.plain)
        case .copyText:
            Button { copy(copyableText, from: .copyText) } label: {
                toolLabel(ShareSheetCopy.copyText, copiedTool == .copyText ? "checkmark" : "doc.on.doc")
            }
                .buttonStyle(.plain)
        case .save:
            Button { close(); actions.onSave?() } label: { toolLabel(ShareSheetCopy.save, "square.and.arrow.down") }
                .buttonStyle(.plain)
                .modifier(ShareAwaitsPieces(isPreparing: model.isPreparing))
        case .imager:
            Button { close(); actions.onImageDiscussion?() } label: { toolLabel(ShareSheetHostBridge.imagerLabel, ShareSheetHostBridge.imagerSymbol) }
                .buttonStyle(.plain)
        default:
            EmptyView()
        }
    }

    private func kernelChip(_ keep: ShareKernelKeep) -> some View {
        Button { close(); keep.perform(model.subject) } label: { toolLabel(keep.title, keep.symbol) }
            .buttonStyle(.plain)
            .modifier(ShareAwaitsPieces(isPreparing: model.isPreparing))
            .accessibilityIdentifier("share-sheet-keep-in-kernel")
    }

    /// « Partager » : la sortie de Meeshy, le seul bouton plein de la rangée (#21306).
    /// Pendant que l'hôte prépare le fichier, l'icône cède la place à l'indicateur.
    private var shareOutLabel: some View {
        Label {
            Text(ShareSheetCopy.shareOut)
        } icon: {
            if isPreparingShareOut {
                ProgressView().tint(.white)
            } else {
                Image(systemName: "square.and.arrow.up")
            }
        }
        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
        .foregroundStyle(Color.white)
        .padding(.horizontal, MeeshySpacing.md)
        .frame(minHeight: MeeshyControlSize.tapTarget)
        .background(Capsule().fill(accent))
        .contentShape(Capsule())
        .accessibilityIdentifier("share-sheet-share-out")
    }

    private func toolLabel(_ title: String, _ symbol: String) -> some View {
        Label(title, systemImage: symbol)
            .font(MeeshyFont.relative(MeeshyFont.subheadSize))
            .foregroundStyle(theme.textPrimary)
            .padding(.horizontal, MeeshySpacing.md)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .background(Capsule().fill(MeeshyColors.surfaceFill(isDark: isDark)))
            .contentShape(Capsule())
    }

    private func copy(_ text: String?, from tool: ShareAction) {
        guard let text, !text.isEmpty else { return }
        UIPasteboard.general.string = text
        HapticFeedback.success()
        ShareSheetHostBridge.announce(ShareSheetCopy.copied, open: nil)
        copiedTool = tool
    }

    /// L'URL d'un lien ou d'une carte.
    var shareURL: URL? {
        switch model.subject {
        case .link(let url): return url
        case .card(let card): return card.url
        case .incoming(let incoming): return incoming.media.isEmpty ? incoming.link : nil
        case .messages, .piece, .text: return nil
        }
    }

    /// Les messages gardés, dans l'ordre, tels que la bulle les montre (#21305).
    static func copyableText(of messages: [Message], kept: Set<String>, displayed: ((Message) -> String)?) -> String? {
        let text = messages
            .filter { kept.contains($0.id) && !$0.content.isEmpty }
            .map { displayed?($0) ?? $0.content }
            .joined(separator: "\n")
        return text.isEmpty ? nil : text
    }

    /// Le texte des messages qui partent, dans l'ordre.
    var copyableText: String? {
        switch model.subject {
        case .messages(let messages, _, _):
            return Self.copyableText(of: messages, kept: Set(model.plan.kept), displayed: actions.displayedText)
        case .text(let text): return text
        case .link(let url): return url.absoluteString
        case .card(let card): return card.url?.absoluteString
        case .incoming(let incoming): return incoming.media.isEmpty ? incoming.text : nil
        case .piece: return nil
        }
    }
}

/// Un geste qui emporte les fichiers attend qu'ils soient copiés (#26812) : la
/// puce garde sa place, s'atténue, et dit pourquoi.
private struct ShareAwaitsPieces: ViewModifier {
    let isPreparing: Bool

    func body(content: Content) -> some View {
        content
            .disabled(isPreparing)
            .opacity(isPreparing ? MeeshyOpacity.strong : 1)
            .accessibilityHint(isPreparing ? ShareSheetCopy.preparing : "")
    }
}

/// Une puce de la rangée « Publier » : une cible de publication, ou l'action « studio ».
nonisolated enum SharePublishChip: Hashable, Sendable {
    case target(PublicationTarget)
    case studio
}

/// Le lien prêt à partir hors de Meeshy — l'identité de la feuille présentée.
struct ShareOutgoingLink: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

/// Le fichier d'un média et sa légende, prêts à partir hors de Meeshy (#25184).
struct ShareOutgoingItems: Identifiable {
    let id = UUID()
    let items: [Any]
}

/// La feuille du système, portable : l'écran de partage est aussi compilé
/// dans l'extension de partage, qui n'a pas le `ShareSheet` de l'app.
struct ShareOutActivityView: UIViewControllerRepresentable {
    let activityItems: [Any]
    let onFinish: () -> Void

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
        controller.completionWithItemsHandler = { _, _, _, _ in onFinish() }
        return controller
    }

    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
