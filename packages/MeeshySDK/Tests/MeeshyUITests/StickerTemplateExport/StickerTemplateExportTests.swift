import XCTest
import UIKit
import CryptoKit
import PDFKit
@testable import MeeshyUI
@testable import MeeshySDK

/// LOT C3 (#23144) — **les deux cents gabarits sortent en PDF VECTORIELS, une
/// langue par exécution, pour devenir le pack `meeshy-gabarits`.**
///
/// Ce témoin n'écrit rien par défaut : il se saute tant que
/// `STICKER_TEMPLATE_EXPORT_DIR` et `STICKER_TEMPLATE_EXPORT_LANG` ne sont pas
/// posés (sous `xcodebuild`, préfixés `TEST_RUNNER_`). Le script
/// `apps/web/scripts/sticker-gabarits/export-ios.sh` le joue sept fois, une par
/// langue (`-testLanguage`), puis `sticker-gabarits/assemble.ts` réunit les
/// sept index et `sticker-gabarits.ts` tourne les films.
///
/// Par gabarit et par langue, il écrit :
///
/// - le PDF de sa page, dessinée sous `StickerTemplateExportCapture` : le
///   dessin reste vectoriel, et la valeur d'un emplacement n'y est pas peinte ;
/// - l'EMPREINTE de son rendu ordinaire (PNG, SHA-256) : sept empreintes égales
///   disent un dessin sans texte, servi à toutes les langues (`*`) ;
/// - ses ZONES, mesurées dans la page, et ce que la capture n'a pas su
///   rendre en zone (`strays`, `unzonedSlots`) — que l'assemblage refuse.
@MainActor
final class StickerTemplateExportTests: XCTestCase {

    // MARK: - Le contrat écrit

    struct ExportedZone: Codable, Equatable {
        struct Box: Codable, Equatable { let x: Double; let y: Double; let width: Double; let height: Double }
        let slot: String
        let box: Box
        let fontSize: Double
        let maxLines: Int
        let maxLength: Int
        let defaultText: String
        let color: String
        let weight: String
        let align: String
    }

    struct ExportedPage: Codable, Equatable { let width: Double; let height: Double }

    struct ExportedTemplate: Codable, Equatable {
        let id: String
        let family: String
        let emoji: String
        let page: ExportedPage
        let pdf: String
        let png: String
        let fingerprint: String
        let zones: [ExportedZone]
        let strays: [String]
        let unzonedSlots: [String]
        let bakedTexts: [String]
    }

    struct ExportedLanguage: Codable, Equatable {
        let schema: Int
        let lang: String
        let templates: [ExportedTemplate]
    }

    static let languages = ["fr", "en", "de", "es", "it", "pt-BR", "ar"]

    // MARK: - Les valeurs témoins, distinctes l'une de l'autre

    /// Une valeur par emplacement, choisie pour qu'aucune n'en contienne une
    /// autre : un texte qui en contient une sans lui être égal se relève égaré.
    static let slotValues: [String: String] = [
        StickerSlotFiller.placeNameSlot: "Le Marais",
        StickerSlotFiller.placeDetailSlot: "Paris",
        StickerSlotFiller.timeSlot: "14:32",
        StickerSlotFiller.hourSlot: "09",
        StickerSlotFiller.minuteSlot: "47",
        StickerSlotFiller.dateSlot: "1 septembre 2026",
        StickerSlotFiller.textSlot: "Bon anniversaire",
        SceneLink.urlSlot: "https://lien.test/a",
        SceneLink.titleSlot: "Page du jour",
        SceneLink.hostSlot: "exemple.org",
    ]

    private let géométrie = CanvasGeometry(renderSize: CGSize(width: 402, height: 715))

    private func metrics(for famille: StickerTemplateFamily) -> StickerTemplateMetrics {
        famille == .location
            ? StickerTemplateMetrics.location(geometry: géométrie, scale: 1)
            : StickerTemplateMetrics.sticker(geometry: géométrie, baseSize: 140, scale: 1)
    }

    private func slots(for gabarit: StickerTemplate) -> [String: String] {
        Dictionary(uniqueKeysWithValues: gabarit.slots.compactMap { slot in
            Self.slotValues[slot.name].map { (slot.name, $0) }
        })
    }

    // MARK: - Les traductions d'une zone relevée

    static func weight(of font: UIFont) -> String {
        let traits = font.fontDescriptor.object(forKey: .traits) as? [UIFontDescriptor.TraitKey: Any]
        let poids = (traits?[.weight] as? CGFloat) ?? UIFont.Weight.regular.rawValue
        if poids >= UIFont.Weight.heavy.rawValue { return "black" }
        if poids >= UIFont.Weight.semibold.rawValue { return "bold" }
        return "regular"
    }

    static func hex(of color: UIColor) -> String {
        let résolue = color.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard résolue.getRed(&r, green: &g, blue: &b, alpha: &a) else { return "#000000" }
        let canal = { (v: CGFloat) in Int((min(1, max(0, v)) * 255).rounded()) }
        return String(format: "#%02X%02X%02X", canal(r), canal(g), canal(b))
    }

    static func align(of alignment: NSTextAlignment) -> String {
        switch alignment {
        case .center: return "center"
        case .right: return "end"
        default: return "start"
        }
    }

    static func zone(_ relevée: StickerTemplateExportCapture.Zone, defaultText: String) -> ExportedZone {
        let lignes = relevée.wrapped ? max(1, min(3, Int((relevée.rect.height / relevée.font.lineHeight).rounded()))) : 1
        return ExportedZone(
            slot: relevée.slot,
            box: .init(x: Double(relevée.rect.minX), y: Double(relevée.rect.minY),
                       width: Double(relevée.rect.width), height: Double(relevée.rect.height)),
            fontSize: Double(relevée.font.pointSize),
            maxLines: lignes,
            maxLength: relevée.wrapped ? 60 : 30,
            defaultText: defaultText,
            color: hex(of: relevée.color),
            weight: weight(of: relevée.font),
            align: align(of: relevée.alignment))
    }

    // MARK: - Le rendu d'un gabarit

    struct Rendered {
        let pdf: Data
        let png: Data
        let page: CGSize
        let fingerprint: String
        let capture: StickerTemplateExportCapture
        let unzonedSlots: [String]
        let bakedTexts: [String]
    }

    static func fingerprint(of png: Data) -> String {
        SHA256.hash(data: png).map { String(format: "%02x", $0) }.joined()
    }

    /// Une valeur de même longueur, aux glyphes différents : si elle change le dessin, l'emplacement est DESSINÉ.
    static func perturbed(_ valeur: String) -> String {
        let autre: (Character) -> Character = { c in
            if c.isNumber { return c == "8" ? "3" : "8" }
            if c.isLetter { return c == "W" ? "M" : "W" }
            return c
        }
        return String(valeur.map(autre))
    }

    /// Les mots des valeurs témoins (deux caractères au moins) que le texte du PDF porte encore : une valeur
    /// découpée (« 1 » / « septembre 2026 ») ou peinte hors des trois sites de texte y reste lisible.
    static func bakedTexts(in pdf: Data, values: [String: String]) -> [String] {
        let séparateur: (Character) -> Bool = { !$0.isLetter && !$0.isNumber }
        let lus = Set((PDFDocument(data: pdf)?.string ?? "").uppercased().split(whereSeparator: séparateur).map(String.init))
        let mots = Set(values.values.flatMap { $0.split(whereSeparator: séparateur).map(String.init) })
        return mots.filter { $0.count >= 2 && lus.contains($0.uppercased()) }.sorted()
    }

    func render(_ gabarit: StickerTemplate) throws -> Rendered {
        let drawer = try XCTUnwrap(StickerTemplateRenderer.drawer(for: gabarit.id), "\(gabarit.id) : aucun dessin")
        let valeurs = slots(for: gabarit)
        let mesures = metrics(for: gabarit.family)
        let page = drawer.measure(valeurs, mesures)
        XCTAssertGreaterThan(page.width * page.height, 0, "\(gabarit.id) : page vide")
        let capture = StickerTemplateExportCapture(slotValues: valeurs)
        let pdf = UIGraphicsPDFRenderer(bounds: CGRect(origin: .zero, size: page)).pdfData { contexte in
            contexte.beginPage()
            StickerTemplateExportCapture.capturing(capture) { _ = drawer.draw(valeurs, mesures, 1) }
        }
        let ordinaire = drawer.draw(valeurs, mesures, 2)
        XCTAssertEqual(ordinaire.1, page, "\(gabarit.id) : la page du PDF est la taille mesurée, sinon le dessin serait rogné")
        let empreinte = Self.fingerprint(of: try XCTUnwrap(ordinaire.0?.pngData(), "\(gabarit.id) : aucun rendu ordinaire"))
        // La seconde référence du juge : le rendu de l'ÉCRAN (voie bitmap), sans les valeurs que le film ne porte pas.
        let sansValeurs = StickerTemplateExportCapture(slotValues: valeurs, vector: false)
        let écran = StickerTemplateExportCapture.capturing(sansValeurs) { drawer.draw(valeurs, mesures, 2) }
        let png = try XCTUnwrap(écran.0?.pngData(), "\(gabarit.id) : aucun rendu d'écran sans valeurs")
        let relevés = Set(capture.zones.map(\.slot))
        // Un emplacement non relevé en zone mais dont la valeur change le dessin est consommé sans texte
        // (les aiguilles d'une horloge) ; un emplacement déclaré qui ne change rien est ignoré.
        let sansZone = try valeurs.keys.filter { !relevés.contains($0) }.filter { slot in
            var autres = valeurs
            autres[slot] = Self.perturbed(valeurs[slot] ?? "")
            let autre = try XCTUnwrap(drawer.draw(autres, mesures, 2).0?.pngData())
            return Self.fingerprint(of: autre) != empreinte
        }.sorted()
        return Rendered(pdf: pdf, png: png, page: page, fingerprint: empreinte, capture: capture,
                        unzonedSlots: sansZone, bakedTexts: Self.bakedTexts(in: pdf, values: valeurs))
    }

    func exported(_ gabarit: StickerTemplate, rendered: Rendered, lang: String) -> ExportedTemplate {
        ExportedTemplate(
            id: gabarit.id,
            family: gabarit.family.rawValue,
            emoji: gabarit.fallbackEmoji,
            page: .init(width: Double(rendered.page.width), height: Double(rendered.page.height)),
            pdf: "\(lang)/\(gabarit.id).pdf",
            png: "\(lang)/\(gabarit.id).png",
            fingerprint: rendered.fingerprint,
            zones: rendered.capture.zones.map { Self.zone($0, defaultText: Self.slotValues[$0.slot] ?? "") },
            strays: rendered.capture.strays,
            unzonedSlots: rendered.unzonedSlots,
            bakedTexts: rendered.bakedTexts)
    }

    // MARK: - Les témoins

    /// Joué à chaque CI : la capture ne change rien hors de l'export, et sous elle la pastille de lieu
    /// rend sa valeur en zone, sans la peindre.
    func test_capture_pastilleDeLieu_relèveLeNomEnZoneEtLaisseLeRenduOrdinaireIntact() throws {
        let gabarit = try XCTUnwrap(StickerTemplateCatalog.template(id: "location.pill"))
        let avant = try XCTUnwrap(StickerTemplateRenderer.drawer(for: gabarit.id)?.draw(slots(for: gabarit), metrics(for: .location), 2).0?.pngData())
        let rendu = try render(gabarit)
        let après = try XCTUnwrap(StickerTemplateRenderer.drawer(for: gabarit.id)?.draw(slots(for: gabarit), metrics(for: .location), 2).0?.pngData())

        XCTAssertEqual(avant, après, "une capture levée ne laisse aucune trace sur le rendu ordinaire")
        XCTAssertNil(StickerTemplateExportCapture.current)
        XCTAssertEqual(rendu.capture.zones.map(\.slot), [StickerSlotFiller.placeNameSlot])
        let zone = try XCTUnwrap(rendu.capture.zones.first)
        XCTAssertTrue(CGRect(origin: .zero, size: rendu.page).contains(zone.rect), "la zone tient dans la page")
        XCTAssertTrue(rendu.capture.strays.isEmpty)
        XCTAssertEqual(rendu.unzonedSlots, [], "placeDetail est déclaré mais la pastille ne le dessine pas : ignoré")
        XCTAssertEqual(rendu.bakedTexts, [], "le nom du lieu n'est pas gravé dans le PDF")
        XCTAssertEqual(rendu.pdf.prefix(5), Data("%PDF-".utf8))
    }

    func test_perturbation_garde_la_longueur_et_change_les_glyphes() {
        for valeur in Self.slotValues.values {
            let autre = Self.perturbed(valeur)
            XCTAssertEqual(autre.count, valeur.count)
            XCTAssertNotEqual(autre, valeur)
        }
    }

    func test_texteGrave_unMotTemoinLisibleDansLePDF_estDit() {
        let pdf = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 300, height: 60)).pdfData { contexte in
            contexte.beginPage()
            ("1" as NSString).draw(at: .zero, withAttributes: [.font: UIFont.systemFont(ofSize: 14)])
            ("septembre 2026" as NSString).draw(at: CGPoint(x: 0, y: 20), withAttributes: [.font: UIFont.systemFont(ofSize: 14)])
        }
        XCTAssertEqual(Self.bakedTexts(in: pdf, values: ["date": "1 septembre 2026"]), ["2026", "septembre"])
        XCTAssertEqual(Self.bakedTexts(in: pdf, values: ["placeName": "Le Marais", "text": "sept"]), [],
                       "un mot se compare entier : « sept » n'est pas lu dans « septembre »")
    }

    func test_capture_horsVectoriel_gardeLaVoieBitmapEtRelèveLesValeurs() throws {
        let gabarit = try XCTUnwrap(StickerTemplateCatalog.template(id: "location.pill"))
        let drawer = try XCTUnwrap(StickerTemplateRenderer.drawer(for: gabarit.id))
        let capture = StickerTemplateExportCapture(slotValues: slots(for: gabarit), vector: false)
        let (image, _) = StickerTemplateExportCapture.capturing(capture) { drawer.draw(slots(for: gabarit), metrics(for: .location), 2) }
        let ordinaire = drawer.draw(slots(for: gabarit), metrics(for: .location), 2).0?.pngData()
        XCTAssertNotNil(image, "la voie bitmap est gardée")
        XCTAssertNotEqual(image?.pngData(), ordinaire, "la valeur n'est pas peinte")
        XCTAssertEqual(capture.zones.map(\.slot), [StickerSlotFiller.placeNameSlot])
    }

    func test_capture_rasterisation_dessineDansLeContexteCourantSansImage() {
        let capture = StickerTemplateExportCapture(slotValues: [:])
        var dessiné = false
        let (image, taille) = StickerTemplateExportCapture.capturing(capture) {
            StickerTemplateDrawing.rasterize(size: CGSize(width: 10, height: 10), screenScale: 2) { dessiné = true }
        }
        XCTAssertNil(image)
        XCTAssertEqual(taille, CGSize(width: 10, height: 10))
        XCTAssertTrue(dessiné)
    }

    func test_capture_texteQuiContientUneValeur_estReleveEgare() {
        let capture = StickerTemplateExportCapture(slotValues: ["time": "14:32"])
        let pris = capture.claims("à 14:32", in: .zero, attributes: [:], alignment: .natural, wrapped: false)
        XCTAssertFalse(pris)
        XCTAssertEqual(capture.strays, ["à 14:32"])
        XCTAssertTrue(capture.zones.isEmpty)
    }

    func test_capture_valeurEnCapitalesDansUnePhrase_estReleveeEgaree() {
        let capture = StickerTemplateExportCapture(slotValues: ["text": "Bon anniversaire"])
        XCTAssertFalse(capture.claims("JOYEUX BON ANNIVERSAIRE", in: .zero, attributes: [:], alignment: .center, wrapped: true))
        XCTAssertEqual(capture.strays, ["JOYEUX BON ANNIVERSAIRE"])
    }

    func test_capture_valeurEnCapitales_estPriseCommeLaValeur() {
        let capture = StickerTemplateExportCapture(slotValues: ["text": "Bon anniversaire"])
        XCTAssertTrue(capture.claims("BON ANNIVERSAIRE", in: .zero, attributes: [:], alignment: .center, wrapped: true))
        XCTAssertEqual(capture.zones.first?.slot, "text")
    }

    func test_valeursTemoins_aucuneNEnContientUneAutre() {
        let valeurs = Array(Self.slotValues.values)
        for a in valeurs { for b in valeurs where a != b { XCTAssertFalse(a.contains(b), "« \(a) » contient « \(b) »") } }
    }

    /// L'export lui-même : sauté hors de `export-ios.sh`.
    func test_export_lesDeuxCentsGabarits_sortentEnPDFAvecLeurIndex() throws {
        let environnement = ProcessInfo.processInfo.environment
        guard let dossier = environnement["STICKER_TEMPLATE_EXPORT_DIR"], let langue = environnement["STICKER_TEMPLATE_EXPORT_LANG"] else {
            throw XCTSkip("export des gabarits : STICKER_TEMPLATE_EXPORT_DIR et STICKER_TEMPLATE_EXPORT_LANG non posés")
        }
        XCTAssertTrue(Self.languages.contains(langue), "langue inconnue : \(langue)")
        let préférée = Locale.preferredLanguages.first ?? ""
        XCTAssertTrue(préférée.hasPrefix(langue.components(separatedBy: "-")[0]),
                      "le processus parle \(préférée), l'export attend \(langue) (-testLanguage)")

        let racine = URL(fileURLWithPath: dossier, isDirectory: true)
        try FileManager.default.createDirectory(at: racine.appendingPathComponent(langue), withIntermediateDirectories: true)
        let gabarits = StickerTemplateCatalog.all
        // 200 décorations, la carte de lieu et les six liens (#25072, #26804).
        XCTAssertEqual(gabarits.count, 207)

        let exportés = try gabarits.map { gabarit -> ExportedTemplate in
            let rendu = try render(gabarit)
            let modèle = exported(gabarit, rendered: rendu, lang: langue)
            try rendu.pdf.write(to: racine.appendingPathComponent(modèle.pdf))
            try rendu.png.write(to: racine.appendingPathComponent(modèle.png))
            return modèle
        }
        let encodeur = JSONEncoder()
        encodeur.outputFormatting = [.prettyPrinted, .sortedKeys]
        let index = ExportedLanguage(schema: 1, lang: langue, templates: exportés)
        try encodeur.encode(index).write(to: racine.appendingPathComponent("index.\(langue).json"))
    }
}
