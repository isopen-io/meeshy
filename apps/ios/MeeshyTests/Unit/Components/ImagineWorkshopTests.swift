import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **L'atelier « Imagine » (#8692)** — ses sections et leurs facettes
/// (#25966), ce que ses réglages offrent (un réglage n'existe que s'il change
/// la carte), et ses mots, dans les sept langues du catalogue.
@MainActor
final class ImagineWorkshopTests: XCTestCase {

    // MARK: - Sections et facettes

    private static var fullFacts: ImagerFacts {
        var facts = ImagerFacts()
        facts.visuals = 2
        facts.audio = 1
        facts.languages = 2
        facts.quote = true
        return facts
    }

    func test_sections_comeInTheOrderOfTheContract() {
        var facts = Self.fullFacts
        facts.link = true
        XCTAssertEqual(ImagerSectionOffer.offered(for: facts).map(\.section), [.style, .content, .media, .link, .format])
    }

    func test_sections_mediaAndLanguageOnlyWhenTheContentHasThem() {
        let offers = ImagerSectionOffer.offered(for: ImagerFacts())
        XCTAssertFalse(offers.map(\.section).contains(.media))
        XCTAssertFalse(offers.flatMap(\.facets).contains(.language))
        let full = ImagerSectionOffer.offered(for: Self.fullFacts)
        XCTAssertTrue(full.map(\.section).contains(.media))
        XCTAssertTrue(full.flatMap(\.facets).contains(.language))
    }

    func test_touchingAPart_opensTheFacetThatSetsIt() {
        var facts = Self.fullFacts
        facts.header = true
        XCTAssertEqual(ImagerFacet.touched(ImagerTouch(.header), facts: facts), .header)
        XCTAssertEqual(ImagerFacet.touched(ImagerTouch(.media), facts: facts).section, .media)
        XCTAssertEqual(ImagerFacet.touched(ImagerTouch(.transcript), facts: facts), .sound, "la transcription se règle avec le son")
        XCTAssertEqual(ImagerFacet.touched(ImagerTouch(.background), facts: facts), .palette)
        XCTAssertEqual(ImagerFacet.touched(ImagerTouch(.link), facts: facts), .connector)
    }

    // MARK: - Ce que les panneaux offrent

    func test_frame_theHeaderOrientationExistsOnlyWithAHeader() {
        XCTAssertTrue(MessageCardTrayOffer.headerOrientations(.initial, hasTitle: true).isEmpty)
        var dated = MessageCardFormat.initial
        dated.showDate = true
        XCTAssertEqual(MessageCardTrayOffer.headerOrientations(dated, hasTitle: false), MessageCardHeaderOrientation.allCases)
        var titled = MessageCardFormat.initial
        titled.showConversationTitle = true
        XCTAssertTrue(MessageCardTrayOffer.headerOrientations(titled, hasTitle: false).isEmpty, "un titre absent n'est pas un en-tête")
        XCTAssertFalse(MessageCardTrayOffer.headerOrientations(titled, hasTitle: true).isEmpty)
    }

    func test_frame_theNamesPlacementExistsOnlyWithANameLine() {
        var bare = MessageCardFormat.initial
        bare.replyIdentity = .hidden
        XCTAssertFalse(MessageCardTrayOffer.placements(bare).isEmpty, "le nom de la citation reste")
        bare.quotedIdentity = .hidden
        XCTAssertTrue(MessageCardTrayOffer.placements(bare).isEmpty)
        bare.showTimes = true
        XCTAssertEqual(MessageCardTrayOffer.placements(bare), [.above, .after])
    }

    func test_media_layoutsFollowThePictures_stylesFollowTheSound() {
        XCTAssertTrue(MessageCardTrayOffer.mediaLayouts([]).isEmpty)
        XCTAssertEqual(MessageCardTrayOffer.mediaLayouts([.audio]), [.above, .below, .backdrop], "un lecteur n'a pas de côté")
        XCTAssertEqual(MessageCardTrayOffer.mediaLayouts([.image]), [.above, .below, .left, .right, .backdrop])
        XCTAssertEqual(MessageCardTrayOffer.audioStyles([.audio]), MessageCardAudioStyle.allCases)
        XCTAssertTrue(MessageCardTrayOffer.audioStyles([.image]).isEmpty)
    }

    // MARK: - Plusieurs visuels (#9235)

    private static let photos = [
        MessageCardMedia(id: "p1", kind: .image), MessageCardMedia(id: "v1", kind: .video), MessageCardMedia(id: "p2", kind: .image),
    ]

    func test_media_arrangementsExistFromTwoVisuals_andNeverOnABackdrop() {
        XCTAssertTrue(MessageCardTrayOffer.arrangements(.initial, kinds: [.image, .audio]).isEmpty, "une seule image n'a rien à agencer")
        XCTAssertEqual(MessageCardTrayOffer.arrangements(.initial, kinds: [.image, .video]), [.single, .mosaic, .wave, .hero, .sine])
        var backdrop = MessageCardFormat.initial
        backdrop.disposition.mediaLayout = .backdrop
        XCTAssertTrue(MessageCardTrayOffer.arrangements(backdrop, kinds: [.image, .video]).isEmpty)
    }

    func test_media_theShownVisualIsChosenForOneOrABackdrop_notForAGrid() {
        func card(_ media: [MessageCardMedia], _ arrangement: MessageCardMediaArrangement, _ layout: MessageCardMediaLayout) -> ImagerCard {
            var disposition = MessageCardFormat.initial.disposition
            disposition.mediaArrangement = arrangement
            disposition.mediaLayout = layout
            let subject = MessageCardSubject(quoted: nil, reply: MessageCardPart(author: "Awa", text: "Bonjour"), sentAt: Date(),
                                             media: media.map { MessageCardSubjectMedia(media: $0, fileURL: $0.id) })
            return ImagerCard(subject, choices: .untouched, disposition: disposition, linkImage: false, backdrop: false)
        }
        let one = card(Self.photos, .single, .above)
        XCTAssertTrue(one.isExclusive)
        XCTAssertEqual(one.visuals.map(\.id), ["p1", "v1", "p2"])
        XCTAssertFalse(card(Self.photos, .wave, .above).isExclusive)
        let behind = card(Self.photos, .wave, .backdrop)
        XCTAssertTrue(behind.isExclusive, "le fond n'en montre qu'un : on le choisit")
        XCTAssertEqual(behind.visuals.count, 3)
        var facts = ImagerFacts()
        facts.visuals = 1
        XCTAssertFalse(ImagerFacet.pick.isOffered(for: facts), "un visuel seul ne se choisit pas")
    }

    func test_media_theMediaAuthorIsOfferedOffTheBackdrop_whenSomeoneIsKnown() {
        XCTAssertTrue(MessageCardTrayOffer.offersMediaAuthor(.initial, hasMediaAuthors: true))
        XCTAssertFalse(MessageCardTrayOffer.offersMediaAuthor(.initial, hasMediaAuthors: false))
        var backdrop = MessageCardFormat.initial
        backdrop.disposition.mediaLayout = .backdrop
        XCTAssertFalse(MessageCardTrayOffer.offersMediaAuthor(backdrop, hasMediaAuthors: true))
    }

    func test_media_postArrangementsSpeakTheComposersWords() {
        XCTAssertEqual(MessageCardExportText.arrangementLabel(.wave), ComposerMosaicChoice.label(.wave))
        XCTAssertEqual(MessageCardExportSymbols.arrangement(.hero), ComposerMosaicChoice.symbol(.hero))
    }

    // MARK: - Un vocal (#8979)

    private static let transcript = MessageCardTranscript(text: "Bonjour à tous. On se voit demain.")
    private static func voice(_ duration: Double?, transcript: MessageCardTranscript? = ImagineWorkshopTests.transcript, samples: [Double] = []) -> MessageCardMedia {
        MessageCardMedia(id: "a1", kind: .audio, duration: duration, samples: samples, transcript: transcript)
    }

    func test_media_theTranscriptAndTheTimerAreOfferedOnlyForASound_theFontOnlyForAShownTranscript() {
        let spoken = [Self.voice(30)]
        XCTAssertTrue(MessageCardTrayOffer.offersTranscript(spoken))
        XCTAssertTrue(MessageCardTrayOffer.offersTimer(spoken))
        XCTAssertEqual(MessageCardTrayOffer.transcriptTypefaces(.initial, media: spoken), MessageCardTypefaceID.allCases,
                       "la police de la transcription reprend le catalogue de l'onglet « Police »")
        var hidden = MessageCardFormat.initial
        hidden.disposition.showsTranscript = false
        XCTAssertTrue(MessageCardTrayOffer.transcriptTypefaces(hidden, media: spoken).isEmpty)

        let silent = [Self.voice(30, transcript: nil)]
        XCTAssertFalse(MessageCardTrayOffer.offersTranscript(silent), "un son sans transcription n'a rien à montrer")
        XCTAssertTrue(MessageCardTrayOffer.transcriptTypefaces(.initial, media: silent).isEmpty)
        XCTAssertFalse(MessageCardTrayOffer.offersTimer([MessageCardMedia(id: "p", kind: .image)]))
    }

    // MARK: - L'extrait (#26087)

    private static func offer(_ output: MessageCardOutput, _ media: [MessageCardMedia], length: ImagerClipLength = .default,
                              choice: ImagerClipChoice = ImagerClipChoice()) -> ImagerClipOffer {
        .of(output: output, media: media, length: length, choice: choice)
    }

    func test_clip_everythingByDefault_andAllComesFirst() {
        let sound = Self.offer(.video, [Self.voice(240)])
        XCTAssertEqual(sound.window, ImagerClipWindow(start: 0, duration: 240), "aucun plafond : le son part en entier")
        XCTAssertEqual(sound.length, .all)
        XCTAssertEqual(sound.lengths, [.all, .s5, .s15, .s30, .s60, .q1, .q2, .q3])
        let film = Self.offer(.video, [MessageCardMedia(id: "v", kind: .video, duration: 40)])
        XCTAssertEqual(film.window, ImagerClipWindow(start: 0, duration: 40))
        XCTAssertEqual(film.lengths, [.all, .s5, .s15, .s30])
        XCTAssertTrue(Self.offer(.image, [Self.voice(55)]).isEmpty, "une image n'a pas de durée")
    }

    func test_clip_aGIFStaysASixSecondLoop() {
        let long = Self.offer(.gif, [MessageCardMedia(id: "v", kind: .video, duration: 40)])
        XCTAssertEqual(long.window, ImagerClipWindow(start: 0, duration: 6))
        XCTAssertEqual(long.lengths, [.s3, .s6])
        XCTAssertEqual(long.length, .s6, "« Tout », enregistré d'une vidéo, se lit 6 s sur un GIF")
    }

    func test_clip_aLongMediaSaysWhatEachPartLasts() {
        let long = Self.offer(.video, [Self.voice(240)])
        XCTAssertEqual(long.label(.q2), ImagerLengthLabel.label(for: ImagerLengthChoice(quarter: .two, duration: 120)))
        XCTAssertEqual(long.label(.all), MessageCardExportText.clipLabel(.all))
    }

    func test_clip_theStripShowsTheWaveOfASound_andARulerForAVideo() {
        XCTAssertEqual(Self.offer(.video, [Self.voice(55)]).levels(12).count, 12)
        let film = Self.offer(.video, [MessageCardMedia(id: "v", kind: .video, duration: 40)])
        XCTAssertEqual(Set(film.levels(8)).count, 1, "une vidéo montre une règle, pas une onde inventée")
    }

    func test_clip_aSoundLeadsOverAChosenVideoBackdrop() {
        let behind = MessageCardMedia(id: MessageCardBackdrop.mediaID, kind: .video, duration: 8)
        let offer = Self.offer(.video, [behind, Self.voice(90)])
        XCTAssertEqual(offer.total, 90, "le fond boucle, le son donne la durée")
        XCTAssertEqual(offer.sound?.id, "a1")
    }

    func test_clipChoice_slidingKeepsTheLitLength_pullingAnEdgePutsItOut() {
        var choice = ImagerClipChoice()
        choice.slide(to: ImagerClipWindow(start: 12, duration: 15))
        XCTAssertEqual(choice.start, 12)
        XCTAssertNil(choice.passage)
        XCTAssertEqual(Self.offer(.video, [Self.voice(55)], length: .s15, choice: choice).length, .s15)

        choice.trim(to: ImagerClipWindow(start: 12, duration: 9))
        let pulled = Self.offer(.video, [Self.voice(55)], length: .s15, choice: choice)
        XCTAssertNil(pulled.length)
        XCTAssertEqual(pulled.window, ImagerClipWindow(start: 12, duration: 9))

        choice.pickLength(from: pulled.window)
        XCTAssertEqual(Self.offer(.video, [Self.voice(55)], length: .s30, choice: choice).window, ImagerClipWindow(start: 12, duration: 30))
    }

    func test_clipGrip_theFingerTakesTheNearestEdge_elseTheWindow() {
        let window = ImagerClipWindow(start: 10, duration: 20)
        XCTAssertEqual(ImagerClipGrip.held(at: 48, width: 300, window: window, total: 60), .handle(.start))
        XCTAssertEqual(ImagerClipGrip.held(at: 155, width: 300, window: window, total: 60), .handle(.end))
        XCTAssertEqual(ImagerClipGrip.held(at: 100, width: 300, window: window, total: 60), .window)
    }

    func test_clipGrip_edgesAndWindowStayInsideTheMedia_andKeepOneSecond() {
        let law = ImagerClipLaw(isGIF: false, total: 60)
        let window = ImagerClipWindow(start: 10, duration: 20)
        XCTAssertEqual(ImagerClipGrip.handle(.start).moved(window, by: 40, law: law), ImagerClipWindow(start: 29, duration: 1))
        XCTAssertEqual(ImagerClipGrip.handle(.end).moved(window, by: 90, law: law), ImagerClipWindow(start: 10, duration: 50))
        XCTAssertEqual(ImagerClipGrip.window.moved(window, by: 90, law: law), ImagerClipWindow(start: 40, duration: 20))
        XCTAssertEqual(ImagerClipGrip.window.moved(window, by: -90, law: law), ImagerClipWindow(start: 0, duration: 20))
    }

    // MARK: - L'export annulé se tait (#26087)

    func test_motion_theOtherButtonCancels_whileAnExportRuns() {
        XCTAssertTrue(MessageCardExportSheet.cancels(.share, running: 0.2, launchedTo: .gallery))
        XCTAssertFalse(MessageCardExportSheet.cancels(.gallery, running: 0.2, launchedTo: .gallery))
        XCTAssertFalse(MessageCardExportSheet.cancels(.share, running: nil, launchedTo: .gallery))
    }

    func test_motion_exactlyOneButtonCancels_whicheverLaunchedIt() {
        let all: [MessageCardExportSheet.Destination] = [.gallery, .share, .send]
        for launched in all {
            let cancellers = all.filter { MessageCardExportSheet.cancels($0, running: 0.2, launchedTo: launched) }
            XCTAssertEqual(cancellers.count, 1, "\(launched)")
            XCTAssertFalse(cancellers.contains(launched), "\(launched)")
        }
    }

    func test_motion_aCancelledRunNeverMovesTheNextOne() {
        let motion = MessageCardMotionProgress()
        _ = motion.begin(for: .gallery)
        let cancelled = motion.run
        motion.advance(to: 0.4, run: cancelled)
        XCTAssertEqual(motion.value, 0.4)

        motion.end()
        motion.advance(to: 0.5, run: cancelled)
        XCTAssertNil(motion.value, "un avancement en retard ne ressuscite rien")

        _ = motion.begin(for: .share)
        motion.advance(to: 0.9, run: cancelled)
        XCTAssertEqual(motion.value, 0)
        XCTAssertFalse(motion.isRunning(cancelled))
    }

    // MARK: - Chaque piste garde son onde (#8979)

    private static func sound(_ id: String, url: String, duration: Double? = nil) -> MessageCardSubjectMedia {
        MessageCardSubjectMedia(media: MessageCardMedia(id: id, kind: .audio, duration: duration), fileURL: url)
    }

    func test_loadedMedia_eachSoundKeepsTheWaveAndTheDurationOfItsOwnTrack() {
        let loaded = MessageCardLoadedMedia(pictures: .none, sounds: [
            "https://x/fr.m4a": MessageCardLoadedSound(samples: [0.2, 0.4], duration: 12, file: nil),
            "https://x/en.m4a": MessageCardLoadedSound(samples: [1, 0.5, 0.25], duration: 9, file: URL(fileURLWithPath: "/tmp/en.m4a")),
        ])
        let english = [Self.sound("a1", url: "https://x/en.m4a")]
        XCTAssertEqual(loaded.media(of: english).first?.samples, [1, 0.5, 0.25])
        XCTAssertEqual(loaded.media(of: english).first?.duration, 9, "la durée lue dans le fichier, quand le message ne la disait pas")
        XCTAssertEqual(loaded.soundFile(of: english), URL(fileURLWithPath: "/tmp/en.m4a"))
        XCTAssertEqual(loaded.media(of: [Self.sound("a1", url: "https://x/fr.m4a", duration: 14)]).first?.duration, 14, "la durée du message prime")
        let spanish = [Self.sound("a1", url: "https://x/es.m4a")]
        XCTAssertEqual(loaded.missing(spanish).map(\.fileURL), ["https://x/es.m4a"], "une autre piste se charge à son tour")
        XCTAssertTrue(loaded.missing(english).isEmpty)
    }

    /// « Réessayer » relit un son dont le fichier n'est pas arrivé (revue #8979).
    func test_loadedMedia_aSoundThatFailedIsLoadedAgain() {
        let failed = MessageCardLoadedMedia(pictures: .none, sounds: [
            "https://x/fr.m4a": MessageCardLoadedSound(samples: [], duration: nil, file: nil),
        ])
        XCTAssertEqual(failed.missing([Self.sound("a1", url: "https://x/fr.m4a")]).map(\.fileURL), ["https://x/fr.m4a"])
    }

    /// En VIDÉO, un son qui n'a pas pu se lire est un ÉCHEC — l'atelier le dit
    /// et offre de réessayer ; une image n'en a pas besoin. Un son encore en
    /// chemin retient la vidéo, sans avis (revue #8979).
    func test_loadedMedia_aSilentSoundFailsTheVideo_neverTheImage() {
        let items = [Self.sound("a1", url: "https://x/fr.m4a")]
        let failed = MessageCardLoadedMedia(pictures: .none, sounds: ["https://x/fr.m4a": MessageCardLoadedSound(samples: [], duration: nil, file: nil)])
        XCTAssertEqual(failed.failures(of: items, output: .video), ["a1"])
        XCTAssertEqual(failed.failures(of: items, output: .image), [])
        XCTAssertFalse(failed.hearsThePaintedSound(of: items), "jamais une « Animation enregistrée » muette")
        let loading = MessageCardLoadedMedia.empty
        XCTAssertEqual(loading.failures(of: items, output: .video), [], "un son en chemin n'est pas un échec")
        XCTAssertFalse(loading.hearsThePaintedSound(of: items))
        let heard = MessageCardLoadedMedia(pictures: .none, sounds: ["https://x/fr.m4a": MessageCardLoadedSound(samples: [], duration: 9, file: URL(fileURLWithPath: "/tmp/fr.m4a"))])
        XCTAssertTrue(heard.hearsThePaintedSound(of: items))
        XCTAssertTrue(MessageCardLoadedMedia.empty.hearsThePaintedSound(of: [MessageCardSubjectMedia(media: MessageCardMedia(id: "p", kind: .image), fileURL: "https://x/p")]))
    }

    /// La vidéo fait entendre le son PEINT — le premier —, jamais un autre qui serait arrivé, lui (revue #8979).
    func test_loadedMedia_theVideoHearsThePaintedSound_orNothing() {
        let loaded = MessageCardLoadedMedia(pictures: .none, sounds: [
            "https://x/a.m4a": MessageCardLoadedSound(samples: [], duration: nil, file: nil),
            "https://x/b.m4a": MessageCardLoadedSound(samples: [], duration: 9, file: URL(fileURLWithPath: "/tmp/b.m4a")),
        ])
        let items = [Self.sound("a", url: "https://x/a.m4a"), Self.sound("b", url: "https://x/b.m4a")]
        XCTAssertNil(loaded.soundFile(of: items), "la transcription du premier son au-dessus de la voix du second : jamais")
    }

    func test_output_aVideoOffersGifAndVideo_aSoundOnlyVideo() {
        XCTAssertEqual(MessageCardOutput.offered(for: [.video]), [.image, .gif, .video])
        XCTAssertEqual(MessageCardOutput.offered(for: [.audio]), [.image, .video])
        XCTAssertEqual(MessageCardOutput.offered(for: [.image]), [.image])
    }

    // MARK: - Les mots, dans les sept langues

    private static let languages = ["fr", "en", "es", "pt-BR", "de", "it", "ar"]

    private static func catalog() throws -> [String: [String: Any]] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Components
            .deletingLastPathComponent()   // Unit
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // ios
            .appendingPathComponent("Meeshy/Localizable.xcstrings")
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
        return try XCTUnwrap(root?["strings"] as? [String: [String: Any]])
    }

    private static func value(_ entry: [String: Any]?, _ language: String) -> String? {
        let localizations = entry?["localizations"] as? [String: Any]
        let unit = (localizations?[language] as? [String: Any])?["stringUnit"] as? [String: Any]
        return unit?["value"] as? String
    }

    // MARK: - Un média qui ne se charge pas le DIT (#8901)

    private static func item(_ id: String, _ kind: MessageCardMediaKind) -> MessageCardSubjectMedia {
        MessageCardSubjectMedia(media: MessageCardMedia(id: id, kind: kind), fileURL: "https://x/\(id)")
    }

    func test_media_aVisualWithoutPixelsIsNamedFailed_aSoundNever() {
        let items = [Self.item("photo", .image), Self.item("clip", .video), Self.item("voice", .audio), Self.item("ok", .image)]
        XCTAssertEqual(MessageCardLoadedMedia.failures(of: items, painted: ["ok"]), ["photo", "clip"])
        XCTAssertEqual(MessageCardLoadedMedia.failures(of: items, painted: ["photo", "clip", "ok"]), [])
    }

    func test_media_theFailureSaysHowManyPiecesAreMissing() {
        XCTAssertNil(MessageCardExportText.mediaFailure(count: 0))
        let one = MessageCardExportText.mediaFailure(count: 1)
        let three = MessageCardExportText.mediaFailure(count: 3)
        XCTAssertFalse((one ?? "").isEmpty)
        XCTAssertTrue(three?.contains("3") == true, three ?? "nil")
        XCTAssertNotEqual(one, three)
    }

    /// UN titre et UN bouton, ceux des menus, pour l'atelier d'une carte et la
    /// vue Imager d'une œuvre, sur iOS comme sur Android (#14348, #14346) : la
    /// vue porte le mot du menu, « Imager », et enregistre par le verbe des
    /// menus d'export, « Enregistrer » — dans chacune des sept langues.
    func test_catalog_theWorkshopIsTitledByTheMenuWord_andSavesWithTheExportVerb() throws {
        let strings = try Self.catalog()
        XCTAssertEqual(Self.value(strings["export.card.title"], "fr"), "Imager")
        XCTAssertEqual(Self.value(strings["export.card.save"], "fr"), "Enregistrer")
        for language in Self.languages {
            XCTAssertEqual(Self.value(strings["export.card.title"], language),
                           Self.value(strings["message.menu.export"], language), "titre [\(language)]")
            XCTAssertEqual(Self.value(strings["export.card.save"], language),
                           Self.value(strings["feed.post.save"], language), "bouton [\(language)]")
        }
    }

    func test_theWorkshopAndTheImagerView_neverFallBackToTheOldWords() throws {
        for file in ["Meeshy/Features/Export/MessageCardExportSheet.swift",
                     "Meeshy/Features/Export/MessageCardExportSheet+Output.swift"] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(file))
            XCTAssertFalse(source.contains("\"Imagine\")"), "\(file) : le titre est « Imager »")
            XCTAssertFalse(source.contains("\"Sauvegarder\")"), "\(file) : le bouton est « Enregistrer »")
        }
    }

    func test_catalog_everyImagineWordSpeaksTheSevenLanguages() throws {
        let strings = try Self.catalog()
        var keys = ["message.menu.export", "export.card.title", "message.action.create",
                    "export.card.tab.format", "export.card.part.media",
                    "export.card.option.times", "export.card.option.handles", "export.card.output.label",
                    "export.card.option.forwarder", "export.card.forwarded_by",
                    "export.card.tabs.label", "export.card.backdrop.loading", "export.card.gallery.suggestions",
                    "export.announce.galleryMotion", "export.announce.sharedMotion",
                    "export.announce.motionFailed", "export.card.names.above", "export.card.names.after",
                    "export.card.media.failed.one", "export.card.media.failed.other", "export.card.media.retry",
                    "export.card.media.transcript", "export.card.media.timer", "export.card.media.transcriptFont",
                    "export.card.clip.label", "export.card.excerpt.label", "export.card.excerpt.hint",
                    "export.card.part.transcript", "export.card.hint.pinch", "export.card.scale.hint",
                    "export.card.truncated.media",
                    // #9686 — les compositions d'un commentaire de post.
                    "export.compose.postAndComment", "export.compose.commentAlone", "export.compose.threadToHere",
                    "export.compose.postRootAndReply", "export.compose.chosenReplies", "export.compose.post",
                    "export.compose.thread", "export.compose.folded",
                    // #11783 — le média de tête choisi, l'audience qui retient le support.
                    "export.compose.withheld", "export.compose.head", "export.compose.head.image",
                    "export.compose.head.video", "export.compose.head.audio"]
        keys += ["3", "5", "6", "15", "30", "60", "all", "start", "end", "listen", "pause"].map { "export.card.clip.\($0)" }
        keys += MessageCardAspect.allCases.map { "export.card.aspect.\($0.rawValue)" }
        keys += MessageCardHeaderOrientation.allCases.map { "export.card.header.\($0.rawValue)" }
        keys += MessageCardTilt.allCases.map { "export.card.tilt.\($0.rawValue)" }
        keys += MessageCardMediaLayout.allCases.map { "export.card.media.\($0.rawValue)" }
        keys += ["export.card.media.mosaic", "export.card.media.single", "export.card.media.featured", "export.card.media.author"]
        keys += ["composer.mosaic.wave", "composer.mosaic.hero", "composer.mosaic.sine"]
        keys += MessageCardAudioStyle.allCases.map { "export.card.audio.\($0.rawValue)" }
        keys += ImagerIdentity.allCases.filter { $0 != .anonymous }.map { "export.card.identity.\($0.rawValue)" } + ["export.card.anonymous"]
        keys += ImagerKindBadge.allCases.map { "export.card.badge.\($0.rawValue)" }
        keys += ["export.card.kind.comment", "export.card.motion.cancel"]
        keys += MessageCardOutput.allCases.map { "export.card.output.\($0.rawValue)" }
        for key in keys {
            for language in Self.languages {
                let value = Self.value(strings[key], language)
                XCTAssertFalse((value ?? "").trimmingCharacters(in: .whitespaces).isEmpty, "\(key) [\(language)]")
            }
        }
    }

    // MARK: - « Post en tête » se VOIT sans défiler (#11477, recette 2026-10-21)

    /// Pour une réponse, les trois modes remplissaient la rangée et la bascule
    /// « Post en tête » finissait coupée au bord (« ✓ Pos… ») : le choix
    /// d'afficher le post existait sans se voir. Elle se pose hors du défilement
    /// des modes, à leur suite ; les modes, eux, défilent.
    func test_compositionBar_aReplyPinsThePostToggle_besideTheScrollingModes() {
        let modes: [PostCommentCardMode] = [.threadToHere, .postRootAndReply, .chosenReplies]
        let layout = MessageCardCompositionBar.layout(modes: modes, offersPostToggle: true)
        XCTAssertEqual(layout.scrollingModes, modes)
        XCTAssertTrue(layout.pinsPostToggle)
    }

    func test_compositionBar_aFirstLevelComment_showsItsTwoModes_withoutAPinnedToggle() {
        let layout = MessageCardCompositionBar.layout(modes: [.postAndComment, .commentAlone], offersPostToggle: false)
        XCTAssertEqual(layout.scrollingModes, [.postAndComment, .commentAlone])
        XCTAssertFalse(layout.pinsPostToggle)
    }

    func test_compositionBar_aSingleMode_offersNoModeChip_onlyTheToggle() {
        let layout = MessageCardCompositionBar.layout(modes: [.threadToHere], offersPostToggle: true)
        XCTAssertEqual(layout.scrollingModes, [])
        XCTAssertTrue(layout.pinsPostToggle)
    }

    // MARK: - Les puces de composition se LISENT (#9686, recette 2026-10-08)

    /// La puce sélectionnée peignait un texte clair sur un verre teinté pâle — le
    /// libellé disparaissait. Encre et fond se mesurent en clair ET en sombre,
    /// le fond composé sur celui de la feuille (AA texte normal : 4,5:1).
    func test_compositionChip_labelReachesAA_selectedOrNot_lightAndDark() {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: style)
            let sheet = Color(uiColor: UIColor.systemBackground.resolvedColor(with: traits))
            for selected in [true, false] {
                let ink = Color(uiColor: MessageCardCompositionBar.ink(selected: selected).resolvedColor(with: traits))
                let fill = Color(uiColor: MessageCardCompositionBar.fill(selected: selected).resolvedColor(with: traits))
                let ratio = WCAGContrast.ratio(ink, WCAGContrast.composite(fill, over: sheet))
                XCTAssertGreaterThanOrEqual(ratio, WCAGContrast.aaThreshold,
                                            "\(style == .dark ? "sombre" : "clair") \(selected ? "sélectionnée" : "libre") : \(WCAGContrast.fmt(ratio))")
            }
        }
    }

    // MARK: - Recadrer une photo qui déborde de son cadre (#18805)

    private static func framed(_ id: String, backdrop: Bool = false) -> MessageCardFramedMedia {
        MessageCardFramedMedia(mediaID: id, kind: .image, frame: MessageCardFrame(x: 0, y: 0, width: 400, height: 400),
                               radius: backdrop ? 0 : 28, isBackdrop: backdrop)
    }

    func test_crop_isOfferedAsSoonAsTheCardHasAFramablePicture_withoutTouchingIt() {
        let framed = [Self.framed("fond", backdrop: true), Self.framed("photo")]
        XCTAssertTrue(MessageCardCropRule.offers(framed: framed, pictured: ["fond", "photo"]))
        XCTAssertTrue(MessageCardCropRule.offers(framed: [Self.framed("fond", backdrop: true)], pictured: ["fond"]),
                      "le fond choisi d'un son se recadre sans qu'on ait à le toucher")
        XCTAssertFalse(MessageCardCropRule.offers(framed: [], pictured: ["photo"]), "une carte sans photo n'offre rien")
    }

    func test_crop_needsThePixelsOfThePhoto() {
        let framed = [Self.framed("photo"), Self.framed("loading")]
        XCTAssertEqual(MessageCardCropRule.usable(framed, pictured: ["photo"]).map(\.mediaID), ["photo"])
        XCTAssertTrue(MessageCardCropRule.usable(framed, pictured: []).isEmpty)
        XCTAssertFalse(MessageCardCropRule.offers(framed: framed, pictured: []))
    }

    // MARK: - Recadrer depuis toutes les entrées d'Imager (#18810)

    private static let pixels: CGImage = {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 48), format: {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            return format
        }())
        return renderer.image { context in
            UIColor.systemTeal.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 64, height: 48))
        }.cgImage!
    }()

    private static func entry(_ id: String, _ kind: MessageCardMediaKind, aspect: Double) -> MessageCardSubjectMedia {
        MessageCardSubjectMedia(media: MessageCardMedia(id: id, kind: kind, aspect: aspect), fileURL: "https://staging.meeshy.me/\(id)")
    }

    /// Les sujets tels que chaque entrée les construit : un message (photo), un commentaire
    /// qui répond (vidéo), un post (sa photo), une story (la scène rendue, en hero 9:16).
    private static func entries() throws -> [(name: String, subject: MessageCardSubject, picture: String)] {
        let when = Date(timeIntervalSince1970: 1_800_000_000)
        let message = MessageCardSubject(quoted: nil, reply: MessageCardPart(author: "Awa", text: "Regarde !"), sentAt: when,
                                         media: [entry("photo", .image, aspect: 1.5)])
        let comment = MessageCardSubject(quoted: MessageCardPart(author: "Moussa", text: "Le match"),
                                         reply: MessageCardPart(author: "Awa", text: "Le but !"), sentAt: when,
                                         media: [entry("clip", .video, aspect: 16.0 / 9.0)])
        let post = try XCTUnwrap(MessageCardSubject.of(
            post: FeedPost(id: "post", author: "Awa", authorId: "awa", authorUsername: "awa", type: "POST",
                           content: "Dakar", timestamp: when,
                           media: [FeedMedia(id: "dakar", type: .image, url: "https://staging.meeshy.me/dakar.jpg", width: 1200, height: 800)]),
            viewer: MessageCardSubject.Viewer(id: "me", displayName: "Moi"), preferredLanguages: ["fr"]))
        let story = MessageCardSubject(quoted: nil, reply: MessageCardPart(author: "Awa", text: ""), sentAt: when,
                                       media: [entry("story:1", .video, aspect: 9.0 / 16.0)], heroID: "story:1")
        return [("message", message, "photo"), ("commentaire", comment, "clip"), ("post", post, "dakar"), ("story", story, "story:1")]
    }

    private static func render(_ subject: MessageCardSubject, format: MessageCardFormat, pictured: [String],
                               backdrop: MessageCardBackdrop? = nil) -> [MessageCardFramedMedia] {
        var input = MessageCardInput.of(subject: subject, format: format, handle: "awa", conversationTitle: nil,
                                        anonymousLabel: "Anonyme", formatDate: { _ in "" })
        input.backdrop = backdrop
        let pictures = MessageCardPictures(Dictionary(uniqueKeysWithValues: pictured.map { ($0, pixels) }))
        return MessageCardRenderer.render(input, pictures: pictures)?.framedMedia ?? []
    }

    func test_crop_everyEntryOffersItsPhotoOrVideo_underEveryModel() throws {
        for (name, subject, picture) in try Self.entries() {
            for model in MessageCardModels.builtIn {
                let framed = Self.render(subject, format: model.applied(to: .initial), pictured: [picture])
                XCTAssertTrue(MessageCardCropRule.offers(framed: framed, pictured: [picture]), "\(name) · maquette \(model.id)")
                XCTAssertEqual(MessageCardCropRule.usable(framed, pictured: [picture]).map(\.mediaID), [picture], "\(name) · \(model.id)")
            }
        }
    }

    func test_crop_aSoundCardHasNoPictureOfItsOwn_itsChosenBackdropIsWhatCrops() {
        let when = Date(timeIntervalSince1970: 1_800_000_000)
        let voice = MessageCardSubject(quoted: nil, reply: MessageCardPart(author: "Awa", text: ""), sentAt: when,
                                       media: [Self.entry("voix", .audio, aspect: 1)])
        XCTAssertFalse(MessageCardCropRule.offers(framed: Self.render(voice, format: .initial, pictured: []), pictured: []))
        let backdrop = MessageCardBackdrop(media: MessageCardMedia(id: MessageCardBackdrop.mediaID, kind: .image, aspect: 0.75), veil: 0.4)
        let framed = Self.render(voice, format: .initial, pictured: [MessageCardBackdrop.mediaID], backdrop: backdrop)
        XCTAssertEqual(MessageCardCropRule.usable(framed, pictured: [MessageCardBackdrop.mediaID]).map(\.isBackdrop), [true])
    }

    func test_crop_theBackdropPanelOpensTheCrop_onceABackdropIsChosen() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Export/MessageCardBackdropPicker.swift"))
        XCTAssertTrue(source.contains("onCrop"), "le panneau du fond offre « Recadrer » sur le fond choisi")
        XCTAssertTrue(source.contains("\"export.card.crop\""), "le bouton du panneau dit « Recadrer », le mot du recadrage")
    }

    func test_crop_voiceOverRevealsTheAskedSideOfThePhoto() {
        let media = Self.framed("photo")
        let tall = MessageCardCropRule.revealed(.top, from: .centered, media: media, pixelWidth: 800, pixelHeight: 1600)
        XCTAssertLessThan(tall.framing.focusY, 0.5, "montrer le haut amène le haut de la photo dans le cadre")
        let bottom = MessageCardCropRule.revealed(.bottom, from: .centered, media: media, pixelWidth: 800, pixelHeight: 1600)
        XCTAssertGreaterThan(bottom.framing.focusY, 0.5)
        let wide = MessageCardCropRule.revealed(.left, from: .centered, media: media, pixelWidth: 1600, pixelHeight: 800)
        XCTAssertLessThan(wide.framing.focusX, 0.5)
        let blocked = MessageCardCropRule.revealed(.right, from: .centered, media: media, pixelWidth: 800, pixelHeight: 1600)
        XCTAssertEqual(blocked.framing, .centered)
        XCTAssertTrue(blocked.hitEdge, "une photo qui ne déborde pas en largeur bute")
    }

    func test_crop_theRenderKeyChangesWithTheFraming_andIgnoresACenteredOne() {
        XCTAssertEqual(MessageCardCropRule.key([:]), MessageCardCropRule.key(["photo": .centered]))
        XCTAssertNotEqual(MessageCardCropRule.key([:]), MessageCardCropRule.key(["photo": MessageCardFraming(zoom: 2)]))
        XCTAssertEqual(MessageCardCropRule.key(["a": MessageCardFraming(zoom: 2), "b": MessageCardFraming(zoom: 3)]),
                       MessageCardCropRule.key(["b": MessageCardFraming(zoom: 3), "a": MessageCardFraming(zoom: 2)]))
    }

    func test_crop_theFramingTravelsWithTheCard_toThePreviewAndEveryExport() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Export/MessageCardExportSheet.swift"))
        XCTAssertTrue(source.contains("card.framings = framings"), "input(for:) emporte le cadrage : aperçu, image, GIF et vidéo")
        XCTAssertTrue(source.contains("MessageCardCropRule.key(framings)"), "changer de cadrage repeint la carte")
    }

    func test_catalog_theCropWordsSpeakTheSevenLanguages() throws {
        let strings = try Self.catalog()
        let keys = ["export.card.crop", "export.card.crop.photo",
                    "export.card.crop.backdrop", "export.card.crop.zoomIn", "export.card.crop.zoomOut", "export.card.crop.recenter",
                    "export.card.crop.showTop", "export.card.crop.showBottom", "export.card.crop.showLeft", "export.card.crop.showRight"]
        for key in keys {
            for language in Self.languages {
                XCTAssertFalse((Self.value(strings[key], language) ?? "").isEmpty, "\(key) [\(language)]")
            }
        }
        XCTAssertEqual(Self.value(strings["export.card.crop"], "fr"), "Recadrer")
    }

    // MARK: - Le choix de liaison (#18809)

    func test_linkTile_everyLinkButTheBlankOnesPaintsItsMarkBetweenTheQuoteAndTheReply() {
        for link in MessageCardLinkID.allCases {
            let sketch = MessageCardLinkSketch.of(link)
            XCTAssertFalse(sketch.quote.isEmpty, "\(link.rawValue) : la citation se montre")
            XCTAssertFalse(sketch.reply.isEmpty, "\(link.rawValue) : la réponse se montre")
            switch link {
            case .silence:
                XCTAssertTrue(sketch.link.isEmpty, "le silence ne trace rien : la case montre l'espace")
            case .bulles:
                XCTAssertTrue(sketch.marks.contains { if case .panel = $0 { return true } else { return false } }, "les bulles portent les deux textes")
            default:
                XCTAssertFalse(sketch.link.isEmpty, "\(link.rawValue) peint sa liaison")
                XCTAssertTrue(sketch.link.allSatisfy { $0.ink == .accent }, "\(link.rawValue) : la liaison est à l'accent de la palette")
            }
        }
    }

    func test_linkTile_noTwoLinksLookAlike() {
        let sketches = MessageCardLinkID.allCases.map(MessageCardLinkSketch.of)
        XCTAssertEqual(Set(sketches.indices.flatMap { i in sketches.indices.filter { $0 > i && sketches[$0] == sketches[i] } }).count, 0)
    }

    func test_linkTile_paintsInThePaletteInks_neverTheInterfaceInk() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Export/MessageCardThumbnails.swift"))
        XCTAssertFalse(source.contains("Shading.foreground"), "une encre d'interface disparaît sur un fond de palette")
        let tray = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Export/MessageCardExportTray.swift"))
        XCTAssertTrue(tray.contains("MessageCardLinkGlyph(link: link, palette: format.template.palette.palette)"),
                      "la case montre la liaison posée sur la palette choisie")
    }

    @MainActor
    func test_linkTile_rendersEveryLinkVisibly_onADarkAndALightPalette() throws {
        for palette in [MessageCardPaletteID.aurore, .editorial] {
            let silence = try Self.tilePixels(.silence, palette: palette)
            for link in MessageCardLinkID.allCases where link != .silence && link != .bulles {
                let pixels = try Self.tilePixels(link, palette: palette)
                XCTAssertGreaterThan(Self.bandDifference(pixels, silence), 12, "\(link.rawValue) se voit dans sa case (\(palette.rawValue))")
            }
        }
    }

    @MainActor
    private static func tilePixels(_ link: MessageCardLinkID, palette: MessageCardPaletteID) throws -> [UInt8] {
        let renderer = ImageRenderer(content: MessageCardLinkGlyph(link: link, palette: palette.palette))
        renderer.scale = 2
        let image = try XCTUnwrap(renderer.cgImage)
        let (width, height) = (96, 96)
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let space = CGColorSpaceCreateDeviceRGB()
        let context = try XCTUnwrap(CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                              space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return bytes
    }

    /// Le nombre de pixels de la bande de la liaison qui changent franchement par rapport au silence.
    private static func bandDifference(_ a: [UInt8], _ b: [UInt8]) -> Int {
        let rows = Int(MessageCardLinkSketch.band.lowerBound / MessageCardLinkSketch.side * 96)...Int(MessageCardLinkSketch.band.upperBound / MessageCardLinkSketch.side * 96)
        return rows.reduce(0) { total, row in
            total + (0..<96).filter { column in
                let i = (row * 96 + column) * 4
                return (0..<3).map { abs(Int(a[i + $0]) - Int(b[i + $0])) }.reduce(0, +) > 90
            }.count
        }
    }

    func test_catalog_theElevenLinksSpeakTheSevenLanguages() throws {
        let strings = try Self.catalog()
        for link in MessageCardLinkID.allCases {
            for language in Self.languages {
                XCTAssertFalse((Self.value(strings["export.card.link.\(link.rawValue)"], language) ?? "").isEmpty, "\(link.rawValue) [\(language)]")
            }
        }
        XCTAssertEqual(Self.value(strings["export.card.link.double"], "fr"), "Double filet")
    }

    // MARK: - L'avancement se lit sur le bouton qui l'a lancé (#25399)

    func test_progress_animationLanceeParEnregistrer_seLitSurEnregistrerSeulement() {
        XCTAssertEqual(MessageCardExportSheet.progress(on: .gallery, running: 0.4, launchedTo: .gallery), 0.4)
        XCTAssertNil(MessageCardExportSheet.progress(on: .share, running: 0.4, launchedTo: .gallery))
    }

    func test_progress_animationLanceeParPartager_seLitSurPartagerSeulement() {
        XCTAssertEqual(MessageCardExportSheet.progress(on: .share, running: 0.7, launchedTo: .share), 0.7)
        XCTAssertNil(MessageCardExportSheet.progress(on: .gallery, running: 0.7, launchedTo: .share))
    }

    func test_progress_aucuneAnimation_aucunBoutonNePorteDAvancement() {
        XCTAssertNil(MessageCardExportSheet.progress(on: .gallery, running: nil, launchedTo: .gallery))
        XCTAssertNil(MessageCardExportSheet.progress(on: .share, running: nil, launchedTo: nil))
    }

    func test_progress_horsBornes_estBorneEntreZeroEtUn() {
        XCTAssertEqual(MessageCardExportSheet.progress(on: .gallery, running: 1.3, launchedTo: .gallery), 1)
        XCTAssertEqual(MessageCardExportSheet.progress(on: .gallery, running: -0.2, launchedTo: .gallery), 0)
    }

    func test_actions_neMontentPlusDeLigneDeProgressionSeparee() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let output = try String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/Export/MessageCardExportSheet+Output.swift"), encoding: .utf8)
        XCTAssertFalse(output.contains("ProgressView(value:"), "la progression vit SUR le bouton")
        XCTAssertFalse(output.contains(".opacity(canSave"), "l'état désactivé vient de la recette du bouton")
        XCTAssertTrue(output.contains("MeeshyButtonPair"))
        XCTAssertTrue(output.contains("MeeshySegmented("), "le choix Image, GIF ou Vidéo passe par le kit")
    }

    // MARK: - La vignette du fond ne monte qu'un état à la fois (#25399)

    func test_backdropThumb_changementDeFond_leChargementPasseAvantLAncienPoster() {
        XCTAssertEqual(MessageCardBackdropThumbFace.resolve(hasPoster: true, loading: true), .loading)
    }

    func test_backdropThumb_premierFondEnChargement_montreLeChargement() {
        XCTAssertEqual(MessageCardBackdropThumbFace.resolve(hasPoster: false, loading: true), .loading)
    }

    func test_backdropThumb_fondCharge_montreSonPoster() {
        XCTAssertEqual(MessageCardBackdropThumbFace.resolve(hasPoster: true, loading: false), .poster)
    }

    func test_backdropThumb_aucunFond_inviteAChoisir() {
        XCTAssertEqual(MessageCardBackdropThumbFace.resolve(hasPoster: false, loading: false), .choose)
    }
}
