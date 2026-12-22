import AVFoundation
import CoreMedia
import XCTest
import UIKit
import SwiftUI
import MeeshyUI
@testable import Meeshy

/// **Les outils du mode édition d'une prise** (#9754, directives porteur
/// 2026-10-09) : Crop, Trim, Son — COMPOSABLES et actifs d'office, chacun se
/// retire d'un toucher sans fermer les autres — et la frame exacte sous la règle.
@MainActor
final class ComposerEditToolsTests: XCTestCase {

    private static func clip() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("clip_\(UUID().uuidString).mov")
    }

    private func videoSession(hasAudio: Bool = true) async -> (ComposerCaptureSession, MockComposerLoopPlayer) {
        let lecteur = MockComposerLoopPlayer(duration: 6, hasAudio: hasAudio)
        let session = ComposerCaptureSession(stage: .armed, loopPlayerFactory: { _ in lecteur })
        await session.beginEditing(video: Self.clip())
        return (session, lecteur)
    }

    // MARK: - Ce que chaque prise offre, ACTIF D'OFFICE (porteur 2026-10-09)

    func test_offered_photoCrops_videoCropsTrimsAndSounds_audioTrimsAndSounds() {
        XCTAssertEqual(ComposerEditTools.offered(.photo), [.crop, .text])
        XCTAssertEqual(ComposerEditTools.offered(.video(hasAudio: false)), [.crop, .text, .trim])
        XCTAssertEqual(ComposerEditTools.offered(.video(hasAudio: true)), [.crop, .text, .trim, .sound])
        XCTAssertEqual(ComposerEditTools.offered(.audio), [.trim, .sound], "un son ne se recadre pas et ne porte pas de texte")
    }

    /// **Le rail est là dès l'entrée, AUCUN outil ouvert** (porteur 2026-10-20 :
    /// « afficher immédiatement les touches d'édition » ; en vidéo, « Couper »
    /// n'est plus présélectionné).
    func test_initial_noToolIsOpenOnEntry() {
        XCTAssertEqual(ComposerEditTools.initial(.photo), [])
        XCTAssertEqual(ComposerEditTools.initial(.video(hasAudio: true)), [])
        XCTAssertEqual(ComposerEditTools.initial(.audio), [])
    }

    /// **(x) et « Terminé » cèdent la place aux éléments d'édition** (porteur
    /// 2026-10-20) : une famille ouverte ou un outil montré les cache ; plus
    /// rien d'ouvert, ils reviennent.
    func test_showsTopRow_onlyWhileNoEditElementIsShown() {
        XCTAssertTrue(ComposerEditTools.showsTopRow(familyOpen: false, shownTools: []))
        XCTAssertFalse(ComposerEditTools.showsTopRow(familyOpen: true, shownTools: []))
        XCTAssertFalse(ComposerEditTools.showsTopRow(familyOpen: false, shownTools: [.crop]))
        XCTAssertFalse(ComposerEditTools.showsTopRow(familyOpen: false, shownTools: [.trim]))
        XCTAssertFalse(ComposerEditTools.showsTopRow(familyOpen: false, shownTools: [.sound]))
    }

    /// **Témoin de COMPORTEMENT, sur l'écran rendu** (recette iPhone 2026-10-20 :
    /// Recadrer ou Filtres ouverts, (x) et « Terminé » restaient affichés).
    func test_theRenderedChrome_hidesDone_whileAnEditElementIsShown() {
        let session = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        session.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        let ecran = RenderedScreen(ComposerCaptureChrome(session: session, size: .fullScreen,
                                                         onDisarm: {}, onValidateSegments: {}))
        defer { ecran.dismount() }
        let termine = ComposerCaptureCopy.done
        XCTAssertTrue(Self.settles { ecran.labels.contains(termine) }, "à l'entrée, « Terminé » est là : \(ecran.labels)")
        session.toggleEditTool(.crop)
        XCTAssertTrue(Self.settles { !ecran.labels.contains(termine) }, "Recadrer ouvert : \(ecran.labels)")
        session.toggleEditTool(.crop)
        XCTAssertTrue(Self.settles { ecran.labels.contains(termine) }, "Recadrer refermé : \(ecran.labels)")
        session.toggleFamily(.filters)
        XCTAssertTrue(Self.settles { !ecran.labels.contains(termine) }, "Filtres ouverts : \(ecran.labels)")
    }

    /// Le même témoin, à travers LE montage de la barre de conversation
    /// (`ComposerViewfinder` → `ComposerCaptureMount`), là où la recette l'a vu.
    func test_theMountedViewfinder_hidesDone_whileCropIsOpen() {
        let session = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        session.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        let montage = ComposerCaptureMount(session: session, size: .constant(.card), offersSizeToggle: false,
                                           onDisarm: {}, onDeliver: { _ in }) {
            Color.black
                .ignoresSafeArea()
                .anchorPreference(key: ComposerSceneCameraFrameKey.self, value: .bounds) { $0 }
        }
        let ecran = RenderedScreen(montage)
        defer { ecran.dismount() }
        let termine = ComposerCaptureCopy.done
        XCTAssertTrue(Self.settles { ecran.labels.contains(termine) }, "à l'entrée : \(ecran.labels)")
        session.toggleEditTool(.crop)
        XCTAssertTrue(Self.settles { !ecran.labels.contains(termine) }, "Recadrer ouvert : \(ecran.labels)")
    }

    /// **Le toucher qui ferme l'alerte n'atteint pas la prise** (recette iPhone
    /// 2026-10-20 : « Abandonner » touché, les outils se cachaient derrière).
    func test_aTapThatClosesTheAlert_doesNotReachTheTake() throws {
        let maintenant = Date(timeIntervalSinceReferenceDate: 1_000)
        XCTAssertTrue(ComposerCaptureTapRule.belongsToAnAlert(presented: true, closedAt: nil, now: maintenant))
        XCTAssertTrue(ComposerCaptureTapRule.belongsToAnAlert(presented: false, closedAt: maintenant.addingTimeInterval(-0.1),
                                                              now: maintenant), "la levée qui ferme l'alerte")
        XCTAssertFalse(ComposerCaptureTapRule.belongsToAnAlert(presented: false, closedAt: maintenant.addingTimeInterval(-1),
                                                               now: maintenant), "un toucher d'après en est un vrai")
        XCTAssertFalse(ComposerCaptureTapRule.belongsToAnAlert(presented: false, closedAt: nil, now: maintenant))
        let chrome = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureViews.swift")
        XCTAssertTrue(chrome.contains("!session.discardPrompt.swallowsTap(now: Date())"),
                      "le toucher de la nappe consulte la question en cours")
    }

    /// **« Abandonner » abandonne la photo** (recette iPhone 2026-10-20 : la
    /// photo restait en retouche). La question vit dans la session ; SwiftUI
    /// peut refermer l'alerte AVANT d'appeler l'action, et l'action trouve
    /// encore ce qu'elle abandonne.
    func test_theDiscardAnswer_abandonsTheTake_evenWhenTheAlertClosedFirst() {
        let session = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        session.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        session.discardPrompt.ask(take: true, photo: true)
        XCTAssertTrue(session.discardPrompt.isPresented)
        session.discardPrompt.dismiss()
        XCTAssertFalse(ComposerCaptureDiscardFlow.confirm(session), "la retouche revient viser, le viseur reste")
        XCTAssertFalse(session.phase.isEditing, "la photo est abandonnée")
        XCTAssertNil(session.discardPrompt.request, "la réponse consomme la question")
    }

    func test_continuing_keepsTheTake_andAViewfinderQuestion_closesTheViewfinder() {
        let session = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        session.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        session.discardPrompt.ask(take: true, photo: true)
        ComposerCaptureDiscardFlow.keep(session)
        XCTAssertTrue(session.phase.isEditing, "« Continuer » garde la photo")
        XCTAssertFalse(ComposerCaptureDiscardFlow.confirm(session), "une réponse sans question ne fait rien")
        XCTAssertTrue(session.phase.isEditing)
        let viseur = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        viseur.discardPrompt.ask(take: false, photo: false)
        XCTAssertTrue(ComposerCaptureDiscardFlow.confirm(viseur), "une question posée au viseur le range")
    }

    func test_theTapThatClosesTheAlert_isSwallowed() {
        var question = ComposerCaptureDiscardPrompt()
        let maintenant = Date(timeIntervalSinceReferenceDate: 1_000)
        question.ask(take: true, photo: true)
        XCTAssertTrue(question.swallowsTap(now: maintenant), "pendant l'alerte")
        _ = question.answer(now: maintenant)
        XCTAssertTrue(question.swallowsTap(now: maintenant.addingTimeInterval(0.1)), "la levée qui la ferme")
        XCTAssertFalse(question.swallowsTap(now: maintenant.addingTimeInterval(1)), "un toucher d'après")
    }

    // MARK: - #11133 — la même retouche pour une pièce à envoyer

    private static func piece(_ kind: ComposerRetouchPiece.Kind) throws -> ComposerRetouchPiece {
        let dossier = FileManager.default.temporaryDirectory
        switch kind {
        case .image:
            let url = dossier.appendingPathComponent("piece-\(UUID().uuidString).png")
            let image = UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400))
            try XCTUnwrap(image.pngData()).write(to: url)
            return ComposerRetouchPiece(attachmentId: "img", fileURL: url, mimeType: "image/png", kind: .image)
        case .video:
            let url = dossier.appendingPathComponent("piece-\(UUID().uuidString).mov")
            try Data([0, 1, 2, 3]).write(to: url)
            return ComposerRetouchPiece(attachmentId: "vid", fileURL: url, mimeType: "video/quicktime", kind: .video)
        }
    }

    /// **Une image choisie s'ouvre dans la retouche de la caméra** : rail
    /// visible, aucun outil ouvert — les mêmes règles que pour une prise.
    func test_11133_anImagePiece_opensInTheCaptureRetouch() async throws {
        let session = ConversationPieceRetouchOpening.session(gallery: MockComposerGallery())
        let ouverte = await ConversationPieceRetouchOpening.open(try Self.piece(.image), in: session)
        XCTAssertTrue(ouverte)
        XCTAssertEqual(session.phase, .editing(.photo))
        XCTAssertTrue(session.editChromeShown, "les outils sont là d'emblée")
        XCTAssertEqual(session.activeEditTools, [], "aucun outil ouvert")
        XCTAssertFalse(session.savePolicy().savesRenderOnFinish(alreadySaved: false),
                       "« Terminé » ne réenregistre pas en galerie un média qui en vient")
    }

    /// **Une vidéo choisie s'ouvre par une COPIE** : « Abandonner » efface le
    /// fichier de la retouche, jamais celui de la pièce en attente.
    func test_11133_aVideoPiece_opensOnACopy_andAbandoningKeepsThePieceFile() async throws {
        let piece = try Self.piece(.video)
        let session = ConversationPieceRetouchOpening.session(
            gallery: MockComposerGallery(),
            loopPlayerFactory: { _ in MockComposerLoopPlayer(duration: 6, hasAudio: true) })
        let ouverte = await ConversationPieceRetouchOpening.open(piece, in: session)
        XCTAssertTrue(ouverte)
        guard case .editing(.video(let url)) = session.phase else { return XCTFail("la vidéo est en retouche") }
        XCTAssertNotEqual(url, piece.fileURL, "la retouche lit une copie")
        session.cancelEditing()
        XCTAssertTrue(FileManager.default.fileExists(atPath: piece.fileURL.path), "le fichier de la pièce reste")
    }

    func test_11133_onlyAnAbandonedRetouch_removesThePiece() {
        XCTAssertTrue(ConversationPieceRetouchOpening.abandoned(wasEditing: true, isEditing: false, settled: false),
                      "« Abandonner » : la pièce part")
        XCTAssertFalse(ConversationPieceRetouchOpening.abandoned(wasEditing: true, isEditing: false, settled: true),
                       "« Terminé » a déjà remis la pièce : rien ne part")
        XCTAssertFalse(ConversationPieceRetouchOpening.abandoned(wasEditing: false, isEditing: true, settled: false))
    }

    /// **Une disparition n'est pas une fermeture** (#11347) : SwiftUI détache puis
    /// rattache le contenu d'un plein écran sans le détruire. La retouche
    /// rattachée se réarme et rouvre sa vidéo — sans quoi elle restait noire,
    /// sans croix ni « Terminé », sur une session éteinte.
    func test_11347_aRetouchDetachedThenReattached_showsItsVideoAgain() async throws {
        let choisie = try Self.piece(.video).fileURL
        let session = ConversationPieceRetouchOpening.session(
            gallery: MockComposerGallery(),
            loopPlayerFactory: { _ in MockComposerLoopPlayer(duration: 6, hasAudio: true) })
        var vie = ComposerCaptureCoverLife()
        vie.detach()
        session.disarm()
        XCTAssertTrue(vie.attach(), "rattachée après une disparition, la retouche se réarme")
        ComposerCaptureCoverLife.reattach(session)
        let ouverte = await ConversationPieceRetouchOpening.open(.video(choisie), in: session)
        XCTAssertTrue(ouverte)
        XCTAssertNotEqual(session.stage, .off, "le montage ne peint rien sur une session éteinte")
        guard case .editing(.video) = session.phase else { return XCTFail("la vidéo est en retouche") }
        XCTAssertFalse(vie.attach(), "un second rattachement sans disparition ne réarme rien")
    }

    /// Détachée, la retouche ne répond pas à l'hôte : ni « Abandonner » lu
    /// dans le désarmement, ni fermeture ; rattachée, elle répond une fois.
    func test_11347_aDetachedRetouch_neitherSettlesNorReadsItsDisarmAsAnAbandon() {
        var vie = ComposerCaptureCoverLife()
        vie.detach()
        XCTAssertFalse(vie.abandoned(wasEditing: true, isEditing: false),
                       "le désarmement d'une disparition n'est pas « Abandonner »")
        XCTAssertFalse(vie.settle(), "une retouche détachée ne ferme rien")
        _ = vie.attach()
        XCTAssertTrue(vie.abandoned(wasEditing: true, isEditing: false), "rattachée, « Abandonner » retire la pièce")
        XCTAssertTrue(vie.settle(), "la première réponse part")
        XCTAssertFalse(vie.settle(), "une seule réponse à l'hôte")
        XCTAssertFalse(vie.abandoned(wasEditing: true, isEditing: false), "« Terminé » a déjà répondu")
    }

    /// **Le viseur servi seul subit le même cycle** (#11352) : ouvert clavier
    /// levé, SwiftUI le détache puis le rattache sans le détruire. Sa session,
    /// désarmée à la disparition, se réarme au mode que la porte a promis —
    /// sans quoi le montage ne peignait ni l'aperçu ni une seule commande.
    func test_11352_aViewfinderDetachedThenReattached_isArmedAgainInItsPromisedMode() {
        let promis = ComposerViewfinderRules.sceneMode(for: .video)
        let session = ComposerCaptureSession(stage: .armed, mode: promis)
        var vie = ComposerCaptureCoverLife()
        vie.detach()
        session.disarm()
        XCTAssertEqual(session.stage, .off, "la disparition éteint la session")
        XCTAssertTrue(vie.attach(), "rattaché après une disparition, le viseur se réarme")
        ComposerCaptureCoverLife.reattach(session, mode: promis)
        XCTAssertEqual(session.stage, .armed, "le montage ne peint ni l'aperçu ni les commandes d'une session éteinte")
        XCTAssertEqual(session.mode, .video, "la barre annonce encore le mode que la porte a promis")
    }

    /// Le viseur lit sa disparition comme la retouche (#11352) : une seule vie
    /// partagée, jamais une mécanique jumelle — désarmé en disparaissant,
    /// réarmé en revenant, et une prise qui ne part qu'une fois.
    func test_11352_theViewfinderSharesTheCoverLifeOfTheRetouch() throws {
        let viseur = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerViewfinder.swift")
        XCTAssertTrue(viseur.contains("ComposerCaptureCoverLife()"), "le viseur tient la même vie que la retouche")
        XCTAssertTrue(viseur.contains("life.detach()"), "une disparition détache le viseur sans le régler")
        XCTAssertTrue(viseur.contains("life.attach()"), "un rattachement se reconnaît")
        XCTAssertTrue(viseur.contains("ComposerCaptureCoverLife.reattach(capture"), "et réarme la session")
        XCTAssertTrue(viseur.contains("life.settle()"), "une prise ne part qu'une fois, jamais d'un viseur détaché")
        XCTAssertFalse(viseur.contains("delivered"), "aucun second drapeau « déjà rendu » à côté de la vie")
    }

    func test_11133_tappingAPendingPiece_opensTheCaptureRetouch_withoutTheCamera() throws {
        let toucher = try ComposerCaptureTakesTests.code("Meeshy/Features/Main/Views/ConversationView+ComposerAttachments.swift")
        XCTAssertTrue(toucher.contains("openPieceRetouch(attachment.id)"), "toucher une pièce ouvre la retouche de la caméra")
        let couches = try ComposerCaptureTakesTests.code("Meeshy/Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift")
        XCTAssertTrue(couches.contains("ConversationPieceRetouch(piece: piece"), "la retouche est montée")
        let porte = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ConversationPieceRetouch.swift")
        XCTAssertTrue(porte.contains("ComposerCaptureMount(session: session"), "le même montage que la caméra")
        let scene = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureStage.swift")
        XCTAssertTrue(scene.contains("!session.phase.isEditing\n            && ComposerSceneCameraSurface.shown("),
                      "une retouche se fait même sans accès à la caméra")
    }

    /// **Un outil touché est CET outil, et il n'existe qu'une fois** (recette
    /// iPhone 2026-10-20 : Couper et Son s'allumaient seuls, toucher Couper
    /// éteignait Son, toucher Son allumait Recadrer). Le rail ne doit porter
    /// qu'UNE instance de chaque outil — une copie fantôme décalée prend les
    /// touchers de sa voisine.
    func test_eachEditTool_isRenderedOnce_andActivatingItTogglesItAlone() async {
        let (session, _) = await videoSession()
        let ecran = RenderedScreen(ComposerCaptureBottomRow(session: session, context: session.gestureContext)
                                    .frame(width: 440),
                                   size: CGSize(width: 440, height: 400))
        defer { ecran.dismount() }
        XCTAssertEqual(session.activeEditTools, [], "aucun outil ouvert à l'entrée")
        for outil in session.editTools {
            let nom = ComposerCaptureCopy.editToolName(outil)
            let noeuds = ecran.nodes.filter { $0.label == nom }
            XCTAssertEqual(noeuds.count, 1, "« \(nom) » est rendu une seule fois : \(ecran.labels)")
        }
        XCTAssertEqual(session.activeEditTools, [], "monter le rail n'allume rien")
    }

    /// **« Un seul éditeur » vaut aussi pour la bande des récents** (porteur
    /// 2026-10-20) : une image ou une vidéo récente se retouche avant sa pose,
    /// dans la conversation comme dans un commentaire.
    func test_11133_aRecentImage_opensInTheCaptureRetouch_beforeItIsStaged() async {
        let session = ConversationPieceRetouchOpening.session(gallery: MockComposerGallery())
        let image = UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400))
        let ouverte = await ConversationPieceRetouchOpening.open(.image(image), in: session)
        XCTAssertTrue(ouverte)
        XCTAssertEqual(session.phase, .editing(.photo))
        XCTAssertEqual(session.activeEditTools, [])
    }

    func test_11133_recentMediaEdits_openTheCaptureRetouch_inConversationAndComments() throws {
        let couches = try ComposerCaptureTakesTests.code("Meeshy/Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift")
        let commentaires = try ComposerCaptureTakesTests.code("Meeshy/Features/Main/Views/CommentSceneRetouch.swift")
        for code in [couches, commentaires] {
            XCTAssertFalse(code.contains("ConversationImageSceneEditor("), "plus de scène pour une image récente")
            XCTAssertFalse(code.contains("ConversationVideoSceneEditor("), "plus de scène pour une vidéo récente")
            XCTAssertTrue(code.contains("ConversationPieceRetouch(source: .image("))
            XCTAssertTrue(code.contains("ConversationPieceRetouch(source: .video("))
        }
    }

    // MARK: - #11170 — une vidéo choisie se retouche sur une copie

    /// **Une vidéo juste choisie s'ouvre par une COPIE** : « Abandonner »
    /// efface la copie, jamais le fichier choisi, et rien n'est ajouté.
    func test_11170_aChosenVideo_opensOnACopy_andAbandoningKeepsTheChosenFile() async throws {
        let choisie = try Self.piece(.video).fileURL
        let session = ConversationPieceRetouchOpening.session(
            gallery: MockComposerGallery(),
            loopPlayerFactory: { _ in MockComposerLoopPlayer(duration: 6, hasAudio: true) })
        let ouverte = await ConversationPieceRetouchOpening.open(.video(choisie), in: session)
        XCTAssertTrue(ouverte)
        guard case .editing(.video(let url)) = session.phase else { return XCTFail("la vidéo est en retouche") }
        XCTAssertNotEqual(url, choisie, "la retouche lit une copie")
        XCTAssertFalse(session.savePolicy().savesRenderOnFinish(alreadySaved: false),
                       "aucun enregistrement automatique en galerie")
        session.cancelEditing()
        XCTAssertTrue(FileManager.default.fileExists(atPath: choisie.path), "le fichier choisi reste")
    }

    /// **Les portes de scène de la conversation ont quitté le dépôt** : la
    /// retouche de la caméra est l'éditeur UNIQUE d'une image ou d'une vidéo.
    func test_11170_theConversationSceneDoors_areGone() throws {
        let racine = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        XCTAssertFalse(FileManager.default.fileExists(
            atPath: racine.appendingPathComponent("Meeshy/Features/Composer/ConversationImageSceneDoor.swift").path))
        let retouche = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ConversationPieceRetouch.swift")
        XCTAssertFalse(retouche.contains("MeeshyComposerHost("), "la retouche ne monte pas le meuble")
    }

    private static func settles(_ condition: () -> Bool) -> Bool {
        let fin = Date().addingTimeInterval(3)
        while Date() < fin {
            if condition() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        return condition()
    }

    func test_theTopRow_followsTheLaw_andThePlayback_isAlwaysMountedForAVideo() throws {
        let chrome = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureViews.swift")
        XCTAssertTrue(chrome.contains("topRow.opacity(showsTopRow ? chromeRest : 0)"), "(x) et « Terminé » suivent la loi")
        XCTAssertTrue(chrome.contains("ComposerEditTools.showsTopRow(familyOpen: session.openFamily != nil, shownTools: session.shownEditTools)"))
        XCTAssertTrue(chrome.contains("if !finishing, session.offersEditPlayback { editPlayback }"),
                      "lecture et volume ne dépendent ni du chrome ni d'un outil")
    }

    /// **#10930 — seul le recadrage pose le média dans un cadre**, et seulement
    /// quand le chrome est montré.
    func test_onlyTheCrop_framesTheScene() {
        XCTAssertTrue(ComposerEditTools.framesScene(active: [.crop], chromeShown: true))
        XCTAssertTrue(ComposerEditTools.framesScene(active: [.crop, .trim], chromeShown: true))
        XCTAssertFalse(ComposerEditTools.framesScene(active: [.trim, .sound], chromeShown: true),
                       "la coupe se pose PAR-DESSUS la vidéo, elle ne la réduit pas")
        XCTAssertFalse(ComposerEditTools.framesScene(active: [.crop], chromeShown: false))
    }

    /// Hors recadrage, la scène est le conteneur entier : la prise « fit » le viewport.
    func test_anUnframedScene_isTheWholeContainer() {
        let ecran = CGSize(width: 402, height: 874)
        XCTAssertEqual(ComposerEditScene.area(container: ecran, top: 62, bottom: 34, panels: [.trim], framed: false),
                       CGRect(origin: .zero, size: ecran))
        let cadre = ComposerEditScene.area(container: ecran, top: 62, bottom: 34, panels: [.trim], framed: true)
        XCTAssertLessThan(cadre.height, ecran.height, "le cadre du recadrage laisse ses angles hors des marges système")
    }

    /// **#15193 — le recadrage garde le grand écran** : ni la rangée haute,
    /// effacée pendant le recadrage, ni les formats, qui flottent sur le cadre,
    /// ne lui retiennent de place. La prise plein écran garde au moins les trois
    /// quarts de la hauteur, du SE au plus grand iPhone.
    func test_area_cropping_keepsTheLargeScreen_withoutTopBandOrPresetsReserve() {
        let ecran = CGSize(width: 402, height: 874)
        let cadre = ComposerEditScene.area(container: ecran, top: 62, bottom: 34, panels: [.presets], framed: true)
        XCTAssertEqual(cadre, ComposerEditScene.area(container: ecran, top: 62, bottom: 34, panels: [], framed: true),
                       "les formats ne retiennent aucune place")
        XCTAssertEqual(cadre.minY, 62 + ComposerEditScene.gap, "le cadre commence sous la marge système")
        XCTAssertEqual(cadre.maxY, 874 - 34 - ComposerEditScene.bottomReserve([]), "et s'arrête au-dessus des outils")
        let ecrans: [(CGSize, CGFloat, CGFloat)] = [(CGSize(width: 375, height: 667), 20, 0),
                                                    (ecran, 62, 34), (CGSize(width: 440, height: 956), 62, 34)]
        for (taille, haut, bas) in ecrans {
            let zone = ComposerEditScene.area(container: taille, top: haut, bottom: bas, panels: [.presets], framed: true)
            let scene = ComposerEditScene.rect(aspect: ComposerEditScene.clampedAspect(taille.width / taille.height),
                                               in: zone)
            XCTAssertGreaterThanOrEqual(scene.height, taille.height * 0.75, "\(taille) : la prise reste en grand")
        }
    }

    /// **L'image de la retouche et les crochets lisent le MÊME cadre** : la
    /// couche de l'image ignore les marges système et les reçoit, celle des
    /// commandes les respecte. Ce que le cadre montre est donc ce qui part.
    func test_area_cropping_theImageLayerAndTheBracketsShareOneFrame() {
        let ecran = CGSize(width: 402, height: 874)
        for (panneaux, lecture) in [([ComposerEditPanel.presets], false), ([.presets, .trim], true)] {
            let image = ComposerEditScene.area(container: ecran, top: 62, bottom: 34, panels: panneaux,
                                               framed: true, playback: lecture)
            let commandes = ComposerEditScene.area(container: CGSize(width: 402, height: 874 - 62 - 34), top: 0,
                                                   bottom: 0, panels: panneaux, framed: true, playback: lecture)
            XCTAssertEqual(image.offsetBy(dx: 0, dy: -62), commandes)
        }
    }

    /// **Pincer et glisser placent l'image sous un cadre FIXE** (#15193) : ni
    /// l'un ni l'autre ne touche aux proportions du cadre, et un glissé
    /// vertical déplace l'image au lieu de replier les outils.
    func test_crop_pinchAndDrag_moveTheImage_underAFixedFrame() {
        let photo = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        photo.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        photo.toggleEditTool(.crop)
        ComposerCropFlow.apply(.square, to: photo)
        let cadre = photo.editAspect
        photo.rezoom(from: photo.framing, scale: 2)
        XCTAssertEqual(photo.framing.scale, 2, accuracy: 0.001, "le pincement zoome l'image")
        let centre = photo.framing.center
        photo.reframe(from: photo.framing, translation: CGSize(width: 40, height: 60), viewSize: CGSize(width: 300, height: 300))
        XCTAssertNotEqual(photo.framing.center, centre, "le glissé la déplace")
        photo.rezoom(from: photo.framing, scale: 0.25)
        XCTAssertEqual(photo.framing.scale, 1, accuracy: 0.001, "le dézoom revient au remplissage du cadre")
        XCTAssertEqual(photo.editAspect, cadre, "le cadre reste fixe")
        XCTAssertEqual(ComposerEditSwipe.mode(translation: CGSize(width: 0, height: 80), zoomed: false, cropping: true),
                       .reframe, "en recadrage, glisser vers le bas place l'image")
    }

    func test_toggled_onlyTheTouchedTool_neverTheOthers() {
        let tout: Set<ComposerEditTool> = [.crop, .trim, .sound]
        XCTAssertEqual(ComposerEditTools.toggled(tout, tapping: .trim, familyOpen: false), [.crop, .sound],
                       "désactiver Couper ne ferme ni Crop ni Son")
        XCTAssertEqual(ComposerEditTools.toggled([.crop, .sound], tapping: .trim, familyOpen: false), tout,
                       "le retoucher le réactive")
        XCTAssertEqual(ComposerEditTools.toggled([], tapping: .crop, familyOpen: false), [.crop])
    }

    func test_toggled_withABandOpen_revealsAFoldedTool_insteadOfDroppingIt() {
        XCTAssertEqual(ComposerEditTools.toggled([.crop, .trim], tapping: .trim, familyOpen: true), [.crop, .trim],
                       "Couper replié sous la bande : le toucher le MONTRE")
        XCTAssertEqual(ComposerEditTools.toggled([.crop, .trim], tapping: .crop, familyOpen: true), [.trim],
                       "les équerres restent visibles sous une bande : toucher Crop les retire")
    }

    func test_panels_stackEveryActiveTool_fromTheProportionsDownToTheCut() {
        XCTAssertEqual(ComposerEditTools.panels(familyOpen: false, active: [.trim, .sound, .crop]),
                       [.presets, .trim],
                       "les proportions sous la scène (porteur 2026-10-20) ; le son se peint sur la coupe (#10356)")
        XCTAssertEqual(ComposerEditTools.panels(familyOpen: false, active: [.sound, .crop]), [.presets, .sound],
                       "Couper retiré : le spectre garde sa propre piste")
        XCTAssertEqual(ComposerEditTools.panels(familyOpen: false, active: [.crop]), [.presets])
        XCTAssertEqual(ComposerEditTools.panels(familyOpen: false, active: []), [])
        XCTAssertEqual(ComposerEditTools.panels(familyOpen: true, active: [.crop, .trim, .sound]), [.band],
                       "une bande ouverte replie les panneaux, sans désactiver leurs outils")
    }

    func test_shown_cropStaysOnTheSceneUnderABand_theTracksFold() {
        XCTAssertTrue(ComposerEditTools.isShown(.crop, active: [.crop], familyOpen: true))
        XCTAssertFalse(ComposerEditTools.isShown(.trim, active: [.trim], familyOpen: true))
        XCTAssertTrue(ComposerEditTools.isShown(.trim, active: [.trim], familyOpen: false))
        XCTAssertFalse(ComposerEditTools.isShown(.sound, active: [.trim], familyOpen: false))
    }

    // MARK: - (1) Crop fait paraître et disparaître les équerres

    func test_brackets_followTheCropTool_alone() {
        XCTAssertTrue(ComposerEditTools.showsBrackets(active: [.crop]))
        XCTAssertTrue(ComposerEditTools.showsBrackets(active: [.crop, .trim]))
        XCTAssertFalse(ComposerEditTools.showsBrackets(active: [.trim, .sound]))
        XCTAssertFalse(ComposerEditTools.showsBrackets(active: []))
    }

    func test_theBrackets_areMountedBehindTheCropTool() throws {
        let chrome = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureViews.swift")
        XCTAssertTrue(chrome.contains("session.showsCropBrackets, let aspect = session.editAspect"))
    }

    func test_aPhoto_opensFullScreen_withItsToolsReachable_andCropsOnTap() {
        let photo = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        photo.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        XCTAssertTrue(photo.editChromeShown, "#10930 : les outils se posent sur la photo dès l'entrée")
        XCTAssertFalse(photo.showsCropBrackets)
        XCTAssertFalse(photo.editFramesScene, "montrer les outils ne pose pas la photo dans un cadre")
        XCTAssertEqual(photo.editPanels, [])
        photo.toggleEditTool(.crop)
        XCTAssertTrue(photo.showsCropBrackets)
        XCTAssertTrue(photo.editFramesScene, "recadrer pose la photo dans son cadre fixe")
        XCTAssertEqual(photo.editPanels, [.presets], "les proportions flottent sur le cadre")
        photo.hideEditChrome()
        XCTAssertFalse(photo.showsCropBrackets)
        XCTAssertFalse(photo.editFramesScene, "le chrome caché, la photo reprend l'écran")
        photo.revealEditChrome()
        XCTAssertTrue(photo.showsCropBrackets, "les outils reviennent comme on les a laissés")
        photo.toggleEditTool(.trim)
        XCTAssertEqual(photo.editTools, [.crop, .text], "une photo ne se coupe pas")
    }

    // MARK: - (3) Les outils d'une vidéo, ensemble et chacun pour soi

    func test_aVideo_opensFullScreen_withTheRailAndNoToolOpen() async {
        let (session, _) = await videoSession()
        XCTAssertTrue(session.editChromeShown, "le rail est atteignable dès l'entrée")
        XCTAssertEqual(session.activeEditTools, [], "porteur 2026-10-20 : aucun outil ouvert")
        XCTAssertEqual(session.editPanels, [])
        XCTAssertFalse(session.showsCropBrackets)
        session.toggleEditTool(.trim)
        session.toggleEditTool(.sound)
        XCTAssertEqual(session.editPanels, [.trim], "le spectre se peint sur la coupe")
        XCTAssertFalse(session.editFramesScene, "la coupe se pose par-dessus la vidéo, qui garde l'écran")
        session.toggleEditTool(.crop)
        XCTAssertTrue(session.editFramesScene)
        XCTAssertEqual(session.editPanels, [.presets, .trim])
        session.toggleEditTool(.trim)
        XCTAssertEqual(session.editPanels, [.presets, .sound], "Couper se retire seul")
        XCTAssertTrue(session.showsCropBrackets, "les équerres restent")
        session.toggleEditTool(.trim)
        session.toggleFamily(.filters)
        XCTAssertEqual(session.editPanels, [.band])
        XCTAssertEqual(session.activeEditTools, [.crop, .trim, .sound], "la bande replie les panneaux, rien ne s'éteint")
        session.toggleFamily(.filters)
        XCTAssertEqual(session.editPanels, [.presets, .trim], "la bande repliée, ils reviennent")
        session.hideEditChrome()
        XCTAssertEqual(session.editPanels, [], "le glissé vers le bas rend tout l'écran à la vidéo")
        XCTAssertFalse(session.editFramesScene)
        session.revealEditChrome()
        XCTAssertEqual(session.activeEditTools, [.crop, .trim, .sound], "les outils reviennent comme on les a laissés")
        session.cancelEditing()
        XCTAssertEqual(session.activeEditTools, [])
        XCTAssertEqual(session.editPanels, [])
        XCTAssertFalse(session.editChromeShown)
    }

    func test_tappingAFoldedTool_closesTheBand_andShowsIt() async {
        let (session, _) = await videoSession()
        session.toggleEditTool(.trim)
        session.toggleFamily(.frames)
        session.toggleEditTool(.sound)
        XCTAssertNil(session.openFamily, "le toucher d'un outil replie la bande")
        XCTAssertEqual(session.activeEditTools, [.trim, .sound])
        XCTAssertEqual(session.editPanels, [.trim])
        XCTAssertTrue(session.shownEditTools.contains(.sound), "le son, lui, se montre sur la coupe")
    }

    // MARK: - #10930 — le glissé vertical montre et cache le chrome

    func test_theEditSwipe_upReveals_downHides_andTheCropKeepsTheFinger() {
        let seuil = ComposerEditSwipe.threshold
        XCTAssertEqual(ComposerEditSwipe.mode(translation: CGSize(width: 2, height: -20), zoomed: false, cropping: false),
                       .swipe, "vertical : c'est un glissé de chrome")
        XCTAssertEqual(ComposerEditSwipe.mode(translation: CGSize(width: 30, height: 4), zoomed: false, cropping: false),
                       .reframe, "horizontal : le doigt cadre le média")
        XCTAssertEqual(ComposerEditSwipe.mode(translation: CGSize(width: 0, height: -40), zoomed: true, cropping: false),
                       .reframe, "un média agrandi se déplace")
        XCTAssertEqual(ComposerEditSwipe.mode(translation: CGSize(width: 0, height: -40), zoomed: false, cropping: true),
                       .reframe, "en recadrage, le doigt cadre")
        XCTAssertEqual(ComposerEditSwipe.outcome(translationY: -seuil), .reveal)
        XCTAssertEqual(ComposerEditSwipe.outcome(translationY: seuil), .hide)
        XCTAssertEqual(ComposerEditSwipe.outcome(translationY: seuil / 2), .none, "une hésitation ne décide rien")
    }

    /// **#10930 — un toucher sur la prise montre ou cache ses outils**, comme
    /// dans la visionneuse : en retouche, il visait un objectif qui se repose
    /// et ne faisait RIEN — le geste universel était mort.
    func test_aTapOnTheTake_togglesItsTools() {
        let retouche = ComposerCaptureGestureContext(editing: true)
        XCTAssertEqual(ComposerCaptureGesture.action(zone: .scene, gesture: .tap, context: retouche),
                       .toggleEditChrome)
        let photo = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        photo.perform(.toggleEditChrome, item: nil)
        XCTAssertFalse(photo.editChromeShown, "hors retouche, rien à montrer")
        photo.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        photo.perform(.toggleEditChrome, item: nil)
        XCTAssertFalse(photo.editChromeShown, "le toucher rend tout l'écran à la photo")
        photo.perform(.toggleEditChrome, item: nil)
        XCTAssertTrue(photo.editChromeShown, "le suivant rend les outils")
    }

    /// **Lecture et volume, en haut à droite sous « Terminé »** (porteur
    /// 2026-10-20 ; recette iPhone 18 Pro Max du même jour : posés au coin bas
    /// de la scène plein écran, la pause tombait sur « Couper » et le volume sur
    /// « Son »). Ni le rail, ni la coupe, ni une bande ouverte, ni les crochets
    /// d'une scène recadrée ne les touchent, à 375 comme à 440 pt.
    func test_playbackRow_sitsUnderTheDoneRow_clearOfRailCutAndBrackets_at375And440() {
        let ecrans = [CGSize(width: 375, height: 812 - 47 - 34), CGSize(width: 440, height: 956 - 62 - 34)]
        let panneaux: [[ComposerEditPanel]] = [[], [.trim], [.sound], [.band]]
        for ecran in ecrans {
            for son in [true, false] {
                let rangee = ComposerEditPlaybackLayout.frame(container: ecran, hasAudio: son)
                XCTAssertGreaterThanOrEqual(rangee.minY, ComposerEditScene.topBand, "\(ecran) : sous la ligne de « Terminé »")
                XCTAssertEqual(rangee.maxX, ecran.width - ComposerEditScene.margin, accuracy: 0.001, "\(ecran) : à droite")
                XCTAssertEqual(rangee.height, MeeshyControlSize.tapTarget, "cible de 44 pt")
                for p in panneaux {
                    let bas = ecran.height - ComposerEditScene.bottomReserve(p)
                    XCTAssertLessThanOrEqual(rangee.maxY, bas, "\(ecran) \(p) : ni rail, ni coupe, ni bande")
                    let zone = ComposerEditScene.area(container: ecran, top: 0, bottom: 0, panels: p,
                                                      framed: true, playback: true)
                    let scene = ComposerEditScene.rect(aspect: ComposerEditScene.clampedAspect(ecran.width / ecran.height),
                                                       in: zone)
                    XCTAssertGreaterThanOrEqual(scene.minY, rangee.maxY, "\(ecran) \(p) : la scène recadrée commence dessous")
                }
            }
            let rail = CGRect(x: 0, y: ecran.height / 2, width: ComposerEditScene.railColumnWidth, height: ecran.height / 2)
            XCTAssertFalse(ComposerEditPlaybackLayout.frame(container: ecran, hasAudio: true).intersects(rail))
        }
    }

    func test_theSceneTap_isRoutedThroughTheTable_inEditing() throws {
        let chrome = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureViews.swift")
        XCTAssertTrue(chrome.contains("ComposerCaptureGesture.action(zone: .scene, gesture: .tap, context: context)"),
                      "le toucher de la nappe consulte la table avant de viser")
    }

    /// **Les formats FLOTTENT sur le cadre** (#15193) : posés par-dessus
    /// l'image, au-dessus de ses deux crochets du bas, ils vont de la colonne des
    /// outils au bord droit de l'écran (« le moins coupés possible ») ; aucun des
    /// quatre crochets ne les coupe, à 375 et 440 pt.
    func test_thePresetsRow_floatsOnTheFrame_acrossTheScreen_clearOfTheFourBrackets() {
        let ecrans = [CGSize(width: 375, height: 812 - 47 - 34), CGSize(width: 440, height: 956 - 62 - 34)]
        let cible = MeeshyControlSize.tapTarget
        for ecran in ecrans {
            for (panneaux, lecture) in [([ComposerEditPanel.presets], false), ([.presets, .trim], true)] {
                for aspect in [ComposerEditScene.clampedAspect(ecran.width / ecran.height), 1, 16.0 / 9.0] {
                    let zone = ComposerEditScene.area(container: ecran, top: 0, bottom: 0, panels: panneaux,
                                                      framed: true, playback: lecture)
                    let scene = ComposerEditScene.rect(aspect: aspect, in: zone)
                    let rangee = ComposerEditPresetsLayout.frame(scene: scene)
                    XCTAssertEqual(rangee.minX, ComposerEditScene.railColumnWidth, accuracy: 0.001,
                                   "\(ecran) : la rangée part de la droite de la colonne des outils (#18638)")
                    XCTAssertEqual(rangee.maxX, ecran.width, accuracy: 0.001, "\(ecran) : jusqu'au bord droit")
                    XCTAssertGreaterThanOrEqual(rangee.minY, scene.minY, "\(ecran) \(aspect) : sur le cadre")
                    XCTAssertLessThanOrEqual(rangee.maxY, scene.maxY, "\(ecran) \(aspect) : sur le cadre")
                    let crochets = ComposerCropCorner.allCases.map { angle in
                        CGRect(x: angle.isLeading ? scene.minX : scene.maxX - cible,
                               y: angle.isTop ? scene.minY : scene.maxY - cible, width: cible, height: cible)
                    }
                    XCTAssertFalse(crochets.contains { $0.intersects(rangee) }, "\(ecran) \(aspect) : aucun crochet ne la coupe")
                    XCTAssertLessThanOrEqual(rangee.maxY, ecran.height - ComposerEditScene.bottomReserve(panneaux) + 0.001,
                                             "\(ecran) \(panneaux) \(aspect) : au-dessus de la coupe et du rail")
                }
            }
        }
    }

    /// Un cadre trop bas pour porter les formats entre ses crochets les pose
    /// juste sous lui : jamais sur un crochet.
    func test_thePresetsRow_underAFrameTooLowToCarryIt() {
        let scene = CGRect(x: 16, y: 300, width: 370, height: 130)
        let rangee = ComposerEditPresetsLayout.frame(scene: scene)
        XCTAssertEqual(rangee.minY, scene.maxY + ComposerEditScene.gap)
    }

    /// **Aucun libellé du rail n'est coupé** (porteur 2026-10-20) : à 375 comme
    /// à 440 pt, chaque entrée de la colonne d'une vidéo garde au moins la
    /// largeur entière de son nom.
    func test_theEditRail_neverTruncatesALabel_at375And440() async {
        let (session, _) = await videoSession()
        let noms = [ComposerCaptureCopy.looksName] + session.editTools.map(ComposerCaptureCopy.editToolName)
        for largeur in [CGFloat(375), 440] {
            let ecran = RenderedScreen(ComposerCaptureBottomRow(session: session, context: session.gestureContext)
                                        .frame(width: largeur),
                                       size: CGSize(width: largeur, height: 600))
            for nom in noms {
                let ideal = UIHostingController(rootView: Text(nom)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold)))
                    .sizeThatFits(in: CGSize(width: 1_000, height: 100)).width
                let cadre = ecran.nodes.first { $0.label == nom }?.frame
                XCTAssertNotNil(cadre, "\(largeur) : « \(nom) » est rendu")
                XCTAssertGreaterThanOrEqual(cadre?.width ?? 0, ideal - 0.5, "\(largeur) : « \(nom) » est coupé")
            }
            ecran.dismount()
        }
    }

    func test_theOverlayChrome_isWired() throws {
        let chrome = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureViews.swift")
        XCTAssertTrue(chrome.contains("session.revealEditChrome()"))
        XCTAssertTrue(chrome.contains("session.hideEditChrome()"))
        XCTAssertTrue(chrome.contains("ComposerCropPresetBar("), "les formats sont posés sur la scène")
        XCTAssertTrue(chrome.contains("ComposerEditPresetsLayout.frame("))
        let bas = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureBottomRow.swift")
        XCTAssertFalse(bas.contains("ComposerCropPresetBar("), "plus de rangée de formats sous la scène")
        let montage = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureMount.swift")
        XCTAssertTrue(montage.contains("framed: session.editFramesScene"), "l'image ne se cadre qu'au recadrage")
        XCTAssertTrue(montage.contains(".animation(Self.growth(reduce: reduceMotion), value: session.editAspect)"),
                      "choisir un format anime le cadre et l'image jusqu'à leurs nouvelles proportions")
    }

    // MARK: - (2) Son : spectre, ligne de volume, bouton muet

    /// **#10356 — « Son » ne rétrécit plus la scène.** Le spectre se pose sur
    /// la bande vidéo depuis #10341 ; il ne réserve donc aucune hauteur, et la
    /// scène garde la taille qu'elle a sans lui.
    func test_10356_theSoundTool_reservesNoHeight_whileTheCutIsShown() {
        let avecSon = ComposerEditTools.panels(familyOpen: false, active: [.crop, .trim, .sound])
        let sansSon = ComposerEditTools.panels(familyOpen: false, active: [.crop, .trim])
        XCTAssertEqual(ComposerEditScene.bottomReserve(avecSon), ComposerEditScene.bottomReserve(sansSon))
        let ecran = CGSize(width: 402, height: 874)
        XCTAssertEqual(ComposerEditScene.area(container: ecran, top: 62, bottom: 34, panels: avecSon),
                       ComposerEditScene.area(container: ecran, top: 62, bottom: 34, panels: sansSon),
                       "allumer « Son » ne déplace pas la scène")
    }

    func test_10356_playbackRow_hasOneTargetPerButton_andSaysItsAction() {
        let cible = MeeshyControlSize.tapTarget
        let ecran = CGSize(width: 402, height: 790)
        let deux = ComposerEditPlaybackLayout.frame(container: ecran, hasAudio: true)
        XCTAssertEqual(deux.width, cible * 2 + ComposerEditPlaybackLayout.spacing, accuracy: 0.001)
        XCTAssertEqual(ComposerEditPlaybackLayout.frame(container: ecran, hasAudio: false).width, cible, accuracy: 0.001,
                       "un clip muet n'a que la lecture")
        XCTAssertNotEqual(ComposerCaptureCopy.playbackLabel(paused: true),
                          ComposerCaptureCopy.playbackLabel(paused: false), "« Lire » et « Pause »")
    }

    func test_10356_theMuteButton_leftTheBand_forTheScene() throws {
        let bas = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureBottomRow.swift")
        XCTAssertFalse(bas.contains("ComposerTakeMuteButton("), "plus de bouton muet sur la bande")
        XCTAssertFalse(bas.contains("toggleTakeMute"))
        let chrome = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureViews.swift")
        XCTAssertTrue(chrome.contains("ComposerEditPlaybackControls("), "lecture et muet sont montés sur la scène")
        XCTAssertTrue(chrome.contains("onTogglePlayback: { session.toggleEditPlayback() }"))
        XCTAssertTrue(chrome.contains("onToggleMute: { session.toggleTakeMute() }"))
        XCTAssertTrue(chrome.contains("ComposerEditPlaybackLayout.frame(container: proxy.size, hasAudio: session.takeHasAudio)"),
                      "la rangée se pose par la règle que le témoin de géométrie éprouve")
    }

    func test_aSilentClip_offersNoSoundTool() async {
        let (session, _) = await videoSession(hasAudio: false)
        XCTAssertEqual(session.editTools, [.crop, .text, .trim])
        session.toggleEditTool(.trim)
        XCTAssertEqual(session.activeEditTools, [.trim], "« Couper » seul, sans spectre")
        session.toggleEditTool(.sound)
        XCTAssertEqual(session.activeEditTools, [.trim], "un outil que la prise n'offre pas ne s'active pas")
    }

    func test_takeSound_gainFollowsTheLine_andMuteRemembersTheGain() {
        XCTAssertEqual(ComposerTakeSound.gain(atY: 0, height: 52), 2, "en haut 200 % (#10341)")
        XCTAssertEqual(ComposerTakeSound.gain(atY: 52, height: 52), 0, "en bas le silence")
        XCTAssertEqual(ComposerTakeSound.gain(atY: 26, height: 52), 1, accuracy: 0.0001, "100 % au milieu")
        XCTAssertEqual(ComposerTakeSound.gain(atY: -40, height: 52), 2, "borné")
        XCTAssertEqual(ComposerTakeSound.lineY(gain: 1, height: 52), 26, accuracy: 0.0001, "le son intact au milieu")
        XCTAssertEqual(ComposerTakeSound.lineY(gain: 0.5, height: 52), 39, accuracy: 0.0001)
        XCTAssertEqual(ComposerTakeSound.percent(2), 200)
        var son = ComposerTakeSound(gain: 0.4)
        XCTAssertEqual(son.effectiveGain, 0.4, accuracy: 0.0001)
        son.muted = true
        XCTAssertEqual(son.effectiveGain, 0)
        son.muted = false
        XCTAssertEqual(son.effectiveGain, 0.4, accuracy: 0.0001, "réactiver rend le gain d'avant")
        XCTAssertTrue(ComposerTakeSound().isUntouched)
        XCTAssertEqual(ComposerTakeSound.stepped(1.95, up: true), 2)
    }

    func test_session_appliesGainAndMuteToThePreview_andResetsWithTheEdit() async {
        let (session, lecteur) = await videoSession()
        session.setTakeGain(0.3)
        XCTAssertEqual(lecteur.volumes.last ?? -1, 0.3, accuracy: 0.0001, "l'aperçu entend le gain")
        session.toggleTakeMute()
        XCTAssertEqual(lecteur.volumes.last, 0, "muet : plus rien")
        session.toggleTakeMute()
        XCTAssertEqual(lecteur.volumes.last ?? -1, 0.3, accuracy: 0.0001)
        session.isRenderingLook = true
        session.setTakeGain(1)
        XCTAssertEqual(session.takeSound.gain, 0.3, accuracy: 0.0001, "pendant le rendu, plus rien ne bouge")
        session.isRenderingLook = false
        session.cancelEditing()
        XCTAssertEqual(session.takeSound, ComposerTakeSound(), "la retouche suivante repart du son intact")
    }

    func test_theFinalRender_carriesTheGain_throughTheSingleRecipe() throws {
        let edition = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureSession+Edit.swift")
        XCTAssertTrue(edition.contains("let gain = takeSound.effectiveGain"))
        XCTAssertTrue(edition.contains("declaredSpaceName: espace, audioGain: gain, overlay: calque,"),
                      "« Terminé » et ⬇︎ exportent par la même recette, son compris")
        XCTAssertEqual(edition.components(separatedBy: "ComposerLookVideoExporter.export(").count - 1, 1,
                       "une seule recette de rendu vidéo")
        let export = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerLookVideoExporter.swift")
        XCTAssertTrue(export.contains("|| audioGain != 1"), "un son réglé force le rendu")
        XCTAssertTrue(export.contains("audioMix: mixage"), "le gain part dans le fichier (#11849 : par la passe unique)")
        XCTAssertTrue(export.contains("setVolume("))
    }

    // MARK: - Le gain au-delà de 100 % s'entend dans l'aperçu (#10360)

    func test_takeGain_splitsIntoAnAttenuationAndABoost() {
        XCTAssertEqual(ComposerTakeGain.volume(0.5), 0.5, accuracy: 0.0001)
        XCTAssertEqual(ComposerTakeGain.boost(0.5), 1, "sous 100 %, rien à amplifier")
        XCTAssertEqual(ComposerTakeGain.volume(1), 1)
        XCTAssertEqual(ComposerTakeGain.boost(1), 1)
        XCTAssertEqual(ComposerTakeGain.volume(1.5), 1, "au-dessus de 100 %, le volume reste plein")
        XCTAssertEqual(ComposerTakeGain.boost(1.5), 1.5, accuracy: 0.0001, "et le tap amplifie le reste")
        XCTAssertEqual(ComposerTakeGain.boost(2), 2)
        XCTAssertEqual(ComposerTakeGain.boost(9), 2, "borné à 200 %")
        XCTAssertEqual(ComposerTakeGain.volume(0), 0, "muet")
        XCTAssertEqual(ComposerTakeGain.volume(.nan), 1)
        XCTAssertEqual(ComposerTakeGain.boost(.nan), 1)
    }

    func test_amplifiedSample_isLinearBelowTheKnee_andSoftClipsAbove() {
        XCTAssertEqual(ComposerTakeGain.amplified(0.7, boost: 1), 0.7, "sans amplification, intact")
        XCTAssertEqual(ComposerTakeGain.amplified(0.1, boost: 2), 0.2, accuracy: 0.0001, "200 % double le son")
        XCTAssertEqual(ComposerTakeGain.amplified(-0.2, boost: 1.5), -0.3, accuracy: 0.0001)
        XCTAssertEqual(ComposerTakeGain.amplified(0.4, boost: 2), 0.8, accuracy: 0.0001, "le genou lui-même")
        let fort = ComposerTakeGain.amplified(1, boost: 2)
        XCTAssertGreaterThan(fort, ComposerTakeGain.knee, "au-delà du genou, le son monte encore")
        XCTAssertLessThan(fort, 1, "sans jamais atteindre la pleine échelle : pas de craquement")
        XCTAssertEqual(ComposerTakeGain.amplified(-1, boost: 2), -fort, accuracy: 0.0001, "symétrique")
        XCTAssertLessThan(ComposerTakeGain.amplified(0.6, boost: 2), fort, "monotone")
        XCTAssertEqual(ComposerTakeGain.amplified(0.4001, boost: 2), 0.8002, accuracy: 0.001, "continu au genou")
    }

    func test_boostTap_amplifiesEverySampleOfEveryBuffer() {
        var echantillons: [Float] = [0.1, -0.2, 0.3, 1]
        echantillons.withUnsafeMutableBytes { octets in
            var liste = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
                mNumberChannels: 1, mDataByteSize: UInt32(octets.count), mData: octets.baseAddress))
            ComposerTakeBoostTap.amplify(&liste, boost: 2)
        }
        XCTAssertEqual(echantillons[0], 0.2, accuracy: 0.0001)
        XCTAssertEqual(echantillons[1], -0.4, accuracy: 0.0001)
        XCTAssertEqual(echantillons[2], 0.6, accuracy: 0.0001)
        XCTAssertEqual(echantillons[3], ComposerTakeGain.amplified(1, boost: 2), accuracy: 0.0001)
        var intacts: [Float] = [0.5, -0.5]
        intacts.withUnsafeMutableBytes { octets in
            var liste = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
                mNumberChannels: 1, mDataByteSize: UInt32(octets.count), mData: octets.baseAddress))
            ComposerTakeBoostTap.amplify(&liste, boost: 1)
        }
        XCTAssertEqual(intacts, [0.5, -0.5], "à 100 %, le tap ne touche rien")
    }

    func test_boostTap_acceptsOnlyFloat32() {
        var flottant = AudioStreamBasicDescription()
        flottant.mFormatID = kAudioFormatLinearPCM
        flottant.mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsNonInterleaved
        flottant.mBitsPerChannel = 32
        XCTAssertTrue(ComposerTakeBoostTap.acceptsFloats(flottant))
        var entier = flottant
        entier.mFormatFlags = kAudioFormatFlagIsSignedInteger
        entier.mBitsPerChannel = 16
        XCTAssertFalse(ComposerTakeBoostTap.acceptsFloats(entier), "un format inattendu passe intact")
    }

    func test_boostTap_mixPutsATapOnEveryTrack_sharingOneLevel() throws {
        let niveau = ComposerTakeBoostLevel()
        XCTAssertNotNil(ComposerTakeBoostTap.make(niveau), "le système crée le tap")
        let mixage = try XCTUnwrap(ComposerTakeBoostTap.audioMix(trackIDs: [1, 2], volume: 1, level: niveau))
        XCTAssertEqual(mixage.inputParameters.map(\.trackID), [1, 2])
        XCTAssertTrue(mixage.inputParameters.allSatisfy { $0.audioTapProcessor != nil })
        XCTAssertNil(ComposerTakeBoostTap.audioMix(trackIDs: [], volume: 1, level: niveau), "sans son, pas de mixage")
        niveau.boost = 1.5
        XCTAssertEqual(niveau.boost, 1.5, accuracy: 0.0001, "le tap lit le niveau qu'on règle, sans se reconstruire")
        niveau.boost = 7
        XCTAssertEqual(niveau.boost, 2)
        XCTAssertEqual(ComposerTakeBoostLevel(boost: 0.3).boost, 1, "un niveau n'atténue jamais")
    }

    func test_session_passesTheGainAbove100_toThePreview() async {
        let (session, lecteur) = await videoSession()
        session.setTakeGain(1.5)
        XCTAssertEqual(lecteur.volumes.last ?? -1, 1.5, accuracy: 0.0001, "l'aperçu reçoit le gain réel, pas 1")
        session.toggleTakeMute()
        XCTAssertEqual(lecteur.volumes.last, 0)
        session.toggleTakeMute()
        XCTAssertEqual(lecteur.volumes.last ?? -1, 1.5, accuracy: 0.0001, "rétabli, le son amplifié revient")
    }

    /// Le niveau vit sur le lecteur, et chaque élément qui joue — boucle
    /// reconstruite, frame sous la règle, filet du tick — porte son tap.
    func test_theLoopPlayer_andTheRender_serveTheSameGainLaw() throws {
        let boucle = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerEditSources.swift")
        XCTAssertTrue(boucle.contains("player.volume = ComposerTakeGain.volume(gain)"))
        XCTAssertTrue(boucle.contains("boostLevel.boost = ComposerTakeGain.boost(gain)"))
        XCTAssertFalse(boucle.contains("max(0, min(1, gain))"), "l'aperçu ne borne plus le gain à 100 %")
        XCTAssertGreaterThanOrEqual(boucle.components(separatedBy: "attachBoost(to: element)").count - 1, 3,
                                    "la boucle reconstruite, la règle et le filet portent chacun le tap")
        XCTAssertTrue(boucle.contains("level: boostLevel"), "un seul niveau, partagé par tous les éléments")
        let export = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerLookVideoExporter.swift")
        XCTAssertTrue(export.contains("ComposerTakeBoostTap.audioMix("), "le rendu amplifie par le même tap")
        XCTAssertTrue(export.contains("ComposerTakeGain.volume(gain)"))
        XCTAssertFalse(export.contains("max(0, min(1, gain))"))
    }

    // MARK: - (4) La frame exacte sous la règle

    func test_seekChase_oneSeekInFlight_thenOnlyTheLatestTarget() {
        var chasse = ComposerSeekChase()
        XCTAssertEqual(chasse.request(1), 1, "rien ne vole : on cherche tout de suite")
        XCTAssertNil(chasse.request(1.5), "une recherche vole : la cible attend")
        XCTAssertNil(chasse.request(2))
        XCTAssertEqual(chasse.completed(), 2, "seule la DERNIÈRE cible part — l'aperçu finit sous le doigt")
        XCTAssertNil(chasse.completed())
        XCTAssertEqual(chasse.request(3), 3)
        XCTAssertEqual(ComposerSeekChase.tolerance, .zero, "tolérance nulle : la frame EXACTE")
    }

    func test_movingAHandle_scrubsToItsBound_andTheEndOfTheGestureRelaunchesTheLoop() async {
        let (session, lecteur) = await videoSession()
        XCTAssertEqual(ComposerTrimRule.scrubTime(handle: .start, range: 1...4), 1)
        XCTAssertEqual(ComposerTrimRule.scrubTime(handle: .end, range: 1...4), 4)
        session.setTrim(0...6, committed: false)
        session.scrubTrim(to: 2.5)
        session.scrubTrim(to: 99)
        XCTAssertEqual(lecteur.scrubs, [2.5, 6], "borné au clip")
        let avant = lecteur.ranges.count
        session.setTrim(0...6, committed: true)
        XCTAssertEqual(lecteur.ranges.count, avant + 1, "même plage : la boucle suspendue repart quand même")
        XCTAssertFalse(session.trimScrubbing)
    }

    func test_theTrack_scrubsWhileAHandleMoves() throws {
        let piste = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerTrimTrack.swift")
        XCTAssertTrue(piste.contains("session.scrubTrim(to: ComposerTrimRule.scrubTime(handle: poignee, range: nouvelle))"))
        let lecteur = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerEditSources.swift")
        XCTAssertTrue(lecteur.contains("toleranceBefore: ComposerSeekChase.tolerance"))
        XCTAssertTrue(lecteur.contains("chase.request("), "une recherche à la fois")
    }

    // MARK: - Le rail : les outils après les familles, qui rebondissent

    func test_theRail_listsTheTakeTools_andEveryEditControlBounces() throws {
        let bas = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureBottomRow.swift")
        XCTAssertTrue(bas.contains("ComposerRetouchRail.items(composesScene: sceneEntry != nil, tools: session.editTools)"))
        XCTAssertTrue(bas.contains("ForEach(session.editPanels, id: \\.self)"), "chaque outil actif a son panneau")
        XCTAssertTrue(bas.contains("ComposerSoundTrack("), "le spectre en couleur")
        let rail = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerLookStrip.swift")
        XCTAssertTrue(rail.contains(".buttonStyle(ComposerBounceButtonStyle())"))
        let son = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerSoundTrack.swift")
        XCTAssertTrue(son.contains("accessibilityAdjustableAction"), "VoiceOver règle le volume")
        XCTAssertTrue(son.contains(".buttonStyle(ComposerBounceButtonStyle())"), "lecture et muet rebondissent")
    }

    // MARK: - Texte (#12591)

    func test_theTextTool_excludesTheCropTool_andTheOtherWayAround() {
        XCTAssertEqual(ComposerEditTools.toggled([.crop], tapping: .text, familyOpen: false), [.text],
                       "montrer le texte range les équerres : tous deux prennent la scène")
        XCTAssertEqual(ComposerEditTools.toggled([.text], tapping: .crop, familyOpen: false), [.crop])
        XCTAssertEqual(ComposerEditTools.toggled([.text, .trim], tapping: .sound, familyOpen: false), [.text, .trim, .sound],
                       "la coupe et le son composent avec le texte")
        XCTAssertEqual(ComposerEditTools.toggled([.text], tapping: .text, familyOpen: false), [], "retoucher range")
    }

    func test_theTextTool_hasNoPanelUnderTheScene_andDoesNotFrameIt() {
        XCTAssertEqual(ComposerEditTools.panel(for: .text), .none)
        XCTAssertEqual(ComposerEditTools.panels(familyOpen: false, active: [.text]), [],
                       "la barre de texte flotte au-dessus du clavier : aucun panneau")
        XCTAssertFalse(ComposerEditTools.framesScene(active: [.text], chromeShown: true))
        XCTAssertFalse(ComposerEditTools.showsBrackets(active: [.text]))
    }

    func test_theTextTool_hidesTheTopRow_likeAnyShownTool() {
        XCTAssertFalse(ComposerEditTools.showsTopRow(familyOpen: false, shownTools: [.text]))
    }

    func test_anOpenFamily_foldsTheTextTool() {
        XCTAssertFalse(ComposerEditTools.isShown(.text, active: [.text], familyOpen: true))
        XCTAssertTrue(ComposerEditTools.isShown(.text, active: [.text], familyOpen: false))
    }

    func test_theTextTool_isNamedAndIconed() {
        XCTAssertEqual(ComposerCaptureCopy.editToolSymbol(.text), "textformat")
        XCTAssertFalse(ComposerCaptureCopy.editToolName(.text).isEmpty)
    }

    func test_aPhotoSession_showingTheTextTool_opensATextForTyping_andHidingItEndsTheTyping() {
        let session = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        session.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        session.toggleEditTool(.text)
        XCTAssertTrue(session.shownEditTools.contains(.text))
        XCTAssertNotNil(session.retouchTexts.typingId, "outil montré, aucun texte : un texte neuf s'ouvre en saisie")
        XCTAssertFalse(session.showsCropBrackets)
        session.toggleEditTool(.text)
        XCTAssertFalse(session.shownEditTools.contains(.text))
        XCTAssertNil(session.retouchTexts.typingId)
        XCTAssertTrue(session.retouchTexts.isEmpty, "une coquille vide disparaît")
    }

    // MARK: - La colonne de la retouche est celle du viseur (#18654)

    func test_rail_photoInTheComposer_galleryTextStickersSound_thenLooksAndCrop() {
        XCTAssertEqual(ComposerRetouchRail.items(composesScene: true, tools: ComposerEditTools.offered(.photo)),
                       [.scene(.gallery), .tool(.text), .scene(.sticker), .scene(.sound), .separator, .looks, .tool(.crop)],
                       "sans « Fond » : la prise est là ; « Son » pose un son sur la scène")
    }

    func test_rail_videoWithAudio_tunesItsOwnSound_andCuts() {
        XCTAssertEqual(ComposerRetouchRail.items(composesScene: true, tools: ComposerEditTools.offered(.video(hasAudio: true))),
                       [.scene(.gallery), .tool(.text), .scene(.sticker), .tool(.sound), .separator,
                        .looks, .tool(.crop), .tool(.trim)])
        XCTAssertEqual(ComposerRetouchRail.items(composesScene: true, tools: ComposerEditTools.offered(.video(hasAudio: false))),
                       [.scene(.gallery), .tool(.text), .scene(.sticker), .scene(.sound), .separator,
                        .looks, .tool(.crop), .tool(.trim)], "une vidéo muette reçoit un son de scène")
    }

    func test_rail_outsideTheComposer_keepsItsToolsOnly() {
        XCTAssertEqual(ComposerRetouchRail.items(composesScene: false, tools: ComposerEditTools.offered(.photo)),
                       [.tool(.text), .separator, .looks, .tool(.crop)], "la caméra de conversation n'a pas de scène")
        XCTAssertEqual(ComposerRetouchRail.items(composesScene: false, tools: ComposerEditTools.offered(.photo, formatLocked: true)),
                       [.tool(.text), .separator, .looks])
        XCTAssertFalse(ComposerRetouchRail.items(composesScene: true, tools: ComposerEditTools.offered(.photo))
            .contains(.scene(.background)))
    }

    // MARK: - « Annuler » rend le recadrage d'avant l'outil (#18654)

    func test_cropSnapshot_takenWhenTheToolOpens_heldWhileActive_droppedWhenClosed() {
        let ouverture = ComposerCropSnapshot(aspect: 0.5625, framing: .identity)
        var rapproche = ComposerFraming.identity
        rapproche.scale = 2
        let apres = ComposerCropSnapshot(aspect: 1, framing: rapproche)
        XCTAssertEqual(ComposerCropSnapshot.held(nil, cropActive: true, current: ouverture), ouverture)
        XCTAssertEqual(ComposerCropSnapshot.held(ouverture, cropActive: true, current: apres), ouverture,
                       "le cliché reste celui de l'ouverture, pas du dernier geste")
        XCTAssertNil(ComposerCropSnapshot.held(ouverture, cropActive: false, current: apres),
                     "fermer l'outil garde le format : plus rien à annuler")
    }

    func test_cropCancel_offeredOnlyWhileTheBracketsShow() {
        XCTAssertTrue(ComposerCropSnapshot.offersCancel(shownTools: [.crop]))
        XCTAssertTrue(ComposerCropSnapshot.offersCancel(shownTools: [.crop, .trim]))
        XCTAssertFalse(ComposerCropSnapshot.offersCancel(shownTools: [.text]))
        XCTAssertFalse(ComposerCropSnapshot.offersCancel(shownTools: []))
    }

    func test_cancelCrop_givesBackTheFormatAndFramingOfTheOpening_andPutsTheToolAway() {
        let photo = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        photo.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        photo.toggleEditTool(.crop)
        let ouverture = ComposerCropFlow.snapshot(of: photo)
        ComposerCropFlow.apply(.square, to: photo)
        photo.rezoom(from: photo.framing, scale: 2)
        XCTAssertNotEqual(ComposerCropFlow.snapshot(of: photo), ouverture)
        ComposerCropFlow.cancel(ouverture, in: photo)
        XCTAssertEqual(ComposerCropFlow.snapshot(of: photo), ouverture, "le format et le cadrage d'avant l'outil reviennent")
        XCTAssertFalse(photo.activeEditTools.contains(.crop), "« Annuler » range l'outil")
    }

    func test_cancelCrop_withoutASnapshot_changesNothing() {
        let photo = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        photo.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        photo.toggleEditTool(.crop)
        ComposerCropFlow.apply(.square, to: photo)
        let carre = photo.editAspect
        ComposerCropFlow.cancel(nil, in: photo)
        XCTAssertEqual(photo.editAspect, carre)
        XCTAssertTrue(photo.activeEditTools.contains(.crop))
    }

    /// Sur l'écran rendu : refermer « Recadrer » garde le format choisi.
    func test_theRenderedChrome_closingCropKeepsTheChosenFormat() {
        let session = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        session.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        let ecran = RenderedScreen(ComposerCaptureChrome(session: session, size: .fullScreen,
                                                         onDisarm: {}, onValidateSegments: {}))
        defer { ecran.dismount() }
        let ouverture = session.editAspect
        session.toggleEditTool(.crop)
        XCTAssertTrue(Self.settles { ecran.labels.contains(ComposerCaptureCopy.cancelCropLabel) })
        ComposerCropFlow.apply(.square, to: session)
        XCTAssertNotEqual(session.editAspect, ouverture)
        session.toggleEditTool(.crop)
        XCTAssertEqual(session.editAspect.map { ($0 * 1000).rounded() }, 1000, "fermer l'outil garde le format")
    }

    func test_theRenderedChrome_offersCancel_whereDoneWas_whileCropping() {
        let session = ComposerCaptureSession(stage: .armed, gallery: MockComposerGallery())
        session.beginEditing(photo: UIImage(cgImage: ComposerCapturePhaseTests.photo(width: 300, height: 400)))
        let ecran = RenderedScreen(ComposerCaptureChrome(session: session, size: .fullScreen,
                                                         onDisarm: {}, onValidateSegments: {}))
        defer { ecran.dismount() }
        let annuler = ComposerCaptureCopy.cancelCropLabel
        XCTAssertFalse(ecran.labels.contains(annuler), "à l'entrée : \(ecran.labels)")
        session.toggleEditTool(.crop)
        XCTAssertTrue(Self.settles { ecran.labels.contains(annuler) }, "Recadrer ouvert : \(ecran.labels)")
        session.toggleEditTool(.text)
        XCTAssertTrue(Self.settles { !ecran.labels.contains(annuler) }, "un autre outil : \(ecran.labels)")
    }
}
