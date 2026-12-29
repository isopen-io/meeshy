import UIKit
import SwiftUI
import MeeshySDK
import MeeshyUI

/// **« Envoyer avec Meeshy » — l'extension de partage monte L'ÉCRAN UNIQUE**
/// (#10947, planche `docs/product/partage-unique/planche-partage-unique.html`,
/// V1, V9, fragment 3).
///
/// La même vue que l'app (`ShareSheetView`, compilée dans cette cible), avec
/// les coutures de l'extension : ses destinataires (`ExtensionShareDirectory` —
/// le cliché App Group d'abord, le serveur ensuite), son envoi
/// (`ExtensionShareDispatcher` — une fiche durable, reprise par l'app), et le
/// relais au studio (`ShareComposeHandoff`).
///
/// **L'extension COPIE les fichiers et DÉCRIT l'envoi ; elle ne garantit
/// jamais l'upload.** Elle est tuable à tout instant, plafonnée en mémoire, et
/// n'a pas droit à `beginBackgroundTask`. Ce que la feuille n'a pas eu le temps
/// de faire, `SharePendingSendConsumer` le reprend à la prochaine ouverture de
/// l'app.
final class ShareViewController: UIViewController {

    private var hostingController: UIHostingController<ShareSheetView>?
    private let shareId = ShareSender.makeClientMessageId()
    /// `complete()` peut être atteint par plusieurs chemins (fermeture, studio,
    /// ouverture de l'app) — un seul atteint `completeRequest`.
    private let completionGate = ShareCompletionGate()
    private var dispatcher: ExtensionShareDispatcher?
    /// Une fiche de studio ou de relais référence les fichiers copiés.
    private var handedOff = false
    /// Le relais D7 n'est tenté qu'une fois : une fiche qui ne s'écrit pas
    /// laisse la feuille se fermer.
    private var relayAttempted = false

    /// Les fichiers arrivent APRÈS l'ouverture de l'écran (#26812).
    private var intake: ShareIntake?
    /// « Enregistrer » en cours (#22723) : la fermeture l'attend, sans quoi
    /// les copies seraient effacées avant que Photos ne les lise.
    private var saving: Task<Void, Never>?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        // L'écran D'ABORD, une tuile par fichier ; les copies ensuite (#26812).
        // Elles partent ICI, sur le MainActor : aucun fournisseur (non
        // `Sendable`) ne traverse de fil, seul ce qu'ils rendent (#11064).
        let intake = ShareIntake(providers: inputProviders, shareId: shareId)
        self.intake = intake
        let model = installInterface(opening: intake.opening)
        model.onIncomingRemoved = { [weak intake] ids in intake?.remove(ids) }
        intake.start(
            adopt: { [weak self] staged, id in self?.dispatcher?.adopt(staged, as: id) },
            update: { [weak model] update in model?.receive(update) }
        )
    }

    private var inputProviders: [NSItemProvider] {
        (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
    }

    // MARK: - Composition de l'écran

    private func installInterface(opening incoming: ShareIncoming) -> ShareSheetViewModel {
        let session = ShareSession.resolveLive()
        let dispatcher = ExtensionShareDispatcher(shareId: shareId, session: session)
        self.dispatcher = dispatcher
        let model = ShareSheetViewModel(
            subject: .incoming(incoming),
            directory: ExtensionShareDirectory(session: session),
            dispatcher: dispatcher,
            currentUserId: { session?.userId ?? "" },
            presence: { _ in nil }
        )
        mount(model, actions: hostActions(for: model, dispatcher: dispatcher, session: session))
        return model
    }

    /// Les gestes de l'extension. L'écran retient ceux qui emportent les fichiers
    /// tant qu'ils se copient, et retire ceux qui n'ont plus de matière.
    private func hostActions(
        for model: ShareSheetViewModel, dispatcher: ExtensionShareDispatcher, session: ShareSession?
    ) -> ShareSheetHostActions {
        var actions = ShareSheetHostActions()
        actions.navigationTitle = ShareSheetCopy.sendWithMeeshy
        actions.ownsItsSheet = false
        // « Modifier dans le studio » (#5056, vue `2a`) : l'extension ne compose
        // pas — elle DÉCRIT (les fichiers sont déjà copiés) et rend la main.
        actions.onCompose = { [weak self, weak model] in
            guard let self, let model else { return }
            self.handOffToStudio(subject: model.subject, media: dispatcher.keptMedia(of: model.subject), ownerUserId: session?.userId)
        }
        // « Enregistrer » (#22723) : les images et vidéos déjà copiées partent
        // dans Photos. Le plan ne l'offre que pour des visuels.
        actions.onSave = { [weak self, weak model] in
            guard let self, let model else { return }
            self.saveToPhotos(ShareExtensionIncoming.photoLibraryItems(
                dispatcher.keptMedia(of: model.subject), mediaRoot: ShareMediaStaging.mediaRootURL()))
        }
        // « Ajouter au Kernel » (#26192) : l'extension n'a pas de coffre — elle
        // décrit ce qui est gardé à l'écran, et l'app demande le code.
        if let session, ExtensionShareDirectory(session: session).offersKernel {
            actions.kernelKeep = ShareKernelKeep(title: ShareSheetCopy.keepInKernel, symbol: ShareSheetCopy.keepInKernelSymbol) { [weak self] subject in
                guard let self else { return }
                self.relayToApp(ShareRelayHandoff(
                    shareId: self.shareId, createdAt: Date(), text: subject.composedText(caption: ""),
                    media: dispatcher.keptMedia(of: subject).map(ShareRelayHandoff.Media.init(staged:)),
                    conversationIds: [], ownerUserId: session.userId, destination: .kernel
                ))
            }
        }
        if session == nil {
            // Fragment 3 : rien ne se perd — la fiche de relais garde le partage,
            // l'écran de l'app le rouvre après la connexion.
            actions.signIn = ShareSignInPrompt(onOpenApp: { [weak self, weak model] in
                guard let self, let model else { return }
                self.relayToApp(ShareRelayHandoff(
                    shareId: self.shareId, createdAt: Date(), text: model.subject.composedText(caption: ""),
                    media: dispatcher.keptMedia(of: model.subject).map(ShareRelayHandoff.Media.init(staged:)),
                    conversationIds: []
                ))
            })
        }
        return actions
    }

    private func mount(_ model: ShareSheetViewModel, actions: ShareSheetHostActions) {
        // La fermeture part au tour suivant : « Enregistrer » ferme la feuille
        // AVANT d'appeler son action, et l'enregistrement doit être armé quand
        // `finish` décide du sort des copies.
        let root = ShareSheetView(model: model, accentColor: "6366F1", actions: actions, onDismiss: { [weak self] in
            Task { @MainActor in self?.finish() }
        })
        let controller = UIHostingController(rootView: root)
        addChild(controller)
        view.addSubview(controller.view)
        controller.view.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            controller.view.topAnchor.constraint(equalTo: view.topAnchor),
            controller.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            controller.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            controller.view.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        controller.didMove(toParent: self)
        hostingController = controller
    }

    /// La fiche de studio est écrite AVANT d'ouvrir l'app : si l'ouverture
    /// échoue, l'app la balaie quand même à son réveil. Une fiche qui ne
    /// s'écrit pas laisse des fichiers que plus personne ne décrit — on les
    /// efface plutôt.
    private func handOffToStudio(subject: ShareSubject, media: [ShareStagedMedia], ownerUserId: String?) {
        let fiche = ShareComposeHandoff(shareId: shareId, createdAt: Date(), text: subject.composedText(caption: ""), media: media, ownerUserId: ownerUserId)
        do {
            try fiche.write()
        } catch {
            finish()
            return
        }
        handedOff = true
        openApp(fiche.openURL)
    }

    /// Remet le partage à l'écran de l'app (sans session, ou D7 vers une
    /// conversation chiffrée). La fiche est écrite AVANT d'ouvrir l'app ; une
    /// fiche qui ne s'écrit pas laisse la feuille se fermer sans rien effacer
    /// de ce qu'un envoi déjà tenté décrit.
    private func relayToApp(_ fiche: ShareRelayHandoff) {
        guard let directory = ShareRelayHandoff.directoryURL(), (try? fiche.write(in: directory)) != nil else {
            finish()
            return
        }
        handedOff = true
        openApp(fiche.openURL)
    }

    /// **Le RACCOURCI, jamais le chemin.** L'ouverture peut échouer sans un
    /// mot ; ce qui doit arriver est déjà sur le disque. On ferme la feuille
    /// dans les deux cas.
    ///
    /// L'application d'abord, par la chaîne des répondeurs (#22724) :
    /// `extensionContext.open` n'ouvre rien depuis une extension de partage, il
    /// ne reste qu'en repli.
    private func openApp(_ url: URL?) {
        guard let target = url ?? URL(string: "meeshy://") else {
            finish()
            return
        }
        let close: @Sendable (Bool) -> Void = { [weak self] _ in Task { @MainActor in self?.finish() } }
        if ShareAppOpener.open(target, from: self, completion: close) { return }
        guard let contexte = extensionContext else {
            finish()
            return
        }
        contexte.open(target, completionHandler: close)
    }

    // MARK: - Enregistrer (#22723)

    private func saveToPhotos(_ items: [SharePhotoLibraryItem]) {
        saving = Task { @MainActor [weak self] in
            guard await SharePhotoLibraryWriter.save(items) else { return }
            await self?.confirmSaved()
        }
    }

    /// La feuille est partie : la confirmation se pose sur la vue de
    /// l'extension, le temps de la lire, avant de rendre la main.
    private func confirmSaved() async {
        let title = ShareSheetCopy.savedToPhotos
        let label = PaddedLabel()
        label.text = title
        label.font = .preferredFont(forTextStyle: .headline)
        label.adjustsFontForContentSizeCategory = true
        label.textColor = .label
        label.backgroundColor = .secondarySystemBackground
        label.layer.cornerRadius = 22
        label.layer.masksToBounds = true
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        HapticFeedback.success()
        UIAccessibility.post(notification: .announcement, argument: title)
        _ = await cancellableSleep(for: .milliseconds(900))
    }

    /// Fermer : les fichiers copiés qu'aucune fiche ne référence sont effacés
    /// (un envoi tenté ou une fiche de studio les possède — même différés, ils
    /// restent retrouvables par l'app).
    private func finish() {
        if let pending = saving {
            saving = nil
            Task { @MainActor [weak self] in
                await pending.value
                self?.finish()
            }
            return
        }
        // Aucune copie ne doit écrire dans un dossier qu'on efface.
        intake?.stop()
        if !handedOff, !relayAttempted, let relay = dispatcher?.relayHandoff(createdAt: Date()) {
            relayAttempted = true
            relayToApp(relay)
            return
        }
        let ownedByAFiche = handedOff || dispatcher?.holdsStagedMedia == true
        if ShareCancelPolicy.isCancelAllowed(sendWasAttempted: ownedByAFiche) { discardStagedMedia() }
        complete()
    }

    private func complete() {
        completionGate.fireOnce { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
        }
    }

    private func discardStagedMedia() {
        guard let mediaRoot = ShareMediaStaging.mediaRootURL() else { return }
        ShareMediaStaging.discard(shareId: shareId, in: mediaRoot)
    }
}

/// L'étiquette de confirmation, avec la marge d'une capsule.
private final class PaddedLabel: UILabel {
    private let insets = UIEdgeInsets(top: 10, left: 20, bottom: 10, right: 20)

    override func drawText(in rect: CGRect) {
        super.drawText(in: rect.inset(by: insets))
    }

    override var intrinsicContentSize: CGSize {
        let size = super.intrinsicContentSize
        return CGSize(width: size.width + insets.left + insets.right, height: size.height + insets.top + insets.bottom)
    }
}
