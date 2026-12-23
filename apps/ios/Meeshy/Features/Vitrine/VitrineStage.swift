#if DEBUG
import Combine
import Foundation
import MeeshySDK
import MeeshyUI
import UIKit

/// Déroule une scène de vitrine (#8855) : prépare la session AVANT `checkExistingSession()`,
/// remplit les vraies bases APRÈS, ouvre l'écran une fois la racine découverte, puis dépose le
/// marqueur « prêt » que le script de capture attend.
@MainActor
enum VitrineStage {
    /// L'adresse que montrent les liens partagés : celle de la production, jamais l'hôte local.
    static let originePublique = "https://meeshy.me"

    /// Le temps qu'une transition ou un ressort se pose, une fois le rendu observé.
    static let pose: Duration = .milliseconds(800)

    static var appareil: VitrineAppareil {
        VitrineAppareil(sizeClass: DeviceLayout.activeWindowScene?.traitCollection.horizontalSizeClass)
    }

    private static var fixtures: VitrineFixtures?

    /// Juste AVANT `MeeshyConfig.shared.restoreEnvironment()` : un refus arrête l'app avant que
    /// l'environnement de la vitrine ne soit recopié dans les préférences.
    static func preparer() {
        guard let scene = VitrineLaunch.scene() else { return }
        do {
            try VitrineSession.verifierIsolement(origine: MeeshyConfig.shared.persistedServerOrigin)
            let f = try VitrineFixtures.charger()
            try VitrineSession.verifierProprietaire(lecteur: f.lecteur.id)
            MeeshyConfig.debugWebOriginOverride = originePublique
            fixtures = f
            try? FileManager.default.removeItem(at: VitrineLaunch.marqueurPret)
            VitrineTournage.effacerLesMarqueurs()
            servir(scene == .interactionInvite ? (f.lienSav ?? f.lienInvitation) : f.lienInvitation)
            // Le compte actif est écrit sans `AuthManager`, qui le tient en mémoire (#11558).
            defer { AuthManager.shared.rereadPersistedActiveUser() }
            if scene.ouvreUneSession {
                try VitrineSession.poser(f.lecteur)
            } else {
                VitrineSession.retirer()
                JoinFlowViewModel.debugOnPreviewServed = { VitrineRendu.shared.invitationServie($0) }
                DeepLinkRouter.shared.pendingDeepLink = .joinLink(identifier: (scene == .interactionInvite ? (f.lienSav ?? f.lienInvitation) : f.lienInvitation).linkId)
                Task {
                    await VitrineRendu.shared.attendre(scene.rendusAttendus(conversationId: nil, appareil: appareil))
                    await annoncer(scene)
                    await VitrineInteractions.jouer(scene, f)
                }
            }
        } catch {
            fatalError("Vitrine « \(scene.rawValue) » impossible à préparer : \(error)")
        }
    }

    /// Juste après `CacheCoordinator.shared.start()`, AVANT la restauration de la session : le cache
    /// est déjà lié au compte du lecteur (`activeUserId` relit le trousseau que `preparer` vient
    /// d'écrire), et les racines lisent le fil et les médias dès leur montage (#8922).
    static func remplirLesCaches() async {
        guard let scene = VitrineLaunch.scene(), scene.ouvreUneSession, let f = fixtures else { return }
        await repartirANeuf()
        do {
            try await VitrineSeeder.remplirLesCaches(f, medias: VitrineLaunch.dossierMedias, dans: VitrineSeedTargetsReels())
            try await VitrineSeeder.rangerLesStories(f, pour: scene, dans: VitrineSeedTargetsReels())
        } catch {
            fatalError("Vitrine « \(scene.rawValue) » : fil et médias impossibles à ranger — \(error)")
        }
    }

    /// Une prise précédente a pu laisser une publication dans la file durable et un brouillon au composeur : rejoués, ils
    /// ajouteraient un réel fantôme au fil et des scènes au composeur, d'une prise à l'autre (#9820). Le compte de la
    /// vitrine — le seul que la vitrine accepte, `VitrineSession.verifierProprietaire` — repart donc à neuf, avant que la
    /// file ne se vide au démarrage.
    private static func repartirANeuf() async {
        ComposerAutosaveStore.shared.deleteAll()
        do {
            try await MessageRepository(persistence: DependencyContainer.shared.messagePersistence).purgeOutbox()
        } catch {
            fatalError("Vitrine : la file durable d'une prise précédente n'a pas pu être vidée — \(error)")
        }
    }

    /// Une fois la session restaurée, avant le préchargement de la liste.
    static func remplir() async {
        guard let scene = VitrineLaunch.scene(), scene.ouvreUneSession, let f = fixtures else { return }
        do {
            // Une scène du jeu (ou l'interaction qui en déclenche une) range la charge d'AVANT : la fiche s'ouvre au repos.
            let progression = scene.jeuServi.map { VitrineJeu.preparer($0, base: f.progression) }
            try await VitrineSeeder.remplir(f, progression: progression, scene: scene, dans: VitrineSeedTargetsReels())
            try await VitrineInteractions.remplir(scene, f)
        } catch {
            fatalError("Vitrine « \(scene.rawValue) » : remplissage impossible — \(error)")
        }
    }

    /// Posté sous le voile du lancement, un ordre d'ouverture n'aurait encore aucun abonné :
    /// l'écran de la scène s'ouvre une fois le voile parti, et « prêt » attend son rendu.
    static func ouvrir(apres voile: Published<LaunchSplashController.Phase>.Publisher) {
        guard let scene = VitrineLaunch.scene(), scene.ouvreUneSession, let f = fixtures else { return }
        Task {
            guard await attendreLaRacine(voile.values) else { return }
            let destination = f.destination(scene.sceneDuKit)
            montrer(scene, destination, f)
            await ouvrirLaFiche(scene)
            await VitrineRendu.shared.attendre(scene.rendusAttendus(conversationId: destination?.conversationId, appareil: appareil))
            await achever(scene, destination, f)
            await annoncer(scene)
            await VitrineJeu.celebrer(scene)
            await VitrineInteractions.jouer(scene, f)
        }
    }

    static func attendreLaRacine(_ phases: AsyncPublisher<Published<LaunchSplashController.Phase>.Publisher>) async -> Bool {
        for await phase in phases where phase == .gone {
            return true
        }
        return false
    }

    private static func servir(_ lien: ShareLinkInfo) {
        ShareLinkService.debugLinkInfoOverride = { identifiant in identifiant == lien.linkId ? lien : nil }
    }

    private static func montrer(_ scene: VitrineScene, _ destination: VitrineFixtures.Destination?, _ f: VitrineFixtures) {
        switch scene {
        case .global, .amour, .groupe, .imagine, .interactionEmoji, .interactionVocal, .interactionSonde:
            guard let conversation = f.conversationsServies(pour: scene).first(where: { $0.id == destination?.conversationId }) else {
                fatalError("Vitrine « \(scene.rawValue) » : sa conversation manque aux fixtures")
            }
            NotificationCenter.default.post(name: .navigateToConversation, object: conversation)
        case .progression, .jeuRang, .jeuCoffre, .jeuFrappe, .jeuNiveau, .jeuBadge, .interactionFrappe:
            NotificationCenter.default.post(name: Notification.Name("pushNavigateToRoute"), object: "progression")
        case .interactionCommentaireAudio, .interactionEmojiPost:
            VitrineInteractions.ouvrirLePost(f)
        case .interactionSticker:
            VitrineInteractions.ouvrirLeComposeur(f)
        case .interactionReel:
            VitrineInteractions.ouvrirLeFilPuisLeComposeur(f)
        case .interactionDefilement:
            VitrineInteractions.ouvrirLesReels(f)
        case .interactionLiens:
            DeepLinkRouter.shared.pendingDeepLink = .userLinks
        case .lien, .interactionStory, .interactionInvite, .interactionSav:
            break
        }
    }

    /// Une scène du jeu passe par Progression, puis ouvre la fiche de sa célébration comme un toucher sur sa carte.
    private static func ouvrirLaFiche(_ scene: VitrineScene) async {
        guard let celebration = scene.celebration else { return }
        await VitrineRendu.shared.attendre([.progression])
        guard let ouvrir = VitrineRendu.shared.ouvrirLeJeu else {
            fatalError("Vitrine « \(scene.rawValue) » : l'écran Progression n'a pas prêté son routeur")
        }
        ouvrir(.progressionConcept(celebration.concept, section: celebration.section))
    }

    /// Ce que la scène FAIT une fois sa conversation affichée — le geste qu'y ferait le lecteur.
    private static func achever(_ scene: VitrineScene, _ destination: VitrineFixtures.Destination?, _ f: VitrineFixtures) async {
        switch scene {
        case .amour: await faireEntendre(destination)
        case .groupe: rouvrirSurLOriginal(destination)
        case .imagine: await imaginer(destination, f)
        case .global, .progression, .lien, .jeuRang, .jeuCoffre, .jeuFrappe, .jeuNiveau, .jeuBadge, .interactionFrappe, .interactionEmoji, .interactionCommentaireAudio, .interactionEmojiPost, .interactionSticker, .interactionReel,
             .interactionDefilement, .interactionStory, .interactionVocal, .interactionInvite, .interactionSonde, .interactionSav, .interactionLiens: break
        }
    }

    /// Le vocal part comme sous le doigt du lecteur (`playAudio` : la piste que sert le Prisme) ;
    /// la scène est prête quand le karaoké a quitté le premier mot.
    private static func faireEntendre(_ destination: VitrineFixtures.Destination?) async {
        guard let conversation = VitrineRendu.shared.conversation, let attachmentId = destination?.attachmentId else {
            fatalError("Vitrine « amour » : aucun vocal à faire entendre")
        }
        conversation.playAudio(attachmentId: attachmentId)
        for await instant in ConversationAudioCoordinator.shared.$currentTime.values where instant >= 1 { break }
    }

    /// Le Prisme à un tap : ce message-là se relit dans la langue où il a été écrit.
    private static func rouvrirSurLOriginal(_ destination: VitrineFixtures.Destination?) {
        guard let conversation = VitrineRendu.shared.conversation, let messageId = destination?.messageId,
              let message = conversation.messages.first(where: { $0.id == messageId }) else {
            fatalError("Vitrine « groupe » : le message à rouvrir sur son original manque")
        }
        conversation.setBubbleActiveDisplayLanguage(message.originalLanguage, for: messageId)
    }

    /// L'atelier Imagine sur le message, tel que la conversation l'ouvre ; prête quand la carte est peinte.
    private static func imaginer(_ destination: VitrineFixtures.Destination?, _ f: VitrineFixtures) async {
        guard let vue = VitrineRendu.shared.conversation, let messageId = destination?.messageId,
              let message = vue.messages.first(where: { $0.id == messageId }),
              let conversation = f.conversationsServies().first(where: { $0.id == destination?.conversationId }),
              let request = MessageCardExportMenu.request(
                  message: message,
                  translations: vue.messageTranslations[messageId] ?? [],
                  servedText: vue.preferredTranslation(for: messageId)?.translatedContent,
                  viewer: MessageCardSubject.Viewer(id: f.lecteur.id, displayName: f.lecteur.displayName, username: f.lecteur.username),
                  handle: f.lecteur.username,
                  quotedMessage: nil,
                  conversationTitle: conversation.title,
                  accentColor: conversation.accentColor,
                  quick: false,
                  isEndToEndEncrypted: MessageCardExportMenu.isEndToEndEncrypted(vue),
                  audioPrism: vue.preferredLanguages,
                  audioOverride: vue.bubbleLanguageSelections[messageId]?.activeDisplayLangCode
              ) else {
            fatalError("Vitrine « imagine » : le message à imaginer manque")
        }
        MessageCardExportPresenter.present(request)
        await VitrineRendu.shared.attendre([.imagine])
    }

    /// Le rendu est observé ; « prêt » tombe une fois la pose passée.
    private static func annoncer(_ scene: VitrineScene) async {
        guard await cancellableSleep(for: pose) else { return }
        try? FileManager.default.createDirectory(at: VitrineLaunch.dossier, withIntermediateDirectories: true)
        try? Data(scene.rawValue.utf8).write(to: VitrineLaunch.marqueurPret)
    }
}

extension VitrineAppareil {
    nonisolated init(sizeClass: UIUserInterfaceSizeClass?) {
        self = sizeClass == .regular ? .ipad : .iphone
    }
}
#endif
