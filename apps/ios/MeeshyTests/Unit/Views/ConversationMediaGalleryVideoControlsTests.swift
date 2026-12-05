import XCTest
import UIKit
@testable import Meeshy

/// Source-guards du lifting Liquid Glass de la galerie média (spec
/// 2026-07-11) : un seul contrôleur play (fini le bouton poster empilé sur
/// le play/pause du transport quand la vidéo est en pause), chrome glass.
@MainActor
final class ConversationMediaGalleryVideoControlsTests: XCTestCase {

    /// **L'UNITÉ, jamais le fichier seul** — `ConversationMediaGalleryView` a été
    /// DÉCOUPÉ au #4014 (1259 lignes ⇒ vue / `+Rules` / `+Pages`), et une garde
    /// qui adresse un fichier survit mal à une découpe : elle cesse de trouver
    /// ce qu'elle garde, sans que rien ne dise que c'est un déménagement et non
    /// une suppression.
    ///
    /// `AppSourceGuard.unit` résout l'unité par GLOB (`Type+*.swift`), jamais
    /// par liste : un `+Overlays.swift` ajouté demain y entre sans que personne
    /// ait à s'en souvenir.
    private func gallerySource() throws -> String {
        try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationMediaGalleryView.swift")
    }

    func test_galleryVideoPage_postersButton_gatedOnPlayerAttached_notPlaying() throws {
        // Double contrôleur (bug) : gaté sur `!isPlayerActive`, le bouton
        // poster 64pt réapparaissait PENDANT LA PAUSE, empilé sur le
        // play/pause du transport partagé. Le poster ne doit exister que
        // tant que le player n'est pas attaché à cette URL.
        let source = try gallerySource()
        guard source.range(of: #"if !isPlayerAttached \{\s*\n\s*playOrDownloadButton"#, options: .regularExpression) != nil else {
            XCTFail(
                "GalleryVideoPage must gate playOrDownloadButton on !isPlayerAttached " +
                "(not !isPlayerActive) so the paused state shows ONLY the shared transport controls."
            )
            return
        }
    }

    /// **Le chrome du couloir haut est en Liquid Glass.**
    ///
    /// ## Ce témoin mesurait une FENÊTRE D'OCTETS, et il a fini par le payer
    ///
    /// Il découpait 2 600 caractères à partir de `controlsOverlay` et y comptait
    /// trois `.adaptiveGlass(` — « X, compteur et save ». Deux de ces trois
    /// contrôles n'existent plus : le compteur « n / N » est parti au #6144
    /// (directive porteur) et la flèche d'enregistrement est devenue une entrée
    /// du menu ⋯ au #6145. Le témoin restait vert parce que sa fenêtre DÉBORDAIT
    /// sur les déclarations suivantes du fichier, où la colonne d'actions porte
    /// ses propres cercles de verre.
    ///
    /// > **Une garde qui découpe au caractère ne mesure pas ce qu'elle nomme.**
    /// > Elle est verte tant que le voisinage veut bien fournir le compte, et
    /// > elle rougit au premier commentaire ajouté — c'est exactement ce que le
    /// > #6162 a produit. Le témoin lit désormais le CORPS de la déclaration, et
    /// > suit le second contrôle jusqu'au fichier où il vit réellement.
    func test_controlsOverlay_chrome_usesAdaptiveGlass() throws {
        let source = try gallerySource()
        guard let body = declarationBody("private var controlsOverlay", in: source),
              let menu = declarationBody("var overflowMenu: some View {", in: source)
        else {
            XCTFail("controlsOverlay ou overflowMenu introuvable"); return
        }
        XCTAssertFalse(
            body.contains("xmark.circle.fill"),
            "Le X doit être un glyphe xmark dans un cercle de verre, pas le xmark.circle.fill plein."
        )
        // Le verre n'est plus peint ICI : la croix et le ⋯ montent les briques du
        // chrome plein écran (#8878), dont le disque porte `.adaptiveGlass(` — épinglé
        // côté SDK par `FullscreenChromeMetricsTests`. Suivre le contrôle jusqu'à la
        // déclaration qui le PEINT, c'est la même remonte que celle des gardes de muet.
        XCTAssertTrue(
            body.contains("FullscreenCloseButton("),
            "Le X du couloir haut est la croix partagée du chrome plein écran."
        )
        XCTAssertTrue(
            menu.contains("FullscreenMoreMenu("),
            "Et le ⋯, qui a remplacé la flèche d'enregistrement au #6145, est le menu partagé "
            + "du même chrome — les deux occupants du couloir haut sont en verre, pas un seul."
        )
        XCTAssertFalse(
            body.contains("Circle().fill(Color.white.opacity(0.2))"),
            "Plus de cercle blanc opaque 0.2 : chrome Liquid Glass uniquement."
        )
    }

    /// Le corps d'une déclaration, accolades équilibrées — jamais un nombre de
    /// caractères, qui fait dépendre le verdict de la longueur des commentaires.
    private func declarationBody(_ ancre: String, in code: String) -> String? {
        guard let debut = code.range(of: ancre) else { return nil }
        var profondeur = 0
        var resultat = ""
        for caractere in code[debut.lowerBound...] {
            resultat.append(caractere)
            if caractere == "{" { profondeur += 1 }
            if caractere == "}" {
                profondeur -= 1
                if profondeur == 0 { return resultat }
            }
        }
        return nil
    }

    func test_galleryVideoPage_posterButton_usesKitGlass() throws {
        let source = try gallerySource()
        guard let body = DeclarationBodyScanner.body(containing: "private var playOrDownloadButton", in: source) else {
            XCTFail("playOrDownloadButton not found"); return
        }
        XCTAssertTrue(
            body.contains(".meeshyGlass(in: Circle(), tint: Color(hex: accentColor)"),
            "Le bouton poster est en verre du KIT teinté accent (#21858, règle 6) " +
            "— ni duo ultraThinMaterial + fill accent, ni verre redessiné hors kit."
        )
        XCTAssertTrue(body.contains(".buttonStyle(MeeshyGlassPressStyle())"),
                      "le verre dessiné répond à l'appui par le style du kit")
        XCTAssertTrue(body.contains(".frame(width: 64, height: 64)"),
                      "l'action principale de l'écran garde sa taille (règle 1)")
    }

    // MARK: - L'écran tourne pour une vidéo plein écran (#21527)

    func test_mask_fullscreenVideoHeld_allowsLandscape() {
        XCTAssertEqual(OrientationLockRule.mask(fullscreenVideoHeld: true), .allButUpsideDown)
    }

    func test_mask_noFullscreenVideo_staysPortrait() {
        XCTAssertEqual(OrientationLockRule.mask(fullscreenVideoHeld: false), .portrait)
    }

    func test_galleryVideoPage_declaresItsHoldToTheEngine_onlyWhileActive() throws {
        let source = try gallerySource()
        XCTAssertTrue(source.contains(".holdsSharedVideoInFullscreen(attachment.fileUrl, isHolding: isActive)"),
                      "la page vidéo courante déclare sa tenue : c'est elle qui lève le verrou d'orientation et protège la piste d'une bulle qui défile dessous")
    }
}
