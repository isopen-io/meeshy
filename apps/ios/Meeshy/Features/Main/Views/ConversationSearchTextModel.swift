import SwiftUI
import Combine
import MeeshySDK

// MARK: - Isolement du texte de recherche (#7158)
//
// Le texte de recherche vivait en `@Published` sur `ConversationListViewModel`
// — le modèle que la racine de la liste déclare en `@EnvironmentObject`. Or
// `@EnvironmentObject` s'abonne à `objectWillChange`, pas à un champ : chaque
// caractère frappé ré-exécutait le corps de la liste entière, soit un
// `flatMap` sur toutes les conversations, six actions de balayage par rangée
// et une copie des catégories par rangée — avant même d'entrer dans la
// comparaison d'égalité.
//
// L'anti-rebond de 16 ms du pipeline protégeait le FILTRAGE, jamais
// l'INVALIDATION : il retarde le calcul, pas la publication qui le déclenche.
//
// Même dispositif que `ConversationComposerTextModel` (#4105) pour le texte du
// composeur : le modèle vit hors de l'arbre de dépendances de la racine, qui
// le porte sans jamais le lire, et un hôte dédié en est l'unique observateur.

/// Stockage du texte de recherche de la liste de conversations, hors de
/// l'arbre de dépendances de la racine.
///
/// Le modèle de liste le TIENT (pour alimenter son pipeline de filtrage) sans
/// le republier : `searchText` y est une propriété calculée, pas un
/// `@Published`. Seul `ConversationSearchFieldHost` s'y abonne.
@MainActor
final class ConversationSearchTextModel: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` au
    // démontage hors d'une tâche. Même garde que
    // `ConversationComposerTextModel` : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    @Published var text: String = ""

    /// Le code des chats protégés vient d'être tapé (#26798). Le champ est déjà vidé : ce code ne cherche rien et ne reste
    /// pas à l'écran.
    let codeTyped = PassthroughSubject<Void, Never>()
    private let isCode: @MainActor (String) -> Bool
    private var cancellables = Set<AnyCancellable>()

    init(isCode: @escaping @MainActor (String) -> Bool = { ConversationLockManager.shared.isProtectedCode($0) },
         pause: DispatchQueue.SchedulerTimeType.Stride = .milliseconds(250)) {
        self.isCode = isCode
        // Un temps de pause : un mot plus long que le code ne le tape pas en passant.
        $text
            .debounce(for: pause, scheduler: DispatchQueue.main)
            .sink { [weak self] typed in
                guard let self, isCode(typed) else { return }
                text = ""
                codeTyped.send()
            }
            .store(in: &cancellables)
    }

    /// Ce qui peut sortir de ce champ, vers les messages du serveur ou « Chercher partout » : jamais le code.
    var searched: String { isCode(text) ? "" : text }
    var searchedText: AnyPublisher<String, Never> { $text.map { [isCode] in isCode($0) ? "" : $0 }.eraseToAnyPublisher() }

    /// Les MESSAGES que ce texte trouve (#14619) — né au premier usage et
    /// porté ici, hors de l'arbre de la racine : la section Messages et l'état
    /// « aucun résultat » en sont les seuls observateurs.
    private(set) lazy var messageSearch = ConversationListMessageSearchModel(
        text: searchedText,
        search: ConversationMessageSearchService(
            api: APIClient.shared,
            searchService: MessageSearchService(reader: DependencyContainer.shared.database.pool)
        )
    )
}
