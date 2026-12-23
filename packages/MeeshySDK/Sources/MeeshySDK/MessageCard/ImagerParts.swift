import Foundation

/// **EXPORTER EN TOUT OU PARTIE** (#25964) — LOI PURE à trois miroirs, vecteurs
/// `packages/shared/fixtures/imager/parts.vectors.json`.
///
/// La citation, le texte, les médias et le lien se masquent. Une carte garde
/// TOUJOURS un élément de son corps (texte, média ou lien) : une image vide
/// n'est pas un export. Ces choix tiennent au contenu, pas au goût : ils ne
/// s'enregistrent pas dans le format par défaut.
public enum ImagerPart: String, CaseIterable, Codable, Sendable {
    case quote, text, media, link

    public var isBody: Bool { self != .quote }

    private static func ordered(_ parts: some Sequence<ImagerPart>) -> [ImagerPart] {
        let kept = Set(parts)
        return allCases.filter(kept.contains)
    }

    public static func visible(_ present: [ImagerPart], hidden: Set<ImagerPart>) -> [ImagerPart] {
        let shown = ordered(present).filter { !hidden.contains($0) }
        guard !shown.contains(where: \.isBody) else { return shown }
        return ordered(present).filter { $0.isBody || !hidden.contains($0) }
    }

    /// Les éléments qu'on peut masquer : la citation, et le corps dès qu'il a deux éléments.
    public static func offered(_ present: [ImagerPart]) -> [ImagerPart] {
        let body = present.filter(\.isBody).count
        return ordered(present).filter { !$0.isBody || body > 1 }
    }

    /// Masque ou montre un élément — sans effet sur un élément absent, ni sur le dernier du corps.
    public static func toggled(_ part: ImagerPart, present: [ImagerPart], hidden: Set<ImagerPart>) -> Set<ImagerPart> {
        guard present.contains(part) else { return hidden }
        guard !hidden.contains(part) else { return hidden.subtracting([part]) }
        let left = visible(present, hidden: hidden).filter { $0 != part }
        return left.contains(where: \.isBody) ? hidden.union([part]) : hidden
    }
}

/// Les visuels retirés de la carte, et celui que montre une carte qui n'en montre qu'un.
public struct ImagerVisualPick: Equatable, Sendable {
    public var excluded: [String]
    public var featured: String?

    public init(excluded: [String] = [], featured: String? = nil) {
        self.excluded = excluded
        self.featured = featured
    }

    /// Toucher la vignette d'un visuel. Quand la carte n'en montre qu'un
    /// (`exclusive` : « une seule » ou en fond), le toucher le CHOISIT ; sinon
    /// il l'ajoute ou le retire, le dernier restant toujours.
    public func tapping(_ id: String, among ids: [String], exclusive: Bool) -> ImagerVisualPick {
        guard ids.contains(id) else { return self }
        let without = excluded.filter { $0 != id }
        if exclusive { return ImagerVisualPick(excluded: without, featured: id) }
        if excluded.contains(id) { return ImagerVisualPick(excluded: without, featured: featured) }
        guard ids.contains(where: { $0 != id && !excluded.contains($0) }) else { return self }
        return ImagerVisualPick(excluded: excluded + [id], featured: featured == id ? nil : featured)
    }
}
