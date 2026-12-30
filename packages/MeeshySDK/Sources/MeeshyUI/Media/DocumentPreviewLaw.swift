import Foundation
import WebKit
import os
import MeeshySDK

/// **Ce qu'un document reçu a le droit de faire quand on l'ouvre** (#25945).
///
/// Servi par le réseau, il arrive avec les en-têtes de la passerelle. Relu depuis
/// l'appareil, il n'en a plus aucun : c'est ici que se décide ce qui se montre.
/// Un document ACTIF (HTML, SVG, XML) n'a pas d'aperçu, et il suffit d'un seul
/// indice — nom, adresse ou type déclaré — pour le reconnaître : un nom trompeur
/// ne le fait pas passer. Un fichier local ne s'ouvre que s'il est d'un type PASSIF.
nonisolated enum DocumentPreviewLaw {

    private static let activeExtensions: Set<String> = [
        "html", "htm", "xhtml", "xht", "shtml", "mht", "mhtml", "webarchive", "svg", "svgz", "xml", "xsl", "xslt"
    ]
    private static let activeTypes: Set<String> = ["text/html", "text/xml", "application/xml", "multipart/related", "application/x-webarchive"]
    /// Un classeur n'y est pas : le système ne change de feuille que par des scripts de page.
    /// Coupés, il ne montrerait que la première, sans le dire.
    private static let passiveExtensions: Set<String> = [
        "pdf", "txt", "csv", "rtf", "doc", "docx", "ppt", "pptx", "pages", "key"
    ]

    /// L'adresse à ouvrir pour `attachment` : `nil` quand il n'a pas d'aperçu.
    static func previewURL(for attachment: MeeshyMessageAttachment) -> URL? {
        guard !attachment.fileUrl.isEmpty, !isActive(attachment) else { return nil }
        return readableURL(for: attachment.fileUrl)
    }

    /// La copie de l'appareil quand elle existe et qu'elle est passive, sinon l'adresse servie.
    static func readableURL(for fileUrl: String) -> URL? {
        guard let resolved = MeeshyConfig.resolveMediaURL(fileUrl) else { return nil }
        guard !resolved.isFileURL else { return isPassive(resolved) ? resolved : nil }
        guard let local = CacheCoordinator.documentLocalFileURL(for: resolved.absoluteString), isPassive(local) else { return resolved }
        return local
    }

    /// Un document servi dont la copie se lira sur l'appareil : son adresse porte déjà le
    /// type passif que cette copie gardera.
    static func readsFromDevice(_ attachment: MeeshyMessageAttachment) -> Bool {
        guard !attachment.fileUrl.isEmpty, !isActive(attachment),
              let served = MeeshyConfig.resolveMediaURL(attachment.fileUrl) else { return false }
        return !served.isFileURL && isPassive(served)
    }

    static func isActive(_ attachment: MeeshyMessageAttachment) -> Bool {
        let address = URLComponents(string: attachment.fileUrl)?.path ?? attachment.fileUrl
        return isActiveType(attachment.mimeType)
            || [attachment.originalName, attachment.fileName, address].contains { activeExtensions.contains(fileExtension(of: $0)) }
    }

    private static func isActiveType(_ declared: String) -> Bool {
        let type = declared.prefix { $0 != ";" }.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return activeTypes.contains(type) || type.hasSuffix("+xml")
    }

    private static func isPassive(_ file: URL) -> Bool {
        passiveExtensions.contains(file.pathExtension.lowercased())
    }

    private static func fileExtension(of name: String) -> String {
        let trimmed = name.trimmingCharacters(in: CharacterSet(charactersIn: ".").union(.whitespacesAndNewlines))
        return (trimmed as NSString).pathExtension.lowercased()
    }
}

/// **La lecture d'un fichier local sans script ni sortie sur le réseau** : ni image, ni
/// feuille de style, ni cadre distant, ni navigation. Sans la liste de blocage, rien
/// ne se charge : le doute ne s'ouvre pas.
@MainActor
final class LocalDocumentReader: NSObject, WKNavigationDelegate {
    // iOS 26.1 : deinit synthétisée isolée → double-free au démontage hors tâche.
    nonisolated deinit {}

    private static let ruleListIdentifier = "me.meeshy.document.local-only"
    private static let remoteBlocked = """
    [{"trigger":{"url-filter":"^https?:"},"action":{"type":"block"}},
     {"trigger":{"url-filter":"^wss?:"},"action":{"type":"block"}},
     {"trigger":{"url-filter":"^ftp:"},"action":{"type":"block"}}]
    """

    func open(_ file: URL, in webView: WKWebView) {
        webView.navigationDelegate = self
        Task { [weak webView] in
            do {
                let rules = try await WKContentRuleListStore.default()
                    .compileContentRuleList(forIdentifier: Self.ruleListIdentifier, encodedContentRuleList: Self.remoteBlocked)
                guard let webView, let rules else { return }
                webView.configuration.userContentController.add(rules)
                webView.loadFileURL(file, allowingReadAccessTo: file)
            } catch {
                Logger.media.error("Local document not opened, remote access could not be blocked: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, preferences: WKWebpagePreferences
    ) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        preferences.allowsContentJavaScript = false
        return (Self.staysOnDevice(navigationAction.request.url) ? .allow : .cancel, preferences)
    }

    /// Le fichier lui-même, et les pages que le système fabrique pour montrer un document bureautique.
    nonisolated static func staysOnDevice(_ url: URL?) -> Bool {
        guard let scheme = url?.scheme?.lowercased() else { return false }
        return ["file", "about", "x-apple-ql-id", "x-apple-ql-magic"].contains(scheme)
    }
}
