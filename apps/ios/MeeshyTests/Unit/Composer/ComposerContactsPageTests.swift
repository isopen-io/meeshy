import XCTest
import Contacts
@testable import Meeshy

/// **L'onglet Contact montre les contacts EN LIGNE** (#22694, écran P5) : le
/// sélecteur du système (`CNContactPickerViewController`) ne s'intègre pas
/// dans un panneau, la liste se lit donc dans le carnet, et le sélecteur ne
/// reste qu'en repli quand l'accès est refusé.
final class ComposerContactsPageTests: XCTestCase {

    func test_access_fromAuthorization_asksOnceThenListsOrFallsBack() {
        XCTAssertEqual(ComposerContactsAccess(status: .notDetermined), .ask)
        XCTAssertEqual(ComposerContactsAccess(status: .authorized), .granted)
        XCTAssertEqual(ComposerContactsAccess(status: .denied), .refused)
        XCTAssertEqual(ComposerContactsAccess(status: .restricted), .refused)
    }

    func test_access_limitedLibrary_listsWhatTheUserShared() {
        guard #available(iOS 18, *) else { return }
        XCTAssertEqual(ComposerContactsAccess(status: .limited), .granted)
    }

    func test_rows_sortedByName_nameless_dropped_detailIsTheFirstNumberOrMail() {
        let rows = ComposerContactRows.served([
            ComposerContactRow(id: "2", name: "Zoé", detail: "+33 6"),
            ComposerContactRow(id: "1", name: "", detail: "x@y"),
            ComposerContactRow(id: "3", name: "émile", detail: nil),
            ComposerContactRow(id: "4", name: "Ana", detail: nil)
        ])
        XCTAssertEqual(rows.map(\.id), ["4", "3", "2"], "ordre alphabétique sans tenir compte des accents ni de la casse")
    }

    func test_row_fromContact_joinsTheNames_andKeepsTheFirstReachableDetail() {
        let contact = CNMutableContact()
        contact.givenName = "Inès"
        contact.familyName = "Diallo"
        contact.phoneNumbers = [CNLabeledValue(label: nil, value: CNPhoneNumber(stringValue: "+221 77 000 00 00"))]
        let row = ComposerContactRow(contact: contact)
        XCTAssertEqual(row.name, "Inès Diallo")
        XCTAssertEqual(row.detail, "+221 77 000 00 00")
    }

    /// Une fiche d'entreprise n'a ni prénom ni nom : elle porte le nom de
    /// l'organisation, et ne disparaît plus de la liste.
    func test_row_fromACompanyCard_isNamedByItsOrganization() {
        let contact = CNMutableContact()
        contact.contactType = .organization
        contact.organizationName = "Pharmacie du Port"
        let row = ComposerContactRow(contact: contact)
        XCTAssertEqual(row.name, "Pharmacie du Port")
        XCTAssertEqual(ComposerContactRows.served([row]).map(\.id), [row.id])
    }

    func test_listKeys_fetchTheOrganizationName() {
        XCTAssertTrue(ComposerContactRows.listKeys.contains { ($0 as? String) == CNContactOrganizationNameKey })
    }

    /// Un double toucher sur une ligne ne joint pas deux fois la carte.
    func test_pickGate_secondTouchWhileJoining_isRefused_thenFreedOnceJoined() {
        var gate = ComposerContactPickGate()
        XCTAssertTrue(gate.begin("a"))
        XCTAssertFalse(gate.begin("a"))
        XCTAssertFalse(gate.begin("b"), "une carte à la fois")
        gate.finish()
        XCTAssertTrue(gate.begin("b"))
    }
}
