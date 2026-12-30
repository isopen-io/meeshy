import SwiftUI
import UIKit
import Combine
import WebKit
import MeeshySDK

/// Une action que l'hôte nomme et exécute dans la barre de la fiche, après « Télécharger » : la fiche ne sait pas ce qu'elle fait.
public struct DocumentHostAction {
    public let title: String
    public let systemImage: String
    public let perform: @MainActor () -> Void

    public init(title: String, systemImage: String, perform: @escaping @MainActor () -> Void) {
        self.title = title
        self.systemImage = systemImage
        self.perform = perform
    }
}

// MARK: - Document Viewer View

public struct DocumentViewerView<FullSheet: View>: View {
    public let attachment: MeeshyMessageAttachment
    public let context: MediaPlayerContext
    public var accentColor: String = MeeshyColors.brandPrimaryHex
    public var onDelete: (() -> Void)? = nil
    /// Hook paramétrique « Enregistrer » — délègue au composant unifié de
    /// l'app quand fourni ; nil = save Documents direct legacy.
    public var onSaveRequested: (() -> Void)? = nil
    /// #7362 — ce document est-il le SIEN ? Gouverne le rapport de
    /// consommation posé à l'ouverture (`DocumentOpenReport`) : un
    /// expéditeur qui relit son propre envoi ne s'auto-déclare pas
    /// destinataire. Défaut `false` — comportement historique inchangé pour
    /// les appelants qui ne connaissent pas encore la propriété (aperçus).
    public var isMe: Bool = false
    /// La porte de l'ouverture, posée par l'hôte : elle reçoit l'ouverture et la lance quand elle veut (après le
    /// rebond de la carte, #25231). `nil` : la carte s'ouvre aussitôt.
    public var openGate: ((@escaping () -> Void) -> Void)? = nil
    /// Ce que l'hôte fait de la fiche avant qu'elle se présente : lui donner une action (`offering`) et porter ce qu'elle
    /// ouvre.
    public let fullSheet: (DocumentFullSheet) -> FullSheet

    // Leaf view rendered per-bubble — do not @ObservedObject the ThemeManager
    // singleton (Zero Unnecessary Re-render). Dark/light comes reactively
    // from the environment instead.
    @Environment(\.colorScheme) private var colorScheme
    /// Le portillon de sortie posé par l'hôte (#9573), reposé sur ce que cette vue présente.
    @Environment(\.contentExitGate) private var exitGate
    /// Le bouclier de capture de l'hôte (#9574), reposé sur ce que cette vue présente.
    @Environment(\.isCaptureShielded) private var isCaptureShielded
    @State private var showFullViewer = false

    private var isDark: Bool { colorScheme == .dark || context.isImmersive }
    private var docType: DocumentMediaType { DocumentMediaType.detect(from: attachment) }

    public init(attachment: MeeshyMessageAttachment, context: MediaPlayerContext,
                accentColor: String = MeeshyColors.brandPrimaryHex, onDelete: (() -> Void)? = nil,
                onSaveRequested: (() -> Void)? = nil, isMe: Bool = false,
                openGate: ((@escaping () -> Void) -> Void)? = nil,
                @ViewBuilder fullSheet: @escaping (DocumentFullSheet) -> FullSheet) {
        self.attachment = attachment; self.context = context
        self.accentColor = accentColor; self.onDelete = onDelete
        self.onSaveRequested = onSaveRequested
        self.isMe = isMe
        self.openGate = openGate
        self.fullSheet = fullSheet
    }

    // MARK: - Body
    public var body: some View {
        Button(action: open) {
            if context == .composerAttachment {
                compactCard
            } else {
                richCard
            }
        }
        .buttonStyle(.plain)
        .sheet(isPresented: $showFullViewer) {
            fullSheet(DocumentFullSheet(
                attachment: attachment,
                docType: docType,
                accentColor: accentColor,
                onSaveRequested: onSaveRequested,
                isMe: isMe
            ))
            .contentExitGate(exitGate)
            .captureShield(isCaptureShielded)
        }
    }

    private func open() {
        guard let openGate else { return showFullViewer = true }
        openGate { showFullViewer = true }
    }

    // MARK: - Compact Card (composer attachment)
    private var compactCard: some View {
        VStack(spacing: MeeshySpacing.xs) {
            ZStack {
                RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                    .fill(
                        LinearGradient(
                            colors: [Color(hex: docType.color), Color(hex: docType.color).opacity(0.7)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: 52, height: 52)

                Image(systemName: docType.icon)
                    .font(.system(size: MeeshyIconSize.xl, weight: .semibold))
                    .foregroundStyle(.white)
            }
            .overlay(alignment: .topTrailing) {
                if let onDelete = onDelete {
                    Button { onDelete() } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: MeeshyIconSize.sm))
                            .foregroundStyle(MeeshyColors.error)
                            .background(Circle().fill(isDark ? Color.black : Color.white).frame(width: 12, height: 12))
                    }
                    .offset(x: 6, y: -6)
                    .accessibilityLabel(String(localized: "media.document.deleteAttachment", defaultValue: "Supprimer la pi\u{00E8}ce jointe", bundle: .module))
                }
            }

            Text(attachment.originalName.isEmpty ? docType.label : attachment.originalName)
                .meeshyScaledFont(MeeshyFont.captionSize, weight: .medium)
                .foregroundColor(isDark ? .white.opacity(0.7) : .black.opacity(0.6))
                .lineLimit(1)
                .frame(width: 60)
        }
    }

    // MARK: - Rich Card (message, feed)
    private var richCard: some View {
        HStack(spacing: MeeshySpacing.md) {
            ZStack {
                RoundedRectangle(cornerRadius: context.isCompact ? 10 : 12)
                    .fill(
                        LinearGradient(
                            colors: [Color(hex: docType.color), Color(hex: docType.color).opacity(0.7)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(
                        width: context.isCompact ? 42 : 50,
                        height: context.isCompact ? 42 : 50
                    )
                    .shadow(color: Color(hex: docType.color).opacity(0.3), radius: 4, y: 2)

                Image(systemName: docType.icon)
                    .font(.system(size: context.isCompact ? 17 : 20, weight: .semibold))
                    .foregroundStyle(.white)
            }

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(attachment.originalName.isEmpty ? docType.label : attachment.originalName)
                    .meeshyScaledFont(context.isCompact ? 12 : 13, weight: .semibold)
                    .foregroundStyle(isDark ? .white : .black)
                    .lineLimit(1)

                HStack(spacing: MeeshySpacing.xs) {
                    Text(docType.label)
                        .meeshyScaledFont(MeeshyFont.captionSize, weight: .medium)
                        .foregroundStyle(Color(hex: docType.color))

                    if attachment.fileSize > 0 {
                        Circle().fill(isDark ? Color.white.opacity(0.2) : Color.black.opacity(0.15)).frame(width: 3, height: 3)
                        Text(attachment.fileSizeFormatted)
                            .meeshyScaledFont(MeeshyFont.captionSize, weight: .medium)
                            .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
                    }

                    if let pages = attachment.pageCount {
                        Circle().fill(isDark ? Color.white.opacity(0.2) : Color.black.opacity(0.15)).frame(width: 3, height: 3)
                        Text(String(localized: "media.document.pages", defaultValue: "\(pages) pages", bundle: .module))
                            .meeshyScaledFont(MeeshyFont.captionSize, weight: .medium)
                            .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
                    }
                }
            }

            Spacer(minLength: 0)

            Image(systemName: "arrow.up.right.square")
                .font(.system(size: MeeshyIconSize.xs))
                .foregroundColor(isDark ? .white.opacity(0.25) : .black.opacity(0.18))

            if context.showsDeleteButton, let onDelete = onDelete {
                Button { onDelete() } label: {
                    Image(systemName: "xmark.circle.fill")
                        .meeshyScaledFont(MeeshyIconSize.sm)
                        .foregroundStyle(MeeshyColors.error)
                }
                .accessibilityLabel(String(localized: "media.document.deleteAttachment", defaultValue: "Supprimer la pi\u{00E8}ce jointe", bundle: .module))
            }
        }
        .padding(.horizontal, context.isCompact ? 10 : 14)
        .padding(.vertical, context.isCompact ? 8 : 12)
        .background(
            RoundedRectangle(cornerRadius: context.cornerRadius)
                .fill(MeeshyColors.surfaceFill(isDark: isDark))
                .overlay(
                    RoundedRectangle(cornerRadius: context.cornerRadius)
                        .stroke(MeeshyColors.hairline(isDark: isDark), lineWidth: MeeshyBorder.hairline)
                )
        )
    }
}

// MARK: - Document Full Sheet (WebView + QuickLook)

public struct DocumentFullSheet: View {
    public let attachment: MeeshyMessageAttachment
    public let docType: DocumentMediaType
    public let accentColor: String
    /// Hook paramétrique « Enregistrer » — délègue au composant unifié de
    /// l'app quand fourni ; nil = save Documents direct legacy.
    public var onSaveRequested: (() -> Void)? = nil
    /// #7362 — voir `DocumentViewerView.isMe`.
    public var isMe: Bool = false
    private var hostAction: DocumentHostAction?
    private var arrival: DocumentArrival?
    private var resumeArrival: () -> Void = {}

    @Environment(\.dismiss) private var dismiss
    // Do not @ObservedObject the ThemeManager singleton (Zero Unnecessary
    // Re-render); colorScheme drives the two derived colors below directly.
    @Environment(\.colorScheme) private var colorScheme
    /// Le portillon de sortie posé par l'hôte (#9573) : fermé, ni enregistrement, ni partage, ni copie.
    @Environment(\.contentExitGate) private var exitGate
    @State private var saveState: SaveState = .idle

    private nonisolated enum SaveState: Equatable, Sendable { case idle, saving, saved, failed }

    private var isDark: Bool { colorScheme == .dark }

    public init(attachment: MeeshyMessageAttachment, docType: DocumentMediaType, accentColor: String,
                onSaveRequested: (() -> Void)? = nil, isMe: Bool = false) {
        self.attachment = attachment; self.docType = docType; self.accentColor = accentColor
        self.onSaveRequested = onSaveRequested
        self.isMe = isMe
    }

    /// La même fiche, avec l'action de l'hôte ; `nil` : rien de plus dans la barre.
    public func offering(_ action: DocumentHostAction?) -> DocumentFullSheet {
        var sheet = self
        sheet.hostAction = action
        return sheet
    }

    /// La même fiche pendant que l'hôte rapatrie la copie de l'appareil (#26860) ; `nil` : elle montre le document.
    public func awaiting(_ arrival: DocumentArrival?, resume: @escaping () -> Void) -> DocumentFullSheet {
        var sheet = self
        sheet.arrival = arrival
        sheet.resumeArrival = resume
        return sheet
    }

    /// Vrai si l'aperçu lira la copie de l'appareil : la vue web n'a rien à télécharger de son côté.
    public var readsFromDevice: Bool { DocumentPreviewLaw.readsFromDevice(attachment) }

    nonisolated enum Stage: Equatable {
        case arriving(DocumentArrival)
        case document(URL)
        case noPreview
    }

    var stage: Stage {
        if let arrival, readsFromDevice { return .arriving(arrival) }
        return DocumentPreviewLaw.previewURL(for: attachment).map(Stage.document) ?? .noPreview
    }

    public var body: some View {
        NavigationStack {
            Group {
                switch stage {
                case .arriving(let arrival):
                    DocumentArrivalView(arrival: arrival, accentColor: accentColor, resume: resumeArrival)
                case .document(let url):
                    DocumentWebView(url: url, mayLeave: exitGate.mayLeave(attachment.id))
                case .noPreview:
                    noPreviewView
                }
            }
            .navigationTitle(attachment.originalName.isEmpty ? docType.label : attachment.originalName)
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { reportDocumentOpened() }
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button { dismiss() } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(Color(hex: accentColor))
                    }
                    .accessibilityLabel(String(localized: "common.close", defaultValue: "Fermer", bundle: .module))
                }

                ToolbarItem(placement: .navigationBarTrailing) {
                    if !attachment.fileUrl.isEmpty, exitGate.mayLeave(attachment.id) {
                        Button {
                            exitGate.perform(attachment.id) {
                                if let onSaveRequested {
                                    onSaveRequested()
                                } else {
                                    saveDocument()
                                }
                            }
                        } label: {
                            Group {
                                switch saveState {
                                case .idle:   Image(systemName: "arrow.down.to.line")
                                case .saving: ProgressView()
                                case .saved:  Image(systemName: "checkmark")
                                case .failed: Image(systemName: "xmark")
                                }
                            }
                            .foregroundStyle(Color(hex: accentColor))
                        }
                        .disabled(saveState == .saving || saveState == .saved)
                        .accessibilityLabel(String(localized: "media.document.download", defaultValue: "T\u{00E9}l\u{00E9}charger le document", bundle: .module))
                    }
                }

                ToolbarItem(placement: .navigationBarTrailing) {
                    if let hostAction, exitGate.mayLeave(attachment.id) {
                        Button { exitGate.perform(attachment.id) { hostAction.perform() } } label: {
                            Image(systemName: hostAction.systemImage)
                                .foregroundStyle(Color(hex: accentColor))
                        }
                        .accessibilityLabel(hostAction.title)
                    }
                }

                ToolbarItem(placement: .navigationBarTrailing) {
                    if exitGate.mayLeave(attachment.id),
                       let urlStr = attachment.fileUrl.isEmpty ? nil : attachment.fileUrl,
                       let url = MeeshyConfig.resolveMediaURL(urlStr) {
                        ShareLink(item: url) {
                            Image(systemName: "square.and.arrow.up")
                                .foregroundStyle(Color(hex: accentColor))
                        }
                    }
                }
            }
        }
        .settling($saveState, to: .idle, after: .seconds(2), animation: .default, when: { $0 == .saved || $0 == .failed })
    }

    /// Une copie que l'appelant peut déplacer : celle du cache si elle existe, sinon le
    /// réseau, qui reprend un téléchargement coupé (#26836).
    private static func temporaryCopy(of resolved: URL, at destination: URL) async throws {
        guard !resolved.isFileURL else {
            try FileManager.default.copyItem(at: resolved, to: destination)
            return
        }
        try await CacheCoordinator.shared.documents.copyFile(for: resolved.absoluteString, to: destination)
    }

    /// #7362 — la fiche plein écran se PRÉSENTE : c'est l'ouverture, distincte
    /// de l'enregistrement explicite ci-dessous. Un document reçu qu'on se
    /// contente de lire (sans le sauver dans Fichiers) doit déjà compter dans
    /// l'onglet « Ouvert » de « Vu par ».
    private func reportDocumentOpened() {
        guard !attachment.id.isEmpty, let body = DocumentOpenReport.bodyForOpening(isMine: isMe) else { return }
        AttachmentStatusReporter.report(attachmentId: attachment.id, body: body)
    }

    /// Saves the document into the Files app (Documents) in one tap.
    private func saveDocument() {
        guard exitGate.mayLeave(attachment.id), !attachment.fileUrl.isEmpty,
              let resolved = MeeshyConfig.resolveMediaURL(attachment.fileUrl) else { return }
        saveState = .saving
        Task {
            do {
                let ext = resolved.pathExtension.isEmpty
                    ? (attachment.originalName as NSString).pathExtension
                    : resolved.pathExtension
                let suffix = ext.isEmpty ? "" : ".\(ext)"
                let tempFile = FileManager.default.temporaryDirectory
                    .appendingPathComponent("doc_\(UUID().uuidString)\(suffix)")
                try await Self.temporaryCopy(of: resolved, at: tempFile)
                defer { try? FileManager.default.removeItem(at: tempFile) }

                let preferred = attachment.originalName.isEmpty ? nil : attachment.originalName
                _ = try MediaFileSaver.save(tempFile, preferredName: preferred)

                // P7-9 gap — parité avec ImageViewerView : reporter la
                // consommation `downloaded` pour que le panneau « Qui a vu »
                // reflète les téléchargements de DOCUMENTS, pas seulement les
                // images. Durable via l'outbox : un enregistrement hors-ligne
                // remonte au retour du réseau au lieu d'être perdu.
                if !attachment.id.isEmpty, !isMe {
                    let body = AttachmentStatusBody(action: "downloaded", playPositionMs: 0, durationMs: 0, complete: true)
                    AttachmentStatusReporter.report(attachmentId: attachment.id, body: body)
                }

                await MainActor.run {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
                        saveState = .saved
                    }
                    HapticFeedback.success()
                }
            } catch {
                await MainActor.run {
                    withAnimation { saveState = .failed }
                    HapticFeedback.error()
                }
            }
        }
    }

    private var noPreviewView: some View {
        VStack(spacing: MeeshySpacing.lg) {
            Image(systemName: docType.icon)
                .meeshyScaledFont(MeeshyIconSize.hero)
                .foregroundStyle(Color(hex: docType.color))

            Text(attachment.originalName.isEmpty ? String(localized: "media.document.defaultName", defaultValue: "Document", bundle: .module) : attachment.originalName)
                .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))

            Text(String(localized: "media.document.previewUnavailable", defaultValue: "Aper\u{00E7}u non disponible", bundle: .module))
                .meeshyScaledFont(MeeshyFont.labelSize)
                .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))

            if attachment.fileSize > 0 {
                Text(attachment.fileSizeFormatted)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                    .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
            }
        }
    }
}

// MARK: - Document Web View (WKWebView wrapper)

/// **Le lecteur de document, et TOUTES les sorties qu'une vue web embarque**
/// (#9573). Enregistrer et partager sont des boutons de la fiche ; la vue web
/// en porte d'autres, que le système offre sans rien demander : la sélection de
/// texte et son menu (Copier, Partager, Rechercher, Traduire), l'aperçu et le
/// menu d'un lien ou d'une image à l'appui long (Enregistrer l'image, Copier,
/// Partager), et le glisser-déposer vers une autre application sur iPad.
///
/// `mayLeave` est OBLIGATOIRE : un site d'appel ne peut pas l'oublier. Faux, la
/// vue web ne laisse que LIRE — voir `DocumentWebView.Interaction`.
public struct DocumentWebView: UIViewRepresentable {
    public let url: URL
    public let mayLeave: Bool

    public init(url: URL, mayLeave: Bool) {
        self.url = url
        self.mayLeave = mayLeave
    }

    /// Ce que la vue web laisse faire au lecteur — valeur pure, lue par
    /// `makeWebView` et par ses témoins.
    public struct Interaction: Equatable, Sendable {
        /// Sélection de texte, donc Copier / Partager / Rechercher / Traduire.
        public let selectsText: Bool
        /// Aperçu et menu contextuel d'un lien à l'appui long.
        public let previewsLinks: Bool
        /// Glisser un texte, un lien ou une image hors de la vue.
        public let dragsContent: Bool
        /// Feuille de style injectée : ni sélection ni menu d'appui long, y
        /// compris sur les images. `nil` quand le contenu peut sortir.
        public let sealingStyle: String?

        public static let open = Interaction(selectsText: true, previewsLinks: true, dragsContent: true, sealingStyle: nil)

        public static let sealed = Interaction(
            selectsText: false, previewsLinks: false, dragsContent: false,
            sealingStyle: "*{-webkit-user-select:none!important;user-select:none!important;"
                + "-webkit-touch-callout:none!important;-webkit-user-drag:none!important}"
        )

        public init(mayLeave: Bool) {
            self = mayLeave ? .open : .sealed
        }

        public init(selectsText: Bool, previewsLinks: Bool, dragsContent: Bool, sealingStyle: String?) {
            self.selectsText = selectsText
            self.previewsLinks = previewsLinks
            self.dragsContent = dragsContent
            self.sealingStyle = sealingStyle
        }
    }

    /// La vue web configurée pour ce portillon — sans rien charger encore.
    public static func makeWebView(mayLeave: Bool) -> WKWebView {
        let interaction = Interaction(mayLeave: mayLeave)
        let config = WKWebViewConfiguration()
        config.preferences.isTextInteractionEnabled = interaction.selectsText
        // Le cache du navigateur garderait, hors de toute purge, ce qui vient d'être lu.
        config.websiteDataStore = .nonPersistent()
        if let style = interaction.sealingStyle {
            let source = "var s=document.createElement('style');s.textContent=\"\(style)\";"
                + "(document.head||document.documentElement).appendChild(s);"
            config.userContentController.addUserScript(
                WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: false)
            )
        }
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.allowsLinkPreview = interaction.previewsLinks
        if !interaction.dragsContent {
            Self.removeDragInteractions(from: webView)
        }
        return webView
    }

    /// Retire les interactions de glisser que la vue web installe sur elle-même
    /// et sur sa vue de contenu.
    static func removeDragInteractions(from webView: WKWebView) {
        let views: [UIView] = [webView, webView.scrollView] + webView.scrollView.subviews
        for view in views {
            for interaction in view.interactions where interaction is UIDragInteraction {
                view.removeInteraction(interaction)
            }
        }
    }

    @MainActor public final class Coordinator {
        nonisolated deinit {}
        private let reader = LocalDocumentReader()
        func open(_ file: URL, in webView: WKWebView) { reader.open(file, in: webView) }
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    public func makeUIView(context: Context) -> WKWebView {
        let webView = Self.makeWebView(mayLeave: mayLeave)
        if url.isFileURL {
            context.coordinator.open(url, in: webView)
        } else {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    public func updateUIView(_ uiView: WKWebView, context: Context) {}
}
