import Foundation
import MeeshySDK

/// **Ce qu'on accepte de télécharger pour le joindre** (retour porteur § 16) : une adresse servie par un tiers
/// (pièce jointe reçue, média d'une scène) ne devient une URL que si elle mène à l'une des origines CONFIGURÉES de
/// l'app (passerelle, magasin statique), même schéma, même hôte, même port. `file://`, un autre schéma, un hôte
/// étranger ou un sous-domaine piégé (`gate.meeshy.me.evil.com`) sont refusés AVANT tout réseau : sinon
/// `URLSession.download` copierait un fichier local de l'app vers une destination partageable.
nonisolated enum MeeshyDownloadOrigin {
    static func url(for address: String,
                    trusted origins: [String] = [MeeshyConfig.shared.serverOrigin, MeeshyConfig.shared.staticOrigin],
                    resolve: (String) -> URL? = MeeshyConfig.resolveMediaURL) -> URL? {
        guard let url = resolve(address), !url.isFileURL, let host = url.host?.lowercased() else { return nil }
        let admitted = origins.compactMap(URLComponents.init(string:)).contains { origin in
            origin.scheme?.lowercased() == url.scheme?.lowercased()
                && origin.host?.lowercased() == host
                && (origin.port ?? defaultPort(origin.scheme)) == (url.port ?? defaultPort(url.scheme))
        }
        return admitted ? url : nil
    }

    private static func defaultPort(_ scheme: String?) -> Int? {
        switch scheme?.lowercased() {
        case "https": return 443
        case "http": return 80
        default: return nil
        }
    }
}
