import Foundation

// MARK: - Un lien posé sur la scène (#25072)

/// **Un lien se pose sur la scène comme un sticker** : un `StorySticker` dont
/// le gabarit est de famille `.link`, l'adresse dans l'emplacement `linkUrl`.
/// Aucun genre d'objet nouveau, donc un serveur et un lecteur d'avant le lisent
/// comme un sticker ordinaire, son repli 🔗 compris.
///
/// **Une adresse de scène n'ouvre que le web.** `safeURL` est le miroir exact
/// de `isSafeSceneLinkUrl` (`packages/shared/utils/scene-link.ts`), que la
/// passerelle applique à l'écriture : http ou https, un hôte, ni identifiants,
/// ni blanc, ni caractère de contrôle, 2 048 caractères au plus. Le lecteur
/// la rejoue avant d'ouvrir : une story écrite avant la garde ne passe pas.
public enum SceneLink {

    public static let urlSlot = "linkUrl"
    public static let titleSlot = "linkTitle"
    public static let hostSlot = "linkHost"
    public static let maxLength = 2048

    private static let webSchemes: Set<String> = ["https", "http"]

    /// L'adresse, si elle n'ouvre que le web ; `nil` sinon.
    public static func safeURL(_ raw: String?) -> URL? {
        guard let raw, !raw.isEmpty, raw.count <= maxLength, !carriesBlankOrControl(raw),
              let url = URL(string: raw),
              let scheme = url.scheme?.lowercased(), webSchemes.contains(scheme),
              url.user == nil, url.password == nil,
              let host = url.host, !host.isEmpty else { return nil }
        return url
    }

    /// **Ce que l'auteur tape ou colle**, sans les blancs autour. Sans schéma
    /// (« meeshy.me/p/1 »), l'adresse se lit en https ; un AUTRE schéma
    /// (`javascript:`, `file:`) n'est jamais réécrit, il est refusé.
    public static func typed(_ text: String) -> URL? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        return safeURL(declaresScheme(trimmed) ? trimmed : "https://" + trimmed)
    }

    /// Les emplacements d'un lien posé : l'adresse (jamais dessinée), le titre
    /// de l'aperçu s'il y en a un, l'hôte. Trois VALEURS : un titre de page
    /// ne part pas à la traduction.
    public static func slots(url: URL, title: String?) -> [String: String] {
        var slots = [urlSlot: url.absoluteString, hostSlot: displayHost(of: url)]
        let titre = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !titre.isEmpty { slots[titleSlot] = titre }
        return slots
    }

    /// L'hôte tel qu'on le lit : en minuscules, sans `www.`.
    public static func displayHost(of url: URL) -> String {
        let host = (url.host ?? "").lowercased()
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    /// L'adresse qu'ouvre ce sticker, s'il est un lien et si elle est sûre.
    public static func url(of sticker: StorySticker) -> URL? {
        guard StickerTemplateCatalog.template(id: sticker.templateId)?.family == .link else { return nil }
        return safeURL(sticker.slots[urlSlot])
    }

    private static func carriesBlankOrControl(_ text: String) -> Bool {
        text.unicodeScalars.contains { scalar in
            CharacterSet.whitespacesAndNewlines.contains(scalar)
                || CharacterSet.controlCharacters.contains(scalar)
        }
    }

    /// Un schéma est un préfixe `lettre(lettre|chiffre|+|.|-)*:` qui n'est pas
    /// suivi d'un port : « meeshy.me:8080 » est un hôte, « javascript:x » un schéma.
    private static func declaresScheme(_ text: String) -> Bool {
        guard let colon = text.firstIndex(of: ":") else { return false }
        let head = text[text.startIndex..<colon]
        guard let first = head.unicodeScalars.first, CharacterSet.letters.contains(first) else { return false }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "+.-"))
        guard head.unicodeScalars.allSatisfy({ allowed.contains($0) }) else { return false }
        let after = text[text.index(after: colon)...]
        guard let next = after.unicodeScalars.first else { return true }
        return !CharacterSet.decimalDigits.contains(next)
    }
}
