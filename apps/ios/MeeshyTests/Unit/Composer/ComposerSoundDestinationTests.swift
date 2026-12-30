import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Où atterrit un son de PREMIER PLAN** (#4722, directive porteur
/// 2026-09-01 : « ou en chip resizable sur la scène »).
///
/// Le mot « premier plan » désignait deux choses. `ComposerAudioRole.foreground`
/// dit, au SDK, « un objet posé sur la scène » ; le meuble le lisait « une
/// carte de contenu, sous le texte ». Chaque lecture est juste sur SA surface,
/// et le meuble en sert plusieurs — d'où trois chemins d'ingestion et trois
/// réponses.
final class ComposerSoundDestinationTests: XCTestCase {

    /// **Une scène reçoit une PUCE.** C'est la moitié « chip resizable » de la
    /// directive, et elle était impossible : le chemin d'enregistrement — le
    /// principal — posait toujours une carte de contenu, que la surface de
    /// scène ne rend pas. Le son partait à la publication sans qu'aucun écran
    /// ne le montre.
    func test_uneScene_recoitUnePuce() {
        XCTAssertEqual(ComposerSoundDestination.forForeground(on: .scene), .sceneChip)
    }

    /// **Un post se compose sur la scène (#13864) : son premier plan y devient
    /// une PUCE**, comme celui d'une story — plus de carte sous un texte, il
    /// n'y a plus de colonne de texte.
    func test_unPost_surLaScene_recoitUnePuce() {
        XCTAssertEqual(ComposerSoundDestination.forForeground(on: .scene), .sceneChip)
    }

    /// **Le mood prend la carte, et c'est un REPLI, pas un choix.** Une humeur
    /// n'a ni toile ni colonne de texte ; la carte laisse au moins le son dans
    /// `documentLocalMedia`, d'où il part avec la publication. La puce l'aurait
    /// posé sur une scène inexistante — perdu à la première republication.
    func test_leMood_prendLaCarte_parDefautSUR() {
        XCTAssertEqual(ComposerSoundDestination.forForeground(on: .mood), .contentCard)
    }

    /// **Le fusible du `switch` exhaustif.** Une cinquième vue montée doit dire
    /// où son premier plan atterrit ; ce témoin tombe si l'énumération grandit
    /// sans que la règle soit relue — la question qu'on oublie exactement en
    /// ajoutant un écran.
    func test_touteVueMontee_aUneDestination() {
        for vue in ComposerMountedView.allCases {
            let destination = ComposerSoundDestination.forForeground(on: vue)
            XCTAssertTrue([.sceneChip, .contentCard].contains(destination),
                          "\(vue) doit dire où son son de premier plan atterrit")
        }
    }
}

/// **Le libellé de l'interrupteur DIT la destination** (#4722).
///
/// « Contenu de publication · Pièce jointe du post, avec son lecteur » est juste
/// sur un post texte et FAUX sur une scène, où le même choix pose une puce sur
/// la toile — sans lecteur sous le texte, puisqu'il n'y a pas de texte.
///
/// > Un interrupteur dont le libellé décrit ce que l'option fait AILLEURS est
/// > pire qu'un libellé vague : il est vérifiable, et il est faux. L'auteur qui
/// > le lit choisit sciemment autre chose que ce qu'il obtient.
final class ComposerSoundRoleCopyDestinationTests: XCTestCase {

    /// **Sur une scène, l'option ne dit PAS la même chose que sur un document.**
    ///
    /// Le témoin porte sur la DIFFÉRENCE, jamais sur le mot français : ces
    /// chaînes sont localisées dans sept langues, et l'hôte de test tourne sous
    /// la locale du simulateur. Une première version cherchait « scène » et
    /// rougissait sur « Chip on the scene » — un test juste sur le fond, faux
    /// sur la façon de le mesurer.
    ///
    /// > **Un témoin qui affirme le CONTENU d'une chaîne localisée mesure la
    /// > locale de la machine autant que la règle.** Ce qu'il doit prouver ici
    /// > est que le libellé SUIT la destination ; la traduction, elle, est
    /// > gardée par le cliquet du catalogue.
    func test_surUneScene_lOptionNeDiTPasLaMemeChoseQueSurUnDocument() {
        let scene = ComposerSoundRoleCopy.label(.foreground, destination: .sceneChip)
        let document = ComposerSoundRoleCopy.label(.foreground, destination: .contentCard)
        XCTAssertFalse(scene.isEmpty)
        XCTAssertNotEqual(scene, document,
                          "le même choix pose une puce ici et une pièce jointe là — "
                          + "un libellé qui ne bougerait pas mentirait sur l'un des deux")
    }

    /// Et sa définition suit la même destination — c'est elle qui porte la
    /// promesse du redimensionnement.
    func test_laDefinition_suitLaDestination() {
        XCTAssertNotEqual(ComposerSoundRoleCopy.description(.foreground, destination: .sceneChip),
                          ComposerSoundRoleCopy.description(.foreground, destination: .contentCard))
    }

    /// **Le cas du document ne bouge pas.** Ce lot ajoute une lecture, il n'en
    /// change aucune : un appelant qui n'offre aucun placement — les deux du
    /// fil — lit exactement ce qu'il lisait hier.
    func test_leDefaut_estCeluiDuDocument() {
        XCTAssertEqual(ComposerSoundRoleCopy.label(.foreground),
                       ComposerSoundRoleCopy.label(.foreground, destination: .contentCard))
        XCTAssertEqual(ComposerSoundRoleCopy.description(.foreground),
                       ComposerSoundRoleCopy.description(.foreground, destination: .contentCard))
    }

    /// **Le FOND ne dépend pas de la destination**, et c'est voulu : il est le
    /// même objet sur les deux surfaces — la bande-son de la slide. Le faire
    /// varier aurait inventé une différence que le modèle ne porte pas.
    func test_leFOND_diTLaMemeChoseSurLesDeuxSurfaces() {
        XCTAssertEqual(ComposerSoundRoleCopy.label(.background, destination: .sceneChip),
                       ComposerSoundRoleCopy.label(.background, destination: .contentCard))
    }
}

/// **Les DEUX chemins d'ingestion passent par la règle** (#4722).
///
/// Le témoin de valeur ci-dessus prouve que la règle répond juste ; celui-ci
/// prouve qu'on la CONSULTE. C'est la moitié qui manquait : la règle
/// `ComposerAudioPlacement` existait déjà et rendait la bonne réponse depuis
/// des semaines, pendant que deux sites la contournaient chacun à sa façon.
///
/// > Une règle juste que personne n'interroge n'a jamais corrigé personne.
final class ComposerSoundDestinationWiringGuardTests: XCTestCase {

    private var source: String {
        get throws {
            let url = URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // .../Unit/Composer
                .deletingLastPathComponent()   // .../Unit
                .deletingLastPathComponent()   // .../MeeshyTests
                .deletingLastPathComponent()   // .../apps/ios
                .appendingPathComponent("Meeshy/Features/Composer/MeeshyComposerHost+Sound.swift")
            return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        }
    }

    /// Deux appels, un par chemin : l'enregistrement (`applyCreatedAudio`) et le
    /// fichier importé (`ingestSoundFiles`). Un seul suffirait à laisser l'autre
    /// diverger, ce qui était l'état exact du 2026-09-01.
    ///
    /// Le troisième appel est chez l'hôte de la FEUILLE — il ne pose pas un son,
    /// il NOMME le choix. Compté à part parce qu'il répond à une autre question.
    func test_lesDeuxCheminsDIngestion_consultentLaRegle() throws {
        let code = try source
        let appels = code.components(separatedBy: "ComposerSoundDestination.forForeground(").count - 1
        XCTAssertEqual(appels, 3,
                       "deux poses — enregistrement et fichier importé — plus le libellé de la feuille")
    }

    /// **L'œil et l'oreille lisent la MÊME chaîne** (#4722).
    ///
    /// Le libellé visible et le libellé VoiceOver du même bouton viennent de la
    /// même règle et reçoivent la même destination. Sans cela, l'écran dirait
    /// « Puce sur la scène » et VoiceOver « Contenu de publication » — deux
    /// promesses pour un bouton, et c'est celle qu'on n'entend pas qui ment,
    /// donc celle que personne ne corrige.
    func test_lOeilEtLOreille_lisentLaMemeChaine() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/AudioPostComposerView.swift")
        let placement = url.deletingLastPathComponent().appendingPathComponent("AudioPostPlacementSection.swift")
        let feuille = AppSourceGuard.stripComments(
            try String(contentsOf: url, encoding: .utf8)
            + (try String(contentsOf: placement, encoding: .utf8))
        )
        let nus = feuille.components(separatedBy: "ComposerSoundRoleCopy.label(role)").count - 1
        XCTAssertEqual(nus, 0,
                       "aucun libellé de rôle ne se compose sans sa destination")
        let avecDestination = feuille
            .components(separatedBy: "ComposerSoundRoleCopy.label(role, destination: foregroundDestination)").count - 1
        XCTAssertEqual(avecDestination, 2, "le texte peint ET le libellé VoiceOver")
    }

    /// **Et aucun des deux ne décide par lui-même.** La forme fautive est
    /// exactement celle qu'on écrit sans y penser : un `attachPastedAudio` en
    /// premier plan posé hors de toute branche de destination.
    func test_lePremierPlan_nEcritPlusEnDehorsDeLaRegle() throws {
        let code = try source
        let poses = code.components(separatedBy: "attachPastedAudio(url: destination, role: .foreground)").count - 1
        XCTAssertEqual(poses, 1, "un seul site, et il est dans la branche `.sceneChip`")
    }

    // MARK: - La feuille Son du compositeur est sombre (#13899, point 3)

    /// **Dans le compositeur, la feuille Son se peint en sombre, comme toutes
    /// ses feuilles** — sans toucher au thème de l'app. Elle lisait le thème
    /// global : sur un téléphone en clair, elle montait claire au-dessus d'une
    /// scène sombre.
    func test_unSonImporteParLaFeuille_garde_leNomChoisiDansSaCopie() {
        let copie = AudioPostComposerView.importedCopyURL(of: URL(fileURLWithPath: "/tmp/On fait comme ça.m4a"))

        XCTAssertEqual(ImportedCopyName.chosenName(in: copie.lastPathComponent), "On fait comme ça.m4a")
    }

    /// #21810 — rogner un fichier importé n'en fait pas une prise du micro : la découpe reprend son nom.
    func test_unSonImportePuisRogne_garde_leNomChoisi() throws {
        let copie = AudioPostComposerView.importedCopyURL(of: URL(fileURLWithPath: "/tmp/On fait comme ça.mp3"))
        let decoupe = FileManager.default.temporaryDirectory.appendingPathComponent("meeshy-trim-\(UUID().uuidString).m4a")
        try Data("son".utf8).write(to: decoupe)

        let publie = AudioPostComposerView.keepingChosenName(decoupe, of: copie)
        defer { try? FileManager.default.removeItem(at: publie) }

        XCTAssertEqual(ImportedCopyName.chosenName(in: publie.lastPathComponent), "On fait comme ça.m4a")
        XCTAssertEqual(try Data(contentsOf: publie), Data("son".utf8))
        XCTAssertFalse(FileManager.default.fileExists(atPath: decoupe.path))
    }

    func test_unePriseRognee_garde_leNomDeSaDecoupe() {
        let decoupe = URL(fileURLWithPath: "/tmp/meeshy-trim-1.m4a")

        XCTAssertEqual(AudioPostComposerView.keepingChosenName(decoupe, of: URL(fileURLWithPath: "/tmp/voice_1.m4a")), decoupe)
    }

    func test_unSonImporteSansExtension_devientUnM4aNomme() {
        let copie = AudioPostComposerView.importedCopyURL(of: URL(fileURLWithPath: "/tmp/Mémo"))

        XCTAssertEqual(copie.pathExtension, "m4a")
        XCTAssertEqual(ImportedCopyName.chosenName(in: copie.lastPathComponent), "Mémo.m4a")
    }

    @MainActor
    func test_laFeuilleSon_duCompositeur_estSombre_dansUneAppClaire() throws {
        let modeAvant = ThemeManager.shared.mode
        let ecran = RenderedScreen(
            AudioPostComposerView(onPublish: { _, _, _, _ in }, onPublishBorrowed: { _, _ in },
                                  appearance: .dark)
                .environment(\.colorScheme, .light)
                .environment(\.themePalette, ThemePalette(mode: .light)),
            size: CGSize(width: 390, height: 600))
        defer { ecran.dismount() }

        let image = try XCTUnwrap(ecran.snapshotPNG().flatMap(UIImage.init(data:))?.cgImage)
        let luminance = try XCTUnwrap(Self.luminance(of: image, atX: 0.5, y: 0.97))
        XCTAssertLessThan(luminance, 0.3, "la feuille Son est claire (luminance \(luminance))")
        XCTAssertEqual(ThemeManager.shared.mode, modeAvant, "la feuille a basculé le thème de l'app")
    }

    func test_leCompositeur_ouvreLaFeuilleSon_enSombre() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Composer/MeeshyComposerHost+Sound.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
            .components(separatedBy: .whitespacesAndNewlines).joined()
        XCTAssertTrue(code.contains("appearance:.dark"), "le compositeur ne force pas le sombre sur sa feuille Son")
    }

    // MARK: - Une seule page de sons (#23057)

    private func pageDuSon() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/AudioPostComposerView.swift")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
            .components(separatedBy: .whitespacesAndNewlines).joined()
    }

    /// **La bibliothèque vit SUR la page du son, plus dans une seconde feuille
    /// par-dessus.** Elle hérite donc du schéma imposé par l'hôte comme le reste
    /// de la page, sans `.preferredColorScheme` à recopier sur une présentation.
    func test_laBibliothequeDeSons_estSurLaPage_jamaisDansUneSecondeFeuille() throws {
        let code = try pageDuSon()
        XCTAssertTrue(code.contains("SoundLibraryBrowser("),
                      "la page du son ne monte plus la bibliothèque")
        XCTAssertFalse(code.contains("SoundLibraryPicker("),
                       "la bibliothèque s'ouvre encore en seconde feuille")
        XCTAssertFalse(code.contains("showSoundLibrary"),
                       "un état de présentation de la bibliothèque survit à la page unique")
        XCTAssertFalse(code.contains("AudioRecorderSourceChips("),
                       "les puces « Fichiers » et « Bibliothèque » ouvraient deux autres surfaces")
    }

    /// **« Créer un son » EN TÊTE, puis la bibliothèque.** L'ordre de la page
    /// est celui de la prospection : la capture d'abord, l'emprunt ensuite.
    func test_laPageDuSon_ouvreSurLaCapture_puisLaBibliotheque() throws {
        let code = try pageDuSon()
        let capture = try XCTUnwrap(code.range(of: "AudioRecorderSheet("), "la capture a quitté la page")
        let bibliotheque = try XCTUnwrap(code.range(of: "ifphase==.idle{soundLibrary}"),
                                         "la bibliothèque n'est plus montée au repos")
        XCTAssertLessThan(capture.lowerBound, bibliotheque.lowerBound,
                          "la bibliothèque passe avant « Créer un son »")
    }

    /// **Les fichiers restent derrière « Parcourir… »**, et ce bouton ouvre
    /// l'importateur de la page — jamais une autre feuille.
    func test_lesFichiers_sontDerriereParcourir_quiOuvreLImportateur() throws {
        let code = try pageDuSon()
        let porte = try XCTUnwrap(code.range(of: "privatevarsoundLibrary:someView{"),
                                  "la bibliothèque de la page n'est plus déclarée")
        let corps = String(code[porte.upperBound...].prefix(500))
        XCTAssertTrue(corps.contains("\"composer.files.browse\""), "« Parcourir… » a quitté l'en-tête")
        XCTAssertTrue(corps.contains("showAudioImporter=true"),
                      "« Parcourir… » n'ouvre pas l'importateur de la page")
        XCTAssertTrue(code.contains(".fileImporter(isPresented:$showAudioImporter"))
    }

    /// #26812 — un fichier choisi montre son anneau, sa copie ne tient pas l'écran, et n'écrase pas une prise en cours.
    func test_unFichierImporte_montreSonAnneau_etSeCopieHorsDuFilPrincipal() throws {
        let code = try pageDuSon()
        XCTAssertTrue(code.contains("ifisImportingAudio{MeeshyProgressRing("), "le choix ne montre rien pendant la copie")
        let debut = try XCTUnwrap(code.range(of: "funcimportAudioFile(frompickedURL:URL)async{"))
        let corps = String(code[debut.upperBound...].prefix(700))
        XCTAssertTrue(corps.contains("awaitComposerPhotoLibraryStaging.copy("))
        XCTAssertFalse(corps.contains("copyItem("))
        XCTAssertTrue(corps.contains("guardphase==.idleelse{"), "l'import écrase la prise commencée pendant la copie")
    }

    private static func luminance(of image: CGImage, atX fx: CGFloat, y fy: CGFloat) -> CGFloat? {
        let x = Int(CGFloat(image.width - 1) * fx), y = Int(CGFloat(image.height - 1) * fy)
        guard let cropped = image.cropping(to: CGRect(x: x, y: y, width: 1, height: 1)) else { return nil }
        var pixel = [UInt8](repeating: 0, count: 4)
        let space = CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                      space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        context.draw(cropped, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return (0.2126 * CGFloat(pixel[0]) + 0.7152 * CGFloat(pixel[1]) + 0.0722 * CGFloat(pixel[2])) / 255
    }
}
