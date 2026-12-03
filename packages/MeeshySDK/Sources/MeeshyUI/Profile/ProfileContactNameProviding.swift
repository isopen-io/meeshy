import Combine

/// Le nom personnel que le lecteur donne aux personnes (#21418), tel que l'app le garde. La fiche le lit pour son
/// titre et se repeint à chaque changement ; absent des dépendances, elle garde le nom de profil.
@MainActor
public protocol ProfileContactNameProviding: AnyObject {
    var changes: AnyPublisher<Void, Never> { get }
    func contactName(for userId: String) -> String?
}
