import Foundation

/// **Les stickers à deux nourris par les manifestes de pack (#23141, #23147)** — miroir Swift de
/// `stickerRefOfItem`, `currentStickerPackRevisions`, `stickerCombinationsOfRevisions`, `stickerHalvesOfRef` et
/// `stickerFusionRefOf` (`packages/shared/utils/sticker-revision-adapters.ts`). `StickerRevisionCombinationVectorTests`
/// rejoue les vecteurs communs (`packages/shared/fixtures/sticker-revision-adapters/`).
///
/// La loi d'appariement (`StickerPairingLaw`) et la table (`StickerCombinationTable`) restent inchangées : elles
/// lisent des identités. Ce type leur donne celles d'un manifeste — `<pack>/<clé>` pour un item,
/// `<pack>.<clé>` pour une combinaison. Un item qui ne tient aucun rôle dans une combinaison de son manifeste
/// (ce que le catalogue d'hier disait par l'absence de `u`) ne se combine pas ; un emoji, un sticker de
/// bibliothèque et un média de fournisseur non plus. Un message se lit dans la version qu'il CITE, jamais dans
/// la plus récente : une nouvelle version ne réécrit pas une conversation. Une table héritée et une table de
/// version ne se fusionnent jamais : un message hérité tire ses moitiés de la table héritée.
public enum StickerRevisionCombinations {

    /// La référence d'un item : son pack, sa version, sa clé et son repli — ni variante ni texte de zone.
    public static func ref(of item: StickerPackRevisionItem, in revision: StickerPackRevision) -> PackStickerRef? {
        PackStickerRef(pack: revision.pack, rev: revision.rev, key: item.key, alt: item.alt)
    }

    /// Une version par pack : la plus haute, la première à version égale. Celle qui reste garde sa place.
    public static func current(_ revisions: [StickerPackRevision]) -> [StickerPackRevision] {
        var kept: [String: Int] = [:]
        for (index, revision) in revisions.enumerated() {
            guard let held = kept[revision.pack] else {
                kept[revision.pack] = index
                continue
            }
            if revision.rev > revisions[held].rev { kept[revision.pack] = index }
        }
        return revisions.enumerated().compactMap { kept[$0.element.pack] == $0.offset ? $0.element : nil }
    }

    /// Ce qui se combine aujourd'hui : les combinaisons de la version courante de chaque pack, dans l'ordre des
    /// versions puis du manifeste.
    public static func combinations(of revisions: [StickerPackRevision]) -> [StickerCombination] {
        current(revisions).flatMap(combinations(of:))
    }

    /// Les moitiés qu'un message porte, lues dans la version qu'il CITE. Aucune pour ce qui ne se combine pas,
    /// ni pour une version qu'on n'a pas : le message s'affiche seul jusqu'à ce que son manifeste arrive.
    public static func halves(of ref: StickerReference, among revisions: [StickerPackRevision]) -> [StickerHalf] {
        guard case .pack(let pack) = ref, let revision = cited(pack, among: revisions) else { return [] }
        return StickerCombinationTable(combinations(of: revision)).halves(ofTemplateId: ref.identity)
    }

    /// Le sticker entier qu'affiche la fusion `key`, annoncée sur le message qui complète : l'item de la version
    /// que CE message cite. `nil` si cette version n'est pas là ou ne déclare pas la combinaison.
    public static func fusionRef(of ref: StickerReference, key: String,
                                 among revisions: [StickerPackRevision]) -> PackStickerRef? {
        guard case .pack(let pack) = ref, let revision = cited(pack, among: revisions),
              let fusion = StickerCombinationTable(combinations(of: revision)).fusionTemplateId(forKey: key),
              let item = revision.items.first(where: { identity(revision.pack, $0.key) == fusion })
        else { return nil }
        return Self.ref(of: item, in: revision)
    }

    /// La première version, parmi celles qu'on a, qui porte le pack et la version de la référence.
    public static func cited(_ ref: PackStickerRef, among revisions: [StickerPackRevision]) -> StickerPackRevision? {
        revisions.first { $0.pack == ref.pack && $0.rev == ref.rev }
    }

    /// Les combinaisons d'une version : la clé préfixée du pack, chaque item nommé par son identité. Une clé
    /// qu'aucun item ne porte se nomme `""`, et la table refuse la combinaison.
    public static func combinations(of revision: StickerPackRevision) -> [StickerCombination] {
        let keys = Set(revision.items.map(\.key))
        let named = { (key: String) in keys.contains(key) ? identity(revision.pack, key) : "" }
        return revision.combinations.map { combination in
            StickerCombination(key: "\(revision.pack).\(combination.key)", a: named(combination.a),
                               b: named(combination.b), fusion: named(combination.fusion))
        }
    }

    /// `<pack>/<clé>` : l'identité d'un item, celle de sa référence (`StickerReference.identity`).
    static func identity(_ pack: String, _ key: String) -> String {
        "\(pack)/\(key)"
    }
}
