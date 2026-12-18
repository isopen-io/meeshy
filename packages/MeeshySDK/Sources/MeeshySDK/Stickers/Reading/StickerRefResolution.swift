import Foundation

/// **La résolution PURE d'un item de pack (#23147)** : quel item, quelle variante, quels textes — sans disque ni
/// réseau. Le chargeur (`StickerRefLoader`) n'y ajoute que les octets.
public enum StickerRefResolution {

    /// Ce que la référence désigne dans le manifeste de SA version, pour un lecteur de prisme `prism`.
    public struct PackItem: Equatable, Sendable {
        public let item: StickerPackRevisionItem
        public let variant: StickerPackVariant
        public let texts: [StickerZoneText]
        /// Les jauges de l'item posées à la valeur de leur zone (#23532).
        public let gauges: [StickerGaugePose]
        public let title: String?
    }

    /// `nil` quand la référence ne se lit pas contre ce manifeste — autre pack ou autre version, clé absente,
    /// aucune variante servie, ou un texte qui ne remplit aucune zone de même clé ou en excède la longueur.
    /// C'est la vérification que le CLIENT rejoue : la passerelle a admis la référence, mais une référence
    /// déchiffrée (#23142) ou un manifeste altéré ne se croient pas sur parole, et l'appelant applique le repli.
    public static func packItem(_ ref: PackStickerRef, in revision: StickerPackRevision, prism: [String]) -> PackItem? {
        guard revision.pack == ref.pack, revision.rev == ref.rev,
              let item = revision.items.first(where: { $0.key == ref.key }),
              ref.matches(zones: item.zones),
              let variant = StickerVariantResolver.variant(among: item.variants, prism: prism, senderLang: ref.lang)
        else { return nil }
        return PackItem(item: item, variant: variant, texts: zoneTexts(of: item, ref: ref),
                        gauges: gaugePoses(of: item, ref: ref), title: title(of: item, prism: prism, senderLang: ref.lang))
    }

    /// Les textes que montrent les zones, dans leur ordre : celui de l'expéditeur, sinon celui par défaut de la
    /// zone ; une zone sans texte ne montre rien. Une zone à morceaux (#23531) montre un texte par morceau.
    static func zoneTexts(of item: StickerPackRevisionItem, ref: PackStickerRef) -> [StickerZoneText] {
        item.zones.flatMap { zone -> [StickerZoneText] in
            let text = ref.slots[zone.slot] ?? zone.defaultText
            guard !StickerTextLaw.isBlank(text) else { return [] }
            return zone.written(text).map { writing in
                StickerZoneText(zone: writing.zone, text: writing.text, layout: StickerTextLayout.layout(writing.text, in: writing.zone))
            }
        }
    }

    /// Les jauges, chacune à la valeur que sa zone écrit : celle de l'expéditeur, sinon le texte par défaut. Un
    /// texte qui ne dit aucune valeur ne pose rien.
    static func gaugePoses(of item: StickerPackRevisionItem, ref: PackStickerRef) -> [StickerGaugePose] {
        item.gauges.compactMap { gauge in
            guard let zone = item.zones.first(where: { $0.slot == gauge.slot }) else { return nil }
            return gauge.pose(for: ref.slots[gauge.slot] ?? zone.defaultText)
        }
    }

    /// Le titre de l'item par la règle du Prisme : la première langue du lecteur qu'il sert, sinon celle de
    /// l'expéditeur ; jamais « le premier titre trouvé ».
    static func title(of item: StickerPackRevisionItem, prism: [String], senderLang: String?) -> String? {
        let languages = (prism + [senderLang ?? ""]).map(MeeshyUser.normalizeLanguageForDedup).filter { !$0.isEmpty }
        return languages.lazy.compactMap { item.titles[$0] }.first { !StickerTextLaw.isBlank($0) }
    }
}
