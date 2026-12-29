import XCTest
import MeeshySDK
@testable import Meeshy

/// Ma face Actions (#19469, planche `Moi-Actions`) : « Montrer » rejoue Mon QR, Scanner et Sans contact ; « Ma
/// position » dit son état ; le fantôme global s'applique aussitôt et se défait sur un refus ; « Mes contenus » montre
/// ses nombres dès qu'ils sont servis.
@MainActor
final class ProfileActionsFaceTests: XCTestCase {

    final class FakeGhostService: LocationGhostProviding, @unchecked Sendable {
        var answer: Result<LocationGhostState, Error> = .success(LocationGhostState(ghost: true))
        var asked: [Bool] = []

        func setGhost(_ ghost: Bool) async throws -> LocationGhostState {
            asked.append(ghost)
            return try answer.get()
        }
    }

    final class GhostMemory: BloodGhostStoring {
        var isGhost = false
        nonisolated deinit {}
    }

    private func served(_ key: String) -> String { Bundle.main.localizedString(forKey: key, value: nil, table: nil) }

    private func code(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    // MARK: - Ma position

    func test_positionStatus_notShared_showsNobody_saysNobodySeesMe_andOffersToShare() {
        let status = ProfileActionsCopy.positionStatus(recipients: 0, isGhost: false)
        XCTAssertEqual(status.systemImage, "eye.slash")
        XCTAssertEqual(status.text, served("profile.actions.position.off"))
        XCTAssertEqual(status.spoken, served("locationMap.nearby.nobody"), "la phrase reste à VoiceOver")
        XCTAssertTrue(ProfileActionsCopy.positionOffersShare(recipients: 0, isGhost: false))
    }

    func test_positionStatus_shared_showsTheCountAlone_saysHowManySeeMe_andLeadsToTheMapWithoutShare() {
        let status = ProfileActionsCopy.positionStatus(recipients: 3, isGhost: false, locale: Locale(identifier: "fr_FR"))
        XCTAssertEqual(status.systemImage, "eye")
        XCTAssertEqual(status.text, "3", "l'œil dit « visible par », le chiffre dit combien")
        XCTAssertEqual(status.spoken, String(format: served("locationMap.nearby.seenBy"), 3))
        XCTAssertFalse(ProfileActionsCopy.positionOffersShare(recipients: 3, isGhost: false))
    }

    func test_positionStatus_underTheGhost_isPaused_evenWhenShared_andNeverOffersToShare() {
        let paused = served("profile.actions.position.ghost")
        let alone = ProfileActionsCopy.positionStatus(recipients: 0, isGhost: true)
        XCTAssertEqual(alone.systemImage, "theatermasks")
        XCTAssertEqual(alone.text, paused)
        XCTAssertTrue(alone.spoken.contains(served("bloodLocation.ghost")), "VoiceOver dit pourquoi : le mode fantôme")
        XCTAssertEqual(ProfileActionsCopy.positionStatus(recipients: 2, isGhost: true), alone)
        XCTAssertFalse(ProfileActionsCopy.positionOffersShare(recipients: 0, isGhost: true))
    }

    /// #24049 — l'état de ma position est une icône et un mot derrière le titre, plus une phrase en sous-titre.
    func test_positionRow_showsItsStatusAsAGlyphAndAWord_andSpeaksTheSentence() throws {
        let face = try code("Meeshy/Features/Profile/Faces/ProfileActionsFace.swift")
        XCTAssertTrue(face.contains("ProfilePositionStatusTag(status: status)"))
        XCTAssertTrue(face.contains("titleAccessoryLabel: status.spoken"))
        XCTAssertFalse(face.contains("positionSubtitle"))
    }

    // MARK: - Le fantôme global

    func test_ghost_startsFromTheRememberedValue() {
        let memory = GhostMemory()
        memory.isGhost = true

        let model = LocationGhostModel(service: FakeGhostService(), store: memory)

        XCTAssertTrue(model.isGhost)
    }

    func test_ghost_appliesAtOnce_thenRemembersWhatTheServerSet() async {
        let service = FakeGhostService()
        let memory = GhostMemory()
        let model = LocationGhostModel(service: service, store: memory)

        let accepted = await model.toggle()

        XCTAssertTrue(accepted)
        XCTAssertEqual(service.asked, [true])
        XCTAssertTrue(model.isGhost)
        XCTAssertTrue(memory.isGhost, "la mémoire que l'enregistreur Sang lit dit le même fantôme")
        XCTAssertFalse(model.isBusy)
    }

    func test_ghost_aRefusalUndoesTheGesture_andLeavesTheMemoryUntouched() async {
        let service = FakeGhostService()
        service.answer = .failure(URLError(.notConnectedToInternet))
        let memory = GhostMemory()
        let model = LocationGhostModel(service: service, store: memory)

        let accepted = await model.toggle()

        XCTAssertFalse(accepted)
        XCTAssertFalse(model.isGhost)
        XCTAssertFalse(memory.isGhost)
    }

    func test_ghost_leaving_putsFalse_andForgetsTheGhost() async {
        let service = FakeGhostService()
        service.answer = .success(LocationGhostState(ghost: false))
        let memory = GhostMemory()
        memory.isGhost = true
        let model = LocationGhostModel(service: service, store: memory)

        let accepted = await model.toggle()

        XCTAssertTrue(accepted)
        XCTAssertEqual(service.asked, [false])
        XCTAssertFalse(model.isGhost)
        XCTAssertFalse(memory.isGhost)
    }

    // MARK: - Mes contenus

    func test_savedContentCounts_areTheServedOnes_eachOnItsDoor() {
        let stats = UserStats(starredMessagesCount: 48, bookmarksCount: 112, packsCount: 6)
        XCTAssertEqual(ProfileSavedContentRows.count(of: .starredMessages, in: stats), 48)
        XCTAssertEqual(ProfileSavedContentRows.count(of: .bookmarks, in: stats), 112)
        XCTAssertEqual(ProfileSavedContentRows.count(of: .myPacks, in: stats), 6)
        XCTAssertNil(ProfileSavedContentRows.count(of: .circles, in: stats))
    }

    func test_savedContentCounts_notServed_areAbsent_neverAnInventedZero() {
        XCTAssertNil(ProfileSavedContentRows.count(of: .starredMessages, in: UserStats()))
        XCTAssertNil(ProfileSavedContentRows.count(of: .bookmarks, in: nil))
    }

    func test_savedContentCount_isWrittenByTheLocale() {
        XCTAssertEqual(ProfileSavedContentRows.formatted(12_480, locale: Locale(identifier: "en_US")), "12,480")
    }

    // MARK: - Fait du kit, rejoué par les présentations des liens

    /// #20177 — Mon QR et Sans contact ne vivent plus qu'au billet de mon lien, posé en tête de la même face.
    func test_showSection_keepsTheScanner_byTheLinksPresentations_andNoSecondMap() throws {
        let face = try code("Meeshy/Features/Profile/Faces/ProfileActionsFace.swift")
        XCTAssertTrue(face.contains("presented = .scanner"), "Scanner ouvre le lecteur des liens")
        XCTAssertFalse(face.contains("presented = .card(.qr)"), "Mon QR est au billet de mon lien")
        XCTAssertFalse(face.contains("presented = .card(.contactless)"), "Sans contact est au billet de mon lien")
        XCTAssertTrue(face.contains("ProfileLinksPresentations("), "les mêmes présentations, jamais redessinées")
        // 2026-12-04 — « Ma carte » doublait « Ma position » (même carte de mes proches) : une seule entrée reste.
        XCTAssertFalse(face.contains("ProfileActionsCopy.myMap"), "la carte de mes proches s'ouvre par « Ma position »")
        XCTAssertEqual(face.components(separatedBy: "mapOpening = .sharing").count - 1, 1,
                       "une seule entrée vers la carte de mes proches sur la face Actions")
        XCTAssertFalse(face.contains("mapOpening = .people"),
                       "« Ma position » ouvre la feuille de partage avec la carte, jamais la carte seule (#21559)")
        let ticket = try code("Meeshy/Features/Profile/Faces/ProfileLinksFace.swift")
        XCTAssertTrue(ticket.contains("presented = .card(.qr)"))
        XCTAssertTrue(ticket.contains("presented = .card(.contactless)"))
    }

    func test_sharingSection_hasMyPosition_andTheGlobalGhost_asRowsOfTheKit() throws {
        let face = try code("Meeshy/Features/Profile/Faces/ProfileActionsFace.swift")
        XCTAssertTrue(face.contains("ProfileActionsCopy.positionTitle"))
        XCTAssertTrue(face.contains("accessory: .toggle(isOn: ghost.isGhost)"))
        XCTAssertTrue(face.contains("ProfileActionsCopy.ghostSubtitle"))
        XCTAssertFalse(face.contains("LocationMapCopy.nearbyOpen"), "la rangée sans état a laissé la place à « Ma position »")
    }

    func test_sharingSection_ghostLivesUnderMyPosition_inTheSameCard() throws {
        let face = try code("Meeshy/Features/Profile/Faces/ProfileActionsFace.swift")
        let position = try XCTUnwrap(face.range(of: "            positionRow\n"), "#20028 : « Ma position » ouvre sa carte")
        let ghost = try XCTUnwrap(face.range(of: "ProfileNoveltyReader(feature: .ghostMode"))
        let battery = try XCTUnwrap(face.range(of: "BatterySharingSettingsSection("))
        XCTAssertLessThan(position.lowerBound, ghost.lowerBound)
        XCTAssertLessThan(ghost.lowerBound, battery.lowerBound,
                          "#20028 : le fantôme masque ma position — il se range sous elle, pas après l'appel")
    }

    func test_savedContent_isMadeOfTheKit_neverTheOldChrome() throws {
        let rows = try code("Meeshy/Features/Profile/Views/ProfileSavedContentRows.swift")
        XCTAssertTrue(rows.contains("MeeshySectionHeader(title: Self.title)"), "l'en-tête K44")
        XCTAssertTrue(rows.contains("MeeshyToggleRow("), "une rangée K06 par contenu")
        XCTAssertFalse(rows.contains("ProfileSectionHeader("))
        XCTAssertFalse(rows.contains("ProfileNavigationRow("))
    }

    // MARK: - « Liens créés » : un aperçu sur ma fiche, la liste entière sur « Mes liens » (#21396)

    private func links(_ prefix: String, _ count: Int, active: Bool) -> [LinksFaceTicket] {
        (0..<count).map {
            LinksFaceTicket(id: "\(prefix)\($0)", family: .share, title: "T", code: "c", copyValue: "c",
                            figure: .clicks($0), isActive: active)
        }
    }

    func test_preview_onMyProfile_showsTheFirstThree_servingFirst_andCountsTheRest() {
        let preview = ProfileCreatedLinksPreview.cut(serving: links("s", 120, active: true),
                                                     stopped: links("p", 30, active: false),
                                                     limit: ProfileCreatedLinksPreview.profileLimit)
        XCTAssertEqual(preview.serving.map(\.id), ["s0", "s1", "s2"], "des centaines de liens ne repoussent plus les réglages")
        XCTAssertTrue(preview.stopped.isEmpty, "ceux qui servent passent d'abord")
        XCTAssertEqual(preview.total, 150)
        XCTAssertEqual(preview.hiddenCount, 147, "« Voir tous mes liens » dit combien attendent sur la page dédiée")
        XCTAssertEqual(preview.stoppedTotal, 30)
    }

    func test_preview_withFewServingLinks_fillsTheRoomWithStoppedOnes() {
        let preview = ProfileCreatedLinksPreview.cut(serving: links("s", 1, active: true),
                                                     stopped: links("p", 5, active: false), limit: 3)
        XCTAssertEqual(preview.serving.map(\.id), ["s0"])
        XCTAssertEqual(preview.stopped.map(\.id), ["p0", "p1"])
        XCTAssertEqual(preview.hiddenCount, 3)
    }

    func test_preview_withinTheLimit_hidesNothing_soNoDoorToTheDedicatedPage() {
        let preview = ProfileCreatedLinksPreview.cut(serving: links("s", 2, active: true),
                                                     stopped: links("p", 1, active: false), limit: 3)
        XCTAssertEqual(preview.serving.count + preview.stopped.count, 3)
        XCTAssertEqual(preview.hiddenCount, 0)
    }

    func test_preview_withoutLimit_onTheDedicatedPage_showsEveryLink() {
        let preview = ProfileCreatedLinksPreview.cut(serving: links("s", 200, active: true),
                                                     stopped: links("p", 40, active: false), limit: nil)
        XCTAssertEqual(preview.serving.count, 200)
        XCTAssertEqual(preview.stopped.count, 40)
        XCTAssertEqual(preview.hiddenCount, 0)
    }

    func test_myProfile_capsTheCreatedLinks_andTheirDoorLeadsToMyLinks() throws {
        let profile = try code("Meeshy/Features/Profile/Views/ProfileView.swift")
        XCTAssertTrue(profile.contains("createdLinksLimit: ProfileCreatedLinksPreview.profileLimit"),
                      "sur ma fiche, « Liens créés » n'est qu'un aperçu")
        let hub = try code("Meeshy/Features/Links/Views/LinksHubView.swift")
        XCTAssertFalse(hub.contains("createdLinksLimit"), "la page « Mes liens » montre tout")
        let sections = try code("Meeshy/Features/Profile/Faces/ProfileLinksFaceSections.swift")
        XCTAssertTrue(sections.contains("onOpen(.links)"), "« Voir tous mes liens » pousse la page dédiée")
        XCTAssertTrue(sections.contains("LazyVStack("), "la liste entière ne construit que ce qui se voit")
    }

    /// #21396 — « Montrer » passe avant « Liens créés » : le billet de mon lien, puis Montrer, puis mes liens créés.
    func test_showSection_comesBeforeTheCreatedLinks() throws {
        let profile = try code("Meeshy/Features/Profile/Views/ProfileView.swift")
        XCTAssertTrue(profile.contains("interlude: {"), "Montrer se glisse entre le billet et mes liens créés")
        XCTAssertTrue(profile.contains("ProfileShowSection("))
        let face = try code("Meeshy/Features/Profile/Faces/ProfileLinksFace.swift")
        let ticket = try XCTUnwrap(face.range(of: "profileTicket(profileLink"))
        let interlude = try XCTUnwrap(face.range(of: "interlude\n"))
        let created = try XCTUnwrap(face.range(of: "ProfileCreatedLinks("))
        XCTAssertLessThan(ticket.lowerBound, interlude.lowerBound)
        XCTAssertLessThan(interlude.lowerBound, created.lowerBound)
        let actions = try code("Meeshy/Features/Profile/Faces/ProfileActionsFace.swift")
        XCTAssertFalse(actions.contains("showSection.meeshyCascade"), "Montrer n'est plus en tête de la face Actions")
    }
}

/// La passe d'interface du profil (#25583, règles 3 et 4 de #21517) : une action n'a qu'un chemin visible, et ce qui
/// s'ouvre paraît depuis ce qui l'a ouvert.
@MainActor
final class ProfileOnceTests: XCTestCase {

    private func code(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    // MARK: - « Gérer mes adresses » (profil-04)

    func test_showsManageAddresses_whenTicketsAreDrawn_isFalse() {
        XCTAssertFalse(ProfileLinksHeaderRule.showsManageAddresses(phase: .ready, isEmpty: false))
        XCTAssertFalse(ProfileLinksHeaderRule.showsManageAddresses(phase: .loading, isEmpty: false))
        XCTAssertFalse(ProfileLinksHeaderRule.showsManageAddresses(phase: .failed, isEmpty: false),
                       "le cache se peint : ses billets mènent à la page")
    }

    func test_showsManageAddresses_whenNothingIsServed_andTheAddTicketShows_isFalse() {
        XCTAssertFalse(ProfileLinksHeaderRule.showsManageAddresses(phase: .ready, isEmpty: true),
                       "le billet « Ajouter » mène à la page")
    }

    func test_showsManageAddresses_whenFailedWithNothingToShow_isTrue() {
        XCTAssertTrue(ProfileLinksHeaderRule.showsManageAddresses(phase: .failed, isEmpty: true),
                      "seul « Réessayer » est montré : l'en-tête garde l'entrée vers la page (règle 8)")
        XCTAssertTrue(ProfileLinksHeaderRule.showsManageAddresses(phase: .loading, isEmpty: true),
                      "un squelette ne se touche pas")
    }

    func test_addressesRail_keepsManage_forVoiceOverAndTheKeyboard() throws {
        let rail = try code("Meeshy/Features/Profile/Faces/ProfileLinksFaceSections.swift")
        XCTAssertTrue(rail.contains("accessibilityAction(named: Text(ProfileLinksCopy.manageAddresses), onManage)"))
        XCTAssertTrue(rail.contains("ProfileLinksHeaderRule.showsManageAddresses(phase: store.phase"))
    }

    // MARK: - « + » créer un lien (profil-05)

    func test_showsCreateLink_whenReadyAndEmpty_isFalse_becauseTheFirstLinkBlockCarriesIt() {
        XCTAssertFalse(ProfileLinksHeaderRule.showsCreateLink(phase: .ready, isEmpty: true))
    }

    func test_showsCreateLink_whileLoadingOrFailedOrWithLinks_isTrue() {
        XCTAssertTrue(ProfileLinksHeaderRule.showsCreateLink(phase: .loading, isEmpty: true))
        XCTAssertTrue(ProfileLinksHeaderRule.showsCreateLink(phase: .failed, isEmpty: true))
        XCTAssertTrue(ProfileLinksHeaderRule.showsCreateLink(phase: .ready, isEmpty: false))
    }

    // MARK: - Le billet de mon lien (profil-03, profil-23)

    func test_profileTicket_hasNoQRAction_becauseThePlateIsTheQRGesture() throws {
        let face = try code("Meeshy/Features/Profile/Faces/ProfileLinksFace.swift")
        XCTAssertFalse(face.contains("title: ProfileLinksCopy.qr"), "la plaque QR du billet ouvre déjà la carte")
        XCTAssertTrue(face.contains("MeeshyActionGrid(columns: .fixed(3))"), "Copier · Envoyer · Sans contact")
        XCTAssertTrue(face.contains("accessibilityAction(named: Text(ProfileLinksCopy.enlargeQR))"),
                      "VoiceOver garde « Agrandir le QR »")
    }

    func test_cardZoomSourceID_differsByMode_andTheCardIsItsDestination() throws {
        XCTAssertNotEqual(ProfileCardZoom.sourceID(.qr), ProfileCardZoom.sourceID(.contactless))
        let face = try code("Meeshy/Features/Profile/Faces/ProfileLinksFace.swift")
        XCTAssertTrue(face.contains("zoomTransitionSource(id: ProfileCardZoom.sourceID(.qr), in: cardZoomSpace)"))
        XCTAssertTrue(face.contains("zoomTransitionSource(id: ProfileCardZoom.sourceID(.contactless), in: cardZoomSpace)"))
        XCTAssertTrue(face.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) ? nil"),
                      "pas de zoom sous « Réduire les animations »")
        let presentations = try code("Meeshy/Features/Profile/Links/ProfileLinksPresentations.swift")
        XCTAssertTrue(presentations.contains("zoomTransitionDestination(sourceID: ProfileCardZoom.sourceID(mode), in: cardZoomSpace)"))
    }

    // MARK: - Ma carte (profil-06, profil-07)

    func test_card_writesItsAddressOnce_asTheCaptionOfTheCode() throws {
        let card = try code("Meeshy/Features/Profile/Links/ProfileCardView.swift")
        XCTAssertTrue(card.contains("caption: link.displayText"), "l'adresse est la légende de la carte")
        XCTAssertFalse(card.contains("MeeshyNote(link.displayText"), "jamais redite dessous")
    }

    func test_showsShowMyQR_onlyAsTheWayOutOfTheUnavailableState() {
        XCTAssertTrue(ProfileCardOnce.showsShowMyQR(contactlessUnavailable: true))
        XCTAssertFalse(ProfileCardOnce.showsShowMyQR(contactlessUnavailable: false),
                       "l'onglet QR du segmenté le fait déjà")
    }

    func test_card_scansFromTheTopBarOnly() throws {
        let card = try code("Meeshy/Features/Profile/Links/ProfileCardView.swift")
        XCTAssertEqual(card.components(separatedBy: "ProfileLinksCopy.scan,").count - 1, 1,
                       "« Scanner » vit dans la barre du haut, à la même place dans les deux modes")
        XCTAssertFalse(card.contains("ProfileLinksCopy.orScan"))
    }

    // MARK: - Ma voix (profil-13)

    func test_voiceVisibilityBadge_atRest_isShown_inEditing_isHidden() {
        XCTAssertTrue(ProfileVoiceHeader.showsVisibilityBadge(isEditing: false))
        XCTAssertFalse(ProfileVoiceHeader.showsVisibilityBadge(isEditing: true),
                       "« Rendre mon échantillon public » dit déjà la visibilité")
    }

    // MARK: - « QR du code » (profil-24)

    func test_codeQR_appearsFromItsButton_asALegibleCard_withShareAsItsAction() throws {
        let ticket = try code("Meeshy/Features/Profile/Faces/ProfileCreatedLinkTicket.swift")
        XCTAssertTrue(ticket.contains("LinkQRSheet(presentation: presentation"), "le QR paraît en grand, « Partager » y vit")
        XCTAssertFalse(ticket.contains("ShareSheet(activityItems: [qr.image])"), "plus de feuille système sans QR montré")
        XCTAssertTrue(ticket.contains(".zoomTransitionSource(id: codeQRSourceID, in: codeQRZoomSpace)"))
        XCTAssertTrue(ticket.contains(".zoomTransitionDestination(sourceID: codeQRSourceID, in: codeQRZoomSpace)"))
        XCTAssertTrue(ticket.contains("accessibilityAction(named: Text(ProfileLinksCopy.codeQR))"), "VoiceOver garde l'action")
        XCTAssertTrue(ticket.contains("\"profile.links.codeQR.\\(ticket.id)\""))
    }

    // MARK: - L'échec d'enregistrement et d'envoi (profil-25)

    func test_uploadTransferState_followsTheUpload_andTheFailure() {
        XCTAssertNil(ProfileImageUploadLaw.transferState(isUploading: false, hasFailed: false), "au repos, rien sur l'image")
        XCTAssertEqual(ProfileImageUploadLaw.transferState(isUploading: true, hasFailed: false), .downloading(progress: nil))
        XCTAssertEqual(ProfileImageUploadLaw.transferState(isUploading: true, hasFailed: true), .downloading(progress: nil),
                       "une reprise en cours montre l'anneau, pas l'échec d'avant")
        XCTAssertEqual(ProfileImageUploadLaw.transferState(isUploading: false, hasFailed: true), .failed,
                       "l'échec offre « Réessayer », sur l'image")
    }

    /// #26812 — l'anneau paraît AU CHOIX, avant que l'image (iCloud, 48 Mpx) ne soit lue et ne parte.
    func test_uploadTransferState_showsTheRing_whileThePickedImageIsRead() {
        XCTAssertEqual(ProfileImageUploadLaw.transferState(isReading: true, isUploading: false, hasFailed: false),
                       .downloading(progress: nil))
        XCTAssertEqual(ProfileImageUploadLaw.transferState(isReading: true, isUploading: false, hasFailed: true),
                       .downloading(progress: nil), "une autre image choisie remplace l'échec d'avant")
    }

    func test_pickedImage_isMarkedBeforeItIsRead_andAnUnreadableOneSaysSo() throws {
        let persistence = try code("Meeshy/Features/Profile/Views/ProfileView+Persistence.swift")
        let load = try XCTUnwrap(persistence.components(separatedBy: "func loadImageForEditor(").dropFirst().first)
            .components(separatedBy: "\n    }").first ?? ""
        let marked = try XCTUnwrap(load.range(of: "readingImages[slot] = item"))
        let read = try XCTUnwrap(load.range(of: "EntityImageIntake.image(from: item)"))
        XCTAssertLessThan(marked.lowerBound, read.lowerBound)
        XCTAssertTrue(load.contains("showError(ProfileEditImageCopy.retouchFailed)"), "jamais d'échec muet")
    }

    func test_uploadFailure_isSaidOnce_onTheImage_andOffersToRetry() throws {
        let persistence = try code("Meeshy/Features/Profile/Views/ProfileView+Persistence.swift")
        XCTAssertFalse(persistence.contains("FeedbackToastManager.shared.showError(failure)"), "plus de toast en double")
        XCTAssertTrue(persistence.contains("failedUpload = ProfileFailedUpload(slot: slot, image: image)"))
        XCTAssertTrue(persistence.contains("upload(failedUpload.image, as: failedUpload.slot)"), "« Réessayer » renvoie la même image")
        let profile = try code("Meeshy/Features/Profile/Views/ProfileView.swift")
        XCTAssertTrue(profile.contains("MeeshyMediaTransferControl(state: state, isPlayable: false"), "le contrôle de transfert du kit")
        XCTAssertFalse(profile.contains("Color.black.opacity(0.4)"), "plus de voile posé à la main")
        XCTAssertFalse(profile.contains("ProgressView("), "plus d'indicateur redessiné")
        XCTAssertTrue(profile.contains("ProfileUploadFailureNote(slot: .banner)"))
        XCTAssertTrue(profile.contains("ProfileUploadFailureNote(slot: .avatar)"))
        let cancel = try XCTUnwrap(profile.components(separatedBy: "private func cancelEditing() {").dropFirst().first)
            .components(separatedBy: "\n    }").first ?? ""
        XCTAssertTrue(cancel.contains("failedUpload = nil"),
                      "annuler l'édition rend l'image retenue pour la reprise : rien ne part, rien ne reste en mémoire")
    }

    func test_saveFailure_sitsUnderTheModeHeader_andNeverFadesOnItsOwn() throws {
        let profile = try code("Meeshy/Features/Profile/Views/ProfileView.swift")
        XCTAssertFalse(profile.contains("errorBanner"), "plus de capsule rouge en bas de l'écran")
        XCTAssertFalse(profile.contains("cancellableSleep(for: .seconds(3))"), "la note ne disparaît pas seule")
        XCTAssertTrue(profile.contains("ProfileSaveFailureNote(message: errorMessage, onClose: { showError(nil) })"),
                      "« Fermer » est sa sortie, « Enregistrer » juste au-dessus la relance")
        let header = try XCTUnwrap(profile.range(of: "MeeshyModeHeader("))
        let note = try XCTUnwrap(profile.range(of: "ProfileSaveFailureNote("))
        XCTAssertLessThan(header.lowerBound, note.lowerBound, "la note se pose sous le cadre d'édition")
        let controls = try code("Meeshy/Features/Profile/Views/ProfileEditImageControls.swift")
        XCTAssertTrue(controls.contains("MeeshyNote(message, form: .band, kind: .warn"))
    }

    // MARK: - La bande hors ligne de l'édition (profil-26)

    func test_editOfflineBand_isTheKitGlass_andHonoursReducedMotion() throws {
        let band = try code("Meeshy/Features/Profile/Views/ProfileEditSettings.swift")
        XCTAssertFalse(band.contains(".regularMaterial"), "plus de verre redessiné à la main")
        XCTAssertTrue(band.contains(".meeshyGlass(in: RoundedRectangle(cornerRadius: CGFloat(MeeshyNoteRecipe.bandRadius)"))
        XCTAssertFalse(band.contains(".transition(.move(edge: .bottom)"), "la glissade brute ignorait « Réduire les animations »")
        XCTAssertTrue(band.contains(".meeshyTransition(.move(edge: .bottom).combined(with: .opacity))"))
    }

    // MARK: - Le décor (profil-27)

    func test_decorFailure_sitsUnderTheTouchedSide_withTheK26Rise() throws {
        let decor = try code("Meeshy/Features/Profile/Views/ProfileDecorSheet.swift")
        XCTAssertFalse(decor.contains("MeeshyAnimation.springFast"), "l'ancienne table cède à K26")
        XCTAssertTrue(decor.contains(".meeshyMotion(.rise, value: model.failedSide)"))
        for side in ["avatarRing", "banner", "bannerFrame"] {
            XCTAssertTrue(decor.contains("failure(.\(side))"), "\(side) : l'échec se dit sous sa section")
        }
        XCTAssertTrue(decor.contains("adaptiveOnChange(of: model.failedSide)"), "l'annonce VoiceOver suit le côté")
        XCTAssertFalse(decor.contains("foregroundStyle(MeeshyColors.error)"), "plus de texte d'échec au pied de la feuille")
    }

    // MARK: - Les filtres de publications (profil-28, profil-29)

    func test_publicationFilters_toggleWithTheDiscreetK26Rise() throws {
        for path in ["Meeshy/Features/Profile/Views/ProfileOtherPublicationsGrid.swift",
                     "Meeshy/Features/Profile/Views/ProfileUserPostsList.swift"] {
            let source = try code(path)
            XCTAssertFalse(source.contains("MeeshyAnimation.springFast"), "\(path) : plus de ressort redéclaré au site")
            XCTAssertTrue(source.contains("meeshyWithMotion(.rise, reduceMotion: reduceMotion)"), path)
        }
    }

    // MARK: - « sans compte » (profil-34)

    func test_noAccountMention_isTheKitBadge() throws {
        let sheet = try code("Meeshy/Features/Profile/Views/ParticipantProfileSheet.swift")
        XCTAssertTrue(sheet.contains("leading: .systemImage(\"theatermasks\"), tint: .purple, size: .s22)"))
        XCTAssertFalse(sheet.contains("Capsule().fill(Color.purple"), "plus de capsule redessinée")
        XCTAssertTrue(sheet.contains("participant-profile-no-account"))
    }

    // MARK: - Le héros de ma position (manque de la contre-analyse)

    func test_positionHero_isMyMap_neverTheTitleOfTheRowBelow() throws {
        let face = try code("Meeshy/Features/Profile/Faces/ProfileActionsFace.swift")
        XCTAssertTrue(face.contains("ProfileWhereHero(title: ProfileActionsCopy.positionMapTitle"))
        XCTAssertFalse(face.contains("ProfileWhereHero(title: ProfileActionsCopy.positionTitle"),
                       "« Ma position » s'écrivait deux fois l'une sur l'autre")
        XCTAssertNotEqual(ProfileActionsCopy.positionMapTitle, ProfileActionsCopy.positionTitle)
    }
}
