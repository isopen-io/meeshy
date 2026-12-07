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
}
