import Foundation
import Combine
import UIKit
import MeeshySDK

/// Ce que le déroulé dit après un geste — un ton et une phrase, jamais un code.
struct PhotoNotice: Equatable {
    enum Tone: Equatable {
        case good
        case error
    }

    /// Le geste que l'avis propose : enregistrer dans Photos quand le carnet n'a plus de place (#10161).
    enum Action: Equatable {
        case saveToLibrary
    }

    let tone: Tone
    let text: String
    var action: Action?

    /// L'avis qui propose Photos ne porte AUCUN bouton : il met en avant le « Enregistrer » de la rangée, qui fait
    /// déjà ce geste — deux boutons visibles vers le même enregistrement se redisaient (#25750).
    static func highlightsSave(_ notice: PhotoNotice?, showsSave: Bool) -> Bool {
        showsSave && notice?.action == .saveToLibrary
    }
}

/// LE DÉROULÉ D'UNE PHOTO (#9382) — conception, partie VI :
///
///  1. Après la célébration, Mee propose : « On immortalise ? » — Selfie avec
///     nous, Carte seule, Plus tard.
///  2. Selfie : caméra avant, cadre du moment en surimpression.
///  3. Au déclenchement, Mee et Meo frappent l'emblème en place : « tchak », la
///     photo se fige.
///  4. Image 9:16 pour la story et 1:1 pour le profil : enregistrer dans Photos,
///     partager, ou garder au carnet.
///  5. « Plus tard » laisse le moment en attente dans le carnet, sans échéance (#10161).
///
/// La carte porte le lien de parrainage de l'utilisateur en carré QR (#9554) et sa Flamme (#7742, `ReferralCard`) ;
/// le partage transmet aussi le lien en texte. Le lien d'un jeton EXISTANT se lit PENDANT la proposition
/// (cache d'abord) ; arrivé après la composition, il recompose la carte.
///
/// **Aucun jeton ne se crée sans geste.** Tant que l'utilisateur n'en a aucun, l'aperçu montre un EMPLACEMENT
/// vide en pointillé à la place du carré ; le jeton se crée au toucher de « Partager » (`prepareShare`), et la carte
/// est recomposée avec le vrai lien AVANT de partir. Ce qui sort de l'app (Photos, carnet, partage) porte le
/// vrai lien ou rien — jamais l'emplacement.
///
/// L'étape vit dans `GamePhotoFlow` (réducteur pur) ; cette classe y branche les
/// effets : la caméra, la composition, le carnet, la photothèque, le haptique.
/// Chacun est INJECTÉ (`.shared` / réel par défaut) pour que le déroulé se teste
/// sans objectif ni disque. Aucune image n'est envoyée au serveur.
@MainActor
final class GamePhotoSession: ObservableObject {
    nonisolated deinit {}

    @Published private(set) var state: PhotoFlowState = .offer
    /// L'image figée pendant la frappe en place (selfie ou galerie) ; `nil` pour la carte seule.
    @Published private(set) var frozen: UIImage?
    /// L'emblème se pose : 0 → 1 pendant la frappe en place.
    @Published private(set) var strike: Double = 0
    @Published private(set) var composed: ComposedPhoto?
    @Published private(set) var notice: PhotoNotice?
    /// Le moment a été reporté (« plus tard ») : l'hôte referme la proposition.
    private(set) var wasDeferred = false
    /// Ce que la carte porte en plus du moment (le bandeau de parrainage) ; `nil` tant qu'aucun lien n'est lu.
    @Published private(set) var referral: ReferralCard?
    /// La Flamme se montre sur la carte tant que l'utilisateur ne l'a pas retirée (conformité H-2).
    @Published private(set) var flameOnCard = true
    /// Le lien d'invitation se montre sur la carte — et part en texte — tant que l'utilisateur ne l'a pas retiré
    /// (conformité H-2 : le lien est retirable, comme la Flamme).
    @Published private(set) var linkOnCard = true
    /// L'enregistrement de la prise dans Photos, loi partagée (#10284) : `nil` tant qu'aucune prise n'est composée.
    @Published private(set) var takeSave: TakeSaveState?
    /// Le format montré et enregistré : la story (9:16) ou le carré (1:1) — une autre version (#10296).
    @Published private(set) var squareFormat = false
    /// La photo choisie dans la galerie se lit encore (#26812).
    @Published private(set) var isReadingGallery = false
    /// La photo choisie dans la galerie n'a pas pu être ouverte.
    @Published private(set) var galleryUnreadable = false

    let moment: PhotoMoment
    /// L'auteur dont la plaque grave le pseudo (#10816) : le compte connecté ; `nil` pour un invité.
    let author: PhotoAuthor?
    let camera: GamePhotoCameraProviding

    private let composer: GamePhotoComposing
    private let notebook: GamePhotoNotebooking
    private let library: PhotoLibrarySaving
    private let haptics: GameHapticsProviding
    private let now: () -> Date
    private let strikeDuration: UInt64
    private let flame: ReferralCard.Flame?
    private let referralLinks: ReferralLinkProviding
    private var referralLink: String?
    /// La lecture d'un jeton existant a eu lieu (qu'elle ait trouvé un lien ou non).
    private var referralPrepared = false
    /// Le geste de partage a demandé un jeton et la passerelle n'en a rendu aucun : plus d'emplacement.
    private var linkUnavailable = false
    private var preparingReferral = false
    /// La création demandée par un toucher de « Partager » ; un second toucher l'attend au lieu de partir sans lien.
    private var shareInFlight: Task<Void, Never>?
    private var composedSource: UIImage?
    private var composedMode: PhotoMode?
    /// Une prise est en cours : le second toucher d'un double sur la case ne déclenche pas une seconde prise.
    private var taking = false

    /// La Flamme de l'utilisateur, quand elle brûle : c'est ce que le bandeau peut montrer.
    var hasFlame: Bool { flame != nil }
    /// Un lien d'invitation a été lu : la carte PEUT porter le bandeau, l'utilisateur choisit s'il le porte.
    var hasReferralLink: Bool { referralLink != nil }
    /// Le bandeau est offert au choix de l'utilisateur : le lien existe, ou son emplacement attend le geste
    /// de partage qui créera le jeton. Faux tant que rien n'est lu, et quand le geste n'a pu en obtenir aucun.
    var offersLinkChoice: Bool { referralLink != nil || (referralPrepared && !linkUnavailable) }

    init(
        moment: PhotoMoment,
        camera: GamePhotoCameraProviding = GamePhotoCamera(),
        composer: GamePhotoComposing = GamePhotoComposer(),
        notebook: GamePhotoNotebooking,
        library: PhotoLibrarySaving = PhotoLibraryManagerAdapter(),
        haptics: GameHapticsProviding = GameHaptics.shared,
        now: @escaping () -> Date = { Date() },
        strikeDuration: UInt64 = 1_200_000_000,
        flame: ReferralCard.Flame? = nil,
        referralLinks: ReferralLinkProviding = ReferralLinkService.shared,
        author: PhotoAuthor? = PhotoAuthor.current()
    ) {
        self.moment = moment
        self.author = author
        self.camera = camera
        self.composer = composer
        self.notebook = notebook
        self.library = library
        self.haptics = haptics
        self.now = now
        self.strikeDuration = strikeDuration
        self.flame = flame
        self.referralLinks = referralLinks
    }

    private func send(_ event: PhotoFlowEvent) {
        state = GamePhotoFlow.reduce(state, event)
    }

    // MARK: - Le lien de parrainage (#7742)

    /// Lit le lien d'un jeton EXISTANT (cache d'abord) et le pose sur la carte — SANS rien créer. Sans jeton,
    /// la carte montre l'emplacement du lien. Un lien qui arrive quand la carte est déjà composée la
    /// recompose : l'aperçu montré est toujours celui qui partira.
    func prepareReferral() async {
        guard !referralPrepared, !preparingReferral else { return }
        preparingReferral = true
        defer { preparingReferral = false }
        let link = await referralLinks.existingLink()
        referralPrepared = true
        referralLink = referralLink ?? link
        refreshCard()
        recompose()
    }

    /// Au toucher de « Partager » : le seul geste qui crée un jeton, quand l'utilisateur n'en a aucun. La
    /// carte est recomposée avec le vrai lien — ou sans bandeau si la passerelle n'en donne aucun — avant
    /// que la feuille de partage ne s'ouvre. Sans bandeau voulu (« Mon lien » retiré), rien ne se crée.
    ///
    /// Un second toucher pendant la création ATTEND la même création — un seul jeton, et aucune feuille ne s'ouvre
    /// sur une carte privée du lien que le premier toucher est en train d'obtenir.
    func prepareShare() async {
        if let shareInFlight {
            await shareInFlight.value
            return
        }
        guard linkOnCard, referralLink == nil, !linkUnavailable else { return }
        let creation = Task { @MainActor [weak self] in
            guard let self else { return }
            let link = await self.referralLinks.shareableLink()
            self.adoptShareableLink(link)
        }
        shareInFlight = creation
        await creation.value
        shareInFlight = nil
    }

    private func adoptShareableLink(_ link: String?) {
        if let link {
            referralLink = link
        } else {
            linkUnavailable = true
        }
        referralPrepared = true
        refreshCard()
        recompose()
    }

    /// « Ma Flamme sur la carte » : l'utilisateur la retire ou la remet, et la carte composée suit.
    func setFlameOnCard(_ shown: Bool) {
        guard flameOnCard != shown else { return }
        flameOnCard = shown
        refreshCard()
        recompose()
    }

    /// « Mon lien sur la carte » : sans lien, le bandeau n'existe pas — la Flamme part avec lui — et rien ne part
    /// en texte, ni jeton créé. Le lien reste lu : le remettre ne rappelle pas le réseau.
    func setLinkOnCard(_ shown: Bool) {
        guard linkOnCard != shown else { return }
        linkOnCard = shown
        refreshCard()
        recompose()
    }

    private func refreshCard() {
        guard linkOnCard else {
            referral = nil
            return
        }
        let shownFlame = flameOnCard ? flame : nil
        if let referralLink {
            referral = ReferralCard(link: referralLink, flame: shownFlame)
        } else {
            referral = referralPrepared && !linkUnavailable ? .placeholder(flame: shownFlame) : nil
        }
    }

    /// Le texte qui part avec l'image : le lien en clair, pour qu'il se copie. `nil` sans lien — et jamais
    /// pour l'emplacement, qui n'est pas un lien.
    var shareText: String? {
        guard let referral, !referral.isPlaceholder else { return nil }
        return String(localized: "game.referral.share_text", defaultValue: "Rejoins-moi sur Meeshy : \(referral.link)", bundle: .main)
    }

    /// Ce que la feuille de partage reçoit : l'image du format choisi, puis le lien en texte quand il existe.
    func shareItems(square: Bool) -> [Any] {
        guard let outgoing = exportable() else { return [] }
        let image: Any = square ? outgoing.square : outgoing.story
        return [image] + (shareText.map { [$0 as Any] } ?? [])
    }

    /// L'image qui SORT de l'app (Photos, carnet, partage) : celle de l'aperçu, sauf quand l'aperçu porte
    /// l'EMPLACEMENT du lien — elle est alors recomposée sans bandeau. Aucune image ne part avec un lien
    /// factice (conformité H-8). `nil` si la recomposition échoue : mieux vaut ne rien sortir.
    private func exportable() -> ComposedPhoto? {
        guard let composed else { return nil }
        guard referral?.isPlaceholder == true, let mode = composedMode else { return composed }
        return composer.compose(moment: moment, source: composedSource, mode: mode, date: now(), referral: nil, author: author)
    }

    private func recompose() {
        guard case .result = state, let mode = composedMode else { return }
        if let result = composer.compose(moment: moment, source: composedSource, mode: mode, date: now(), referral: referral, author: author) {
            composed = result
        }
    }

    // MARK: - Étape 1 : la proposition

    func chooseSelfie() async {
        send(.selfie)
        guard case .camera(.opening) = state else { return }
        if let failure = await camera.start() {
            send(.cameraFailed(failure))
        } else {
            send(.cameraReady)
        }
    }

    func chooseCard() async {
        camera.stop()
        send(.card)
        await strikeInPlace(source: nil, mode: .card)
    }

    func later() async {
        _ = await notebook.postpone(moment)
        wasDeferred = true
        camera.stop()
        send(.later)
    }

    func close() {
        camera.stop()
        send(.close)
    }

    // MARK: - Étape 2 et 3 : la prise et la frappe en place

    // MARK: - Le cadre est le déclencheur (#10284)

    /// Le cadre posé sur la prise : celui du moment, seul que le déroulé sait peindre tant que le peintre
    /// des cadres décorés (#10160) n'existe pas — même identité que le web (`moment.id`).
    var momentFrameId: String { moment.id }

    /// « Enregistrer » ne se montre que si la prise n'est pas déjà dans Photos dans la version courante (cadre, format).
    var showsSave: Bool { takeSave.map(CaptureSaveLaw.saveButtonVisible) ?? false }

    /// Le contexte que lit la table des gestes du composer : un viseur armé seulement quand la caméra vit,
    /// et jamais de vidéo — le déroulé du jeu ne filme pas.
    var captureContext: ComposerCaptureGestureContext {
        ComposerCaptureGestureContext(stage: state == .camera(.live) ? .armed : .off, allowsVideo: false)
    }

    /// Un geste sur une zone de la caméra : la table du composer décide (`ComposerCaptureGesture`), la session exécute.
    func gesture(_ kind: ComposerCaptureGestureKind, on zone: ComposerCaptureZone) async {
        await perform(ComposerCaptureGesture.action(zone: zone, gesture: kind, context: captureContext))
    }

    /// Une action de la table — par un geste, ou nommée par VoiceOver.
    func perform(_ action: ComposerCaptureAction) async {
        switch action {
        case .photoToGallery: await take(from: .frame)
        case .photoToEdit: await take(from: .outside)
        default: return
        }
    }

    /// Changer de format sur le résultat : le carré est une autre image, « Enregistrer » revient s'il
    /// n'est pas en galerie avec ce cadre (#10296).
    func chooseFormat(square: Bool) {
        squareFormat = square
        guard let takeSave else { return }
        self.takeSave = CaptureSaveLaw.applyFormatChange(takeSave, format: Self.format(square: square))
    }

    static func format(square: Bool) -> String { (square ? PhotoFormat.square : PhotoFormat.story).rawValue }

    /// Changer de cadre après la prise : « Enregistrer » revient si la prise n'est pas en galerie avec lui.
    func chooseFrame(_ frameId: String?) {
        guard let takeSave else { return }
        self.takeSave = CaptureSaveLaw.applyFrameChange(takeSave, frameId: frameId)
    }

    /// La prise : par la case du cadre, elle part dans Photos puis le résultat s'ouvre ; hors cadre (la scène),
    /// le résultat s'ouvre et la prise reste dans l'app (`CaptureSaveLaw.destination(for:)`).
    func take(from zone: CaptureZone) async {
        guard case .camera(.live) = state, !taking else { return }
        taking = true
        defer { taking = false }
        guard let shot = await camera.capture() else {
            send(.cameraFailed(.unavailable))
            return
        }
        camera.stop()
        send(.shutter)
        await strikeInPlace(source: shot, mode: .selfie, zone: zone)
    }

    /// Un choix en galerie : l'attente se voit dès le choix, et une photo qui ne s'ouvre pas le dit. Un selfie pris ou
    /// une carte choisie pendant la lecture l'emporte.
    func chooseGalleryPhoto(_ read: () async -> Data?) async {
        guard !isReadingGallery else { return }
        galleryUnreadable = false
        isReadingGallery = true
        let data = await read()
        isReadingGallery = false
        guard case .camera = state else { return }
        await useGalleryPhoto(data ?? Data())
    }

    func useGalleryPhoto(_ data: Data) async {
        guard let image = UIImage(data: data) else {
            galleryUnreadable = true
            return
        }
        camera.stop()
        send(.gallery)
        await strikeInPlace(source: image, mode: .gallery)
    }

    private func strikeInPlace(source: UIImage?, mode: PhotoMode, zone: CaptureZone = .outside) async {
        guard case .striking = state else { return }
        frozen = source
        strike = 0
        haptics.play(GameHapticPattern.strikeInPlace)
        if strikeDuration > 0 {
            // Un rendu à 0 d'abord : sans lui, l'emblème naîtrait déjà posé et rien ne s'animerait.
            _ = await cancellableSleep(for: .milliseconds(40))
            strike = 1
            _ = await cancellableSleep(for: .nanoseconds(strikeDuration))
        } else {
            strike = 1
        }
        composedSource = source
        composedMode = mode
        guard let result = composer.compose(moment: moment, source: source, mode: mode, date: now(), referral: referral, author: author) else {
            send(.composeFailed)
            return
        }
        composed = result
        send(.composed)
        let frame = momentFrameId
        let format = Self.format(square: squareFormat)
        takeSave = CaptureSaveLaw.beginTake(zone == .frame ? .frame(frameId: frame, format: format) : .outside(frameId: frame, format: format))
        guard CaptureSaveLaw.destination(for: zone).gallery, let takeSave else { return }
        await writeToLibrary(takeSave.currentVersion)
    }

    // MARK: - Étape 4 : le résultat

    /// Garde le 9:16, la photo d'origine réduite (jamais pour une carte seule) et la recette (#10161).
    /// Un disque plein se DESSINE et propose Photos ; l'entrée n'est pas créée.
    func keep() async {
        guard case .result = state else { return }
        var outcome = NotebookKeepOutcome.unavailable
        if let composed = exportable() {
            let taken = composedMode == .card ? nil : composedSource
            var source: Data?
            if let taken {
                let box = SendableSourceImage(image: taken)
                source = await Task.detached(priority: .userInitiated) { GamePhotoNotebook.sourceData(from: box.image) }.value
            }
            let recipe = NotebookRecipe(frameId: takeSave?.currentFrame, mirror: taken == nil ? nil : composedMode == .selfie, showLink: referral != nil && linkOnCard)
            outcome = await notebook.keep(moment, photo: KeptPhoto(story: composed.storyData, mode: composed.mode, source: source, recipe: recipe))
        }
        send(.kept(outcome == .kept))
        switch outcome {
        case .kept:
            notice = PhotoNotice(tone: .good, text: String(localized: "game.photo.notice.kept", defaultValue: "Gardée dans ta Chronique.", bundle: .main))
        case .noSpace:
            notice = PhotoNotice(
                tone: .error,
                text: String(localized: "game.photo.notice.no_space", defaultValue: "Plus de place sur cet appareil : la photo n’a pas été gardée.", bundle: .main),
                action: .saveToLibrary
            )
        case .unavailable:
            notice = PhotoNotice(tone: .error, text: String(localized: "game.photo.notice.keep_failed", defaultValue: "La Chronique n’est pas disponible sur cet appareil : la photo n’a pas été gardée.", bundle: .main))
        }
    }

    /// « Enregistrer » : la prise part dans Photos (autorisation en ajout seul) avec le cadre et le format
    /// courants. Déjà enregistrée dans cette version, rien ne part — le bouton est d'ailleurs masqué.
    func save() async {
        guard case .result = state, showsSave, let takeSave else { return }
        self.takeSave = CaptureSaveLaw.applySaved(takeSave)
        await writeToLibrary(takeSave.currentVersion)
    }

    /// L'écriture dans Photos, déjà comptée par l'état (optimiste) : un échec rend CETTE version à enregistrer.
    private func writeToLibrary(_ version: SavedVersion) async {
        do {
            guard let outgoing = exportable() else { throw MediaSaveError.sourceUnavailable }
            try await library.saveImage(version.format == PhotoFormat.square.rawValue ? outgoing.squareData : outgoing.storyData)
            notice = PhotoNotice(tone: .good, text: String(localized: "game.photo.notice.saved", defaultValue: "Image enregistrée dans Photos.", bundle: .main))
        } catch {
            if let takeSave { self.takeSave = CaptureSaveLaw.applySaveFailed(takeSave, version: version) }
            notice = PhotoNotice(tone: .error, text: String(localized: "game.photo.notice.save_failed", defaultValue: "L’enregistrement n’a pas pu aboutir.", bundle: .main))
        }
    }

    func shared(completed: Bool) {
        guard completed else { return }
        notice = PhotoNotice(tone: .good, text: String(localized: "game.photo.notice.shared", defaultValue: "Image partagée.", bundle: .main))
    }
}

/// Traversée de la photo prise vers la tâche qui la réduit pour le carnet — même discipline que
/// `SendableAttachmentImage` : l'image n'est que LUE, jamais mutée.
private nonisolated struct SendableSourceImage: @unchecked Sendable {
    let image: UIImage
}
