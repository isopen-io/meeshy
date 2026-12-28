import XCTest
import MeeshyUI
@_spi(Testing) import MeeshyE2EE
import MeeshySDK
@testable import Meeshy

/// L'épure des réglages (#17584, lot iOS 1/3) : un libellé NOMME, l'explication
/// passe derrière un (i) dont le nom est la QUESTION et dont la note reste lue,
/// et les repères propres à Meeshy restent visibles au repos.
@MainActor
final class SettingsEpureTests: XCTestCase {

    // MARK: - Les (i)

    func test_notes_everyQuestion_isAQuestion_neverAGenericLabel() {
        let questionMarks: Set<Character> = ["?", "؟", "？"]
        for note in SettingsInfoNotes.all {
            XCTAssertTrue(note.question.last.map(questionMarks.contains) ?? false, "le nom accessible du (i) est une question : \(note.question)")
            XCTAssertFalse(note.question.lowercased().contains("plus d'infos"), note.question)
            XCTAssertFalse(note.question.lowercased().contains("more info"), note.question)
        }
    }

    func test_notes_everyNote_saysSomethingTheQuestionDoesNot() {
        for note in SettingsInfoNotes.all {
            XCTAssertFalse(note.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, note.question)
            XCTAssertNotEqual(note.text, note.question)
        }
    }

    func test_notes_identifiers_areUnique_soOnlyOneNoteOpensAtATime() {
        XCTAssertEqual(Set(SettingsInfoNotes.all.map(\.id)).count, SettingsInfoNotes.all.count)
    }

    func test_notes_privacyOnes_areTheOnesTheAlertsCarried() {
        let questions = Set(SettingsInfoNotes.all.map(\.question))
        for note in [SettingsInfoNotes.onlineStatus, SettingsInfoNotes.returnAnnouncement, SettingsInfoNotes.readReceipts, SettingsInfoNotes.contactSearch,
                     SettingsInfoNotes.callsFromNonContacts, SettingsInfoNotes.analytics, SettingsInfoNotes.hiddenCallAddress] {
            XCTAssertTrue(questions.contains(note.question))
        }
    }

    func test_notes_renderedCapture_questionNamesTheRowItAnswers() {
        let rowTitle = String(localized: "settings.media.capture.rendered.title", defaultValue: "Version avec effets", bundle: .main)
        XCTAssertTrue(SettingsInfoNotes.renderedCapture.question.localizedCaseInsensitiveContains(rowTitle),
                      "entendu seul, le (i) dit de quoi il parle : \(SettingsInfoNotes.renderedCapture.question)")
    }

    /// D4 (#22911) — entendu seul, le (i) des réponses suggérées dit de quoi il parle, et il est compté parmi les notes.
    func test_notes_suggestedReplies_questionNamesTheRowItAnswers() {
        let rowTitle = String(localized: "settings.messages.suggested_replies", defaultValue: "Réponses suggérées", bundle: .main)
        XCTAssertTrue(SettingsInfoNotes.all.map(\.id).contains(SettingsInfoNotes.suggestedReplies.id))
        XCTAssertTrue(SettingsInfoNotes.suggestedReplies.question.localizedCaseInsensitiveContains(rowTitle),
                      "entendu seul, le (i) dit de quoi il parle : \(SettingsInfoNotes.suggestedReplies.question)")
    }

    func test_toggling_aSecondNote_closesTheFirst() {
        let first = SettingsInfoNotes.onlineStatus
        let second = SettingsInfoNotes.analytics
        let afterFirst = MeeshyInfoNote.toggled(open: nil, tapped: first.id)
        XCTAssertEqual(afterFirst, first.id)
        XCTAssertEqual(MeeshyInfoNote.toggled(open: afterFirst, tapped: second.id), second.id)
        XCTAssertNil(MeeshyInfoNote.toggled(open: afterFirst, tapped: first.id))
    }

    // MARK: - Sessions : un lieu ne répète pas « approximatif » sur chaque ligne

    func test_place_ofASession_doesNotRepeatApproximateOnEveryRow() throws {
        let session: UserSession = JSONStub.decode("""
        { "id": "s1", "createdAt": "2026-10-01T08:00:00.000Z", "isCurrentSession": false, "city": "Lyon", "country": "FR", "ipAddress": "203.0.113.4" }
        """)
        let place = try XCTUnwrap(SessionRowPresentation(session, locale: Locale(identifier: "fr_FR")).place)
        XCTAssertTrue(place.contains("Lyon"), place)
        XCTAssertFalse(place.localizedCaseInsensitiveContains("approx"), "le pied de page le dit une fois : \(place)")
    }

    // MARK: - Appareils chiffrés : date d'inscription, dernier usage, « Cet appareil »

    private func device(trust: EndToEndOwnDevice.Trust, enrolledAt: Date?, lastSeenAt: Date?) -> EndToEndOwnDevice {
        EndToEndOwnDevice(deviceId: 2, registrationId: 20, platform: .ios, label: "iPhone", enrolledAt: enrolledAt, lastSeenAt: lastSeenAt, trust: trust)
    }

    func test_devicePresentation_withALastSeenDate_saysItsLastUse() throws {
        let row = EncryptedDevicePresentation(device(trust: .approved, enrolledAt: Date(timeIntervalSince1970: 1_690_000_000), lastSeenAt: Date(timeIntervalSince1970: 1_700_000_000)))
        XCTAssertNotNil(row.lastUsed)
        XCTAssertNotNil(row.detail)
        XCTAssertTrue(row.accessibilityLabel.contains(try XCTUnwrap(row.lastUsed)), "VoiceOver lit aussi le dernier usage")
    }

    func test_devicePresentation_withoutALastSeenDate_inventsNothing() {
        let row = EncryptedDevicePresentation(device(trust: .approved, enrolledAt: nil, lastSeenAt: nil))
        XCTAssertNil(row.lastUsed)
    }

    func test_devicePresentation_ofThisDevice_staysNamedThisDevice() {
        let row = EncryptedDevicePresentation(device(trust: .thisDevice, enrolledAt: nil, lastSeenAt: nil))
        XCTAssertEqual(row.status, EncryptedDevicePresentation.status(of: .thisDevice))
        XCTAssertTrue(row.accessibilityLabel.contains(row.status))
    }

    // MARK: - Les repères propres à Meeshy sont lisibles au repos (règle 7)

    func test_orientation_everySentence_isResolved_neverARawKey() {
        for sentence in SettingsOrientation.all {
            XCTAssertFalse(sentence.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            XCTAssertFalse(sentence.hasPrefix("settings."), "clé non résolue : \(sentence)")
        }
    }

    func test_orientation_sentences_areDistinct_soNoneRepeatsAnother() {
        XCTAssertEqual(Set(SettingsOrientation.all).count, SettingsOrientation.all.count)
    }

    func test_orientation_riviere_saysWhyItIsGreyedOut_notOnlyToVoiceOver() {
        XCTAssertNotEqual(SettingsOrientation.riviereMode, SettingsOrientation.riviereUnavailable)
    }

    func test_orientation_encryption_isNoLongerComingSoon() {
        XCTAssertFalse(SettingsOrientation.encryption.localizedCaseInsensitiveContains("bientôt"))
        XCTAssertFalse(SettingsOrientation.encryption.localizedCaseInsensitiveContains("coming soon"))
    }

    // MARK: - Les (i) ajoutés par l'épure 2/3

    func test_notes_transcriptionAndEncryption_areAnsweredByAnInfoNote() {
        let questions = SettingsInfoNotes.all.map(\.question)
        XCTAssertTrue(questions.contains(SettingsInfoNotes.transcriptionAuto.question))
        XCTAssertTrue(questions.contains(SettingsInfoNotes.encryption.question))
    }

    func test_notes_returnAnnouncement_doesNotRepeatTheVisibleSentence() {
        let note = SettingsInfoNotes.returnAnnouncement.text
        XCTAssertFalse(note.contains("3"), "la fréquence est déjà dite au repos : \(note)")
    }

    // MARK: - L'épure 3/3 (#17652)

    func test_notes_epure3_everyHiddenExplanation_isAnsweredByItsQuestion() {
        let questions = SettingsInfoNotes.all.map(\.question)
        for note in [SettingsInfoNotes.captureOriginal, SettingsInfoNotes.libraryOpening, SettingsInfoNotes.readingModes] {
            XCTAssertTrue(questions.contains(note.question), note.question)
            XCTAssertFalse(note.text.isEmpty)
        }
    }

    func test_notes_readingModes_keepsTheCutOffEffect_behindItsQuestion() {
        XCTAssertTrue(SettingsInfoNotes.readingModes.text.localizedCaseInsensitiveContains("Script"))
        XCTAssertNotEqual(SettingsInfoNotes.readingModes.text, SettingsOrientation.readingModes)
    }

    func test_orientation_readingModes_saysWhatTheModesAre_atRest() {
        XCTAssertTrue(SettingsOrientation.all.contains(SettingsOrientation.readingModes))
        XCTAssertFalse(SettingsOrientation.readingModes.hasPrefix("settings."))
        XCTAssertTrue(SettingsOrientation.readingModes.localizedCaseInsensitiveContains("Script"))
    }

    // MARK: - Les vues n'ont plus de sous-titre qui répète leur titre (source : ces vues ne se construisent pas hors environnement)

    private func code(_ relativePath: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
        let raw = try String(contentsOf: root.appendingPathComponent(relativePath), encoding: .utf8)
        return AppSourceGuard.stripComments(raw)
    }

    func test_mediaDownload_noRowRepeatsItsTitle_orSpellsOutWhatAnInfoNoteSays() throws {
        let view = try code("Features/Settings/Views/MediaDownloadSettingsView.swift")
        for key in ["settings.media.autosave.subtitle", "settings.media.outgoing.compress.subtitle",
                    "settings.media.capture.original.subtitle", "settings.media.opening.library.subtitle"] {
            XCTAssertFalse(view.contains("\"\(key)\""), "\(key) ne s'affiche plus sous son titre")
        }
        XCTAssertTrue(view.contains("SettingsInfoNotes.captureOriginal"))
        XCTAssertTrue(view.contains("SettingsInfoNotes.libraryOpening"))
    }

    func test_changePassword_hasNoSectionHeaderRepeatingTheFieldTitle_norTheMinimumPlaceholder() throws {
        let view = try code("Features/Settings/Views/ChangePasswordView.swift")
        for key in ["auth.password.change.current.section", "auth.password.change.new.section", "auth.password.change.new.placeholder"] {
            XCTAssertFalse(view.contains("\"\(key)\""), key)
        }
        XCTAssertTrue(view.contains("auth.password.change.validation.length"), "la ligne de validation reste : elle réagit à la saisie")
    }

    func test_dataExport_hasNoInfoCardRepeatingTitleAndButton() throws {
        let view = try code("Features/Settings/Views/DataExportView.swift")
        XCTAssertFalse(view.contains("settings.data.export.info.body"))
        XCTAssertFalse(view.contains("infoCard"))
    }

    func test_readingModes_row_showsItsOrientationSentence_andKeepsTheCutOffEffectBehindAnInfo() throws {
        let view = try code("Features/Settings/Views/SettingsView.swift")
        XCTAssertTrue(view.contains("SettingsOrientation.readingModes"))
        XCTAssertFalse(view.contains("\"settings.interface.reading_modes.subtitle\""))
    }
}
