import Foundation

extension StickerPackRevision {

    private typealias Problem = StickerPackRevisionProblem
    private typealias Limits = StickerPackRevisionLimits

    /// **Lit le manifeste d'une version de pack** — `readStickerPackRevision` du shared, le SEUL juge du
    /// format : la passerelle avant de publier, chaque client avant d'afficher. Il rend la copie, qui ne porte
    /// que les champs connus, ou ses problèmes : `invalid` quand la forme refuse un champ (et rien d'autre),
    /// sinon chaque invariant violé, dans un ordre fixe. Un manifeste de plus de `maxItems` items est refusé
    /// sans être parcouru.
    public static func read(_ input: StickerJSONValue) -> StickerPackRevisionReading {
        if case .array(let items)? = input["items"], items.count > Limits.maxItems {
            return .refused([Problem(path: "items", code: .invalid)])
        }
        var shape = StickerManifestShape()
        let parsed = shape.revision(input)
        let strays = prototypeKeyProblems(input)
        guard shape.issues.isEmpty, let parsed else {
            let invalid = shape.issues.map { Problem(path: $0.path.joined(separator: "."), code: .invalid) }
            return .refused(strays + (invalid.isEmpty ? [Problem(path: "", code: .invalid)] : invalid))
        }
        guard strays.isEmpty else { return .refused(strays) }
        let problems = parsed.invariantProblems
        return problems.isEmpty ? .admitted(parsed) : .refused(problems)
    }

    /// La clé `__proto__` d'une carte de langue : ce n'est pas une langue, et la forme de zod la tait au lieu
    /// de la refuser. Le juge la dit ici, à son chemin, avant tout problème de forme.
    private static func prototypeKeyProblems(_ input: StickerJSONValue) -> [Problem] {
        var maps: [(path: String, value: StickerJSONValue?)] = [(path: "names", value: input["names"])]
        if case .array(let categories)? = input["categories"] {
            for (index, category) in categories.enumerated() {
                maps.append((path: "categories.\(index).labels", value: category["labels"]))
            }
        }
        if case .array(let items)? = input["items"] {
            for (index, item) in items.enumerated() {
                maps.append((path: "items.\(index).titles", value: item["titles"]))
                maps.append((path: "items.\(index).meaning.keywords", value: item["meaning"]?["keywords"]))
            }
        }
        return maps.compactMap { entry in
            entry.value?[StickerManifestShape.prototypeKey] == nil ? nil : Problem(path: "\(entry.path).__proto__", code: .invalid)
        }
    }

    /// Les invariants d'un manifeste de bonne forme, dans l'ordre des champs : le slug, les catégories, les
    /// items un à un, les combinaisons.
    var invariantProblems: [StickerPackRevisionProblem] {
        let categoryKeys = categories.map(\.key)
        let declared = Set(categoryKeys)
        let assets = firstVariantAtEachAddress
        var problems: [Problem] = Limits.reservedSlugs.contains(pack) ? [Problem(path: "pack", code: .reservedSlug)] : []
        problems += Self.repeatedIndices(categoryKeys).map { Problem(path: "categories.\($0).key", code: .duplicateCategory) }
        problems += Self.repeatedIndices(items.map(\.key)).map { Problem(path: "items.\($0).key", code: .duplicateKey) }
        for (index, item) in items.enumerated() {
            problems += item.problems(at: "items.\(index)", categories: declared, assets: assets)
        }
        return problems + combinationProblems
    }

    /// Les indices qui répètent une valeur déjà vue plus tôt dans la liste.
    static func repeatedIndices(_ values: [String]) -> [Int] {
        var seen = Set<String>()
        return values.indices.filter { !seen.insert(values[$0]).inserted }
    }

    /// À chaque adresse, la PREMIÈRE variante du manifeste qui la porte, items puis variantes dans l'ordre :
    /// elle lie l'adresse à son actif.
    private var firstVariantAtEachAddress: [String: StickerPackVariant] {
        var first: [String: StickerPackVariant] = [:]
        for variant in items.flatMap(\.variants) where first[variant.assetFile] == nil {
            first[variant.assetFile] = variant
        }
        return first
    }

    /// Un rôle qui ne nomme aucun item est dit d'abord, et seul. Sinon, chaque fusion à zones de texte, puis ce
    /// que refuse la table que lisent les clients. Une clé nomme le PREMIER item qui la porte.
    private var combinationProblems: [StickerPackRevisionProblem] {
        let keys = Set(items.map(\.key))
        let unknown = combinations.indices.flatMap { index in
            [("a", combinations[index].a), ("b", combinations[index].b), ("fusion", combinations[index].fusion)]
                .filter { !keys.contains($0.1) }
                .map { Problem(path: "combinations.\(index).\($0.0)", code: .combinationUnknownItem) }
        }
        guard unknown.isEmpty else { return unknown }
        var named: [String: StickerPackRevisionItem] = [:]
        for item in items where named[item.key] == nil { named[item.key] = item }
        let fusionsWithZones = combinations.indices.compactMap { index in
            named[combinations[index].fusion]?.zones.isEmpty == false
                ? Problem(path: "combinations.\(index).fusion", code: .combinationFusionHasZones) : nil
        }
        return fusionsWithZones + tableRefusals
    }

    /// Les refus de `StickerCombinationTable`, chacun au chemin de SA combinaison : la table juge dans l'ordre,
    /// et la combinaison d'indice k est refusée quand la table de ses k + 1 premières en refuse une de plus.
    private var tableRefusals: [StickerPackRevisionProblem] {
        var refusedSoFar = 0
        var problems: [Problem] = []
        for index in combinations.indices {
            let refused = StickerCombinationTable(Array(combinations.prefix(index + 1))).refused
            guard refused.count > refusedSoFar, let reason = refused.last?.reason else { continue }
            refusedSoFar = refused.count
            let (suffix, code): (String, Problem.Code) = switch reason {
            case .malformed: ("", .invalid)
            case .fusionIsAHalf: (".fusion", .combinationFusionIsAHalf)
            case .keyTaken: (".key", .duplicateCombinationKey)
            case .pairTaken: ("", .combinationPairTaken)
            }
            problems.append(Problem(path: "combinations.\(index)\(suffix)", code: code))
        }
        return problems
    }
}

extension StickerPackRevisionItem {

    private typealias Problem = StickerPackRevisionProblem

    /// Sa catégorie d'abord, que le manifeste doit déclarer ; puis ses variantes et ses zones.
    func problems(at path: String, categories: Set<String>, assets: [String: StickerPackVariant]) -> [StickerPackRevisionProblem] {
        var problems: [Problem] = []
        if let category = meaning.category, !categories.contains(category) {
            problems.append(Problem(path: "\(path).meaning.category", code: .unknownCategory))
        }
        return problems + variantProblems(at: path, assets: assets) + zoneProblems(at: path)
    }

    /// La variante `*` exigée, puis chaque variante en double, trop lourde, ou à une adresse que la PREMIÈRE
    /// variante qui la porte lie à un AUTRE actif (autre empreinte ou autre poids).
    private func variantProblems(at path: String, assets: [String: StickerPackVariant]) -> [StickerPackRevisionProblem] {
        let twice = Set(StickerPackRevision.repeatedIndices(variants.map(\.lang)))
        let missing = variants.contains { $0.lang == StickerVariantResolver.anyLanguage }
            ? [] : [Problem(path: "\(path).variants", code: .missingAnyVariant)]
        return missing + variants.indices.flatMap { index -> [Problem] in
            let variant = variants[index]
            let first = assets[variant.assetFile] ?? variant
            var problems: [Problem] = []
            if twice.contains(index) { problems.append(Problem(path: "\(path).variants.\(index).lang", code: .duplicateVariant)) }
            if variant.bytes > variant.format.maxBytes {
                problems.append(Problem(path: "\(path).variants.\(index).bytes", code: .variantTooHeavy))
            }
            if first.sha256 != variant.sha256 || first.bytes != variant.bytes {
                problems.append(Problem(path: "\(path).variants.\(index)", code: .assetAddressCollision))
            }
            return problems
        }
    }

    /// Les noms en double, les chevauchements (une fois par zone), puis zone par zone.
    private func zoneProblems(at path: String) -> [StickerPackRevisionProblem] {
        var problems: [Problem] = StickerPackRevision.repeatedIndices(zones.map(\.slot))
            .map { Problem(path: "\(path).zones.\($0).slot", code: .duplicateSlot) }
        for index in zones.indices where zones[..<index].contains(where: { Self.overlaps(zones[index].box, $0.box) }) {
            problems.append(Problem(path: "\(path).zones.\(index).box", code: .zonesOverlap))
        }
        for (index, zone) in zones.enumerated() {
            problems += Self.problems(of: zone, at: "\(path).zones.\(index)")
        }
        return problems
    }

    /// Une zone mal formée d'abord ; une zone bien formée doit loger son texte par défaut et le plus long
    /// texte admis (« M » répété `maxLength` fois).
    private static func problems(of zone: StickerPackTextZone, at path: String) -> [StickerPackRevisionProblem] {
        let canvas = StickerPackRevisionLimits.canvas
        var misshapen: [Problem] = []
        if zone.box.x + zone.box.width > canvas || zone.box.y + zone.box.height > canvas {
            misshapen.append(Problem(path: "\(path).box", code: .zoneOutside))
        }
        if zone.minFontSize > zone.maxFontSize { misshapen.append(Problem(path: "\(path).minFontSize", code: .fontRange)) }
        if zone.defaultText.utf16.count > zone.maxLength {
            misshapen.append(Problem(path: "\(path).defaultText", code: .defaultTooLong))
        }
        guard misshapen.isEmpty else { return misshapen }
        var overflowing: [Problem] = []
        if StickerTextLayout.fit(zone.defaultText, in: zone) == nil {
            overflowing.append(Problem(path: "\(path).defaultText", code: .defaultOverflows))
        }
        if StickerTextLayout.fit(String(repeating: "M", count: zone.maxLength), in: zone) == nil {
            overflowing.append(Problem(path: "\(path).maxLength", code: .longestOverflows))
        }
        return overflowing
    }

    /// Deux boîtes se chevauchent quand elles partagent une surface : deux zones qui se touchent ne se chevauchent pas.
    private static func overlaps(_ a: StickerTextBox, _ b: StickerTextBox) -> Bool {
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    }
}
