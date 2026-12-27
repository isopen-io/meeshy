import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// **Ce qu'une rangée sait de la traduction de SON contenu (#26315)** — une publication, un commentaire, une légende :
/// la langue qu'on y a choisie, ce que deviennent ses demandes et les versions arrivées depuis qu'elle est à l'écran. Elle vaut
/// partout où ce contenu paraît, que la liste qui le porte écoute le serveur ou non.
@MainActor
final class SocialTranslation: ObservableObject {
    nonisolated deinit {}

    /// Le serveur annonce une version juste avant de conclure la demande : ce délai lui laisse la donner lui-même.
    static let arrivalGrace: TimeInterval = 0.8

    @Published private(set) var chosen: String?
    @Published private(set) var underWay = TranslationUnderWay()
    @Published private(set) var arrived: [String: String] = [:]
    @Published private(set) var settings: TranslationDisplayStore.Settings
    @Published var isSheetOpen = false

    private(set) var content: TranslatableContent?
    private let center: TranslationRequestCenter
    private let store: TranslationDisplayStore
    private let socket: any SocialSocketProviding
    private let network: any NetworkMonitorProviding
    private let settingWriter: TranslationSettingWriter
    private let speech: TranslationSpeech
    private let reader: @MainActor () -> MeeshyUser?
    private let readInterfaceLanguage: () -> String
    private var interfaceLanguage: String
    private let reread: @Sendable @concurrent (TranslatableContent, String) async -> String?
    private var cancellables: Set<AnyCancellable> = []

    init(
        center: TranslationRequestCenter = .shared,
        store: TranslationDisplayStore = .shared,
        socket: any SocialSocketProviding = SocialSocketManager.shared,
        reader: @escaping @MainActor () -> MeeshyUser? = { AuthManager.shared.currentUser },
        interfaceLanguage: @escaping () -> String = { AppGroupInterfaceLanguageStore().publishedCode ?? "fr" },
        reread: @escaping @Sendable @concurrent (TranslatableContent, String) async -> String? = SocialTranslationReread.version,
        network: any NetworkMonitorProviding = NetworkMonitor.shared,
        settingWriter: TranslationSettingWriter = TranslationSettingWriter(),
        speech: TranslationSpeech? = nil
    ) {
        self.center = center
        self.store = store
        self.socket = socket
        self.network = network
        self.settingWriter = settingWriter
        self.speech = speech ?? TranslationSpeech()
        self.reader = reader
        self.readInterfaceLanguage = interfaceLanguage
        self.interfaceLanguage = interfaceLanguage()
        self.reread = reread
        self.settings = store.settings()
    }

    // MARK: - Ce que la rangée montre

    /// La version servie, ou `nil` pour l'original.
    func displayedLanguage(of content: TranslatableContent) -> String? {
        content.adding(arrived).displayedLanguage(chosen: chosen, offer: offer(for: content), automatic: automaticLanguages(as: content.kind))
    }

    /// La langue dans laquelle ce contenu se lit à voix haute : celle de la version affichée (#26430).
    func version(of content: TranslatableContent) -> SpokenVersion {
        SpokenVersion(language: displayedLanguage(of: content), originalLanguage: content.originalLanguage)
    }

    private func isChosen(for content: TranslatableContent) -> Bool {
        offer(for: content).standingChoice(
            chosen, originalLanguage: content.originalLanguage, languages: Array(content.adding(arrived).translations.keys)
        ) != nil
    }

    /// La version choisie pour CE contenu, `original` quand c'est l'original ; `nil` : les réglages décident.
    func chosenVersion(of content: TranslatableContent, original: String) -> String? {
        isChosen(for: content) ? displayedLanguage(of: content) ?? original : nil
    }

    func text(of content: TranslatableContent) -> String {
        content.adding(arrived).text(in: displayedLanguage(of: content))
    }

    func action(for content: TranslatableContent) -> TranslationAction {
        content.adding(arrived).action(chosen: chosen, offer: offer(for: content))
    }

    /// La marque a quelque chose à proposer sous ce contenu ; `nil` : rien à traduire ici.
    func offersMark(for content: TranslatableContent?) -> Bool {
        content.map { action(for: $0) != .none } ?? false
    }

    /// La feuille a quelque chose à dire de ce contenu.
    func offersSheet(for content: TranslatableContent) -> Bool {
        content.hasText && (mayRequest(content) || !content.adding(arrived).translations.isEmpty)
    }

    private func automaticLanguages(as kind: TranslationDisplay.ContentKind) -> [String] {
        ReaderPrism.displayed(
            readerLanguages: ReaderPrism.resolve(for: reader()), kind: kind, settings: settings, interfaceLanguage: interfaceLanguage
        )
    }

    private func offer(for content: TranslatableContent) -> TranslationOffer {
        TranslationOffer(
            settings: settings, interfaceLanguage: interfaceLanguage, readerLanguages: ReaderPrism.resolve(for: reader()),
            canRequest: mayRequest(content), requests: underWay.requests, isOnline: underWay.isOnline
        )
    }

    /// Un contenu protégé ne se traduit pas, une publication pas encore partie n'existe pas chez le serveur.
    private func mayRequest(_ content: TranslatableContent) -> Bool {
        reader() != nil && !content.isProtected && content.isRequestable && !PendingPublicationMarker.isPending(postId: content.place.contentId)
    }

    func sheetLaw(for content: TranslatableContent, isOnline: Bool) -> TranslationSheetLaw {
        let known = content.adding(arrived)
        let canRequest = mayRequest(content)
        return TranslationSheetLaw(.init(
            originalLanguage: content.originalLanguage,
            displayedLanguage: displayedLanguage(of: content),
            availableLanguages: known.translations.keys.sorted(),
            requests: underWay.requests.map { TranslationSheetLaw.Request($0.request) },
            interfaceLanguage: interfaceLanguage,
            profileLanguages: ReaderPrism.resolve(for: reader()),
            supportedLanguages: canRequest ? LanguageData.serverTranslationCodes : [],
            engine: canRequest || content.isProtected
                ? .resolve(.init(available: false, automatic: false, encryptionMode: nil, isProtected: content.isProtected,
                                 isDeleted: false, device: .unsupported, isOnline: isOnline))
                : .available,
            setting: settingContext(of: content)
        ))
    }

    // MARK: - Le réglage de la feuille (#26428)

    /// Un contenu social suit le réglage du compte ; la voix d'un message ouverte en plein écran, celui de sa conversation.
    /// D'ici, rien ne dit si l'appareil traduirait une voix que le serveur ne lit pas : sa rangée reste à la feuille du fil.
    private func settingContext(of content: TranslatableContent) -> TranslationSheetLaw.SettingContext? {
        let settings = store.settings(for: content.conversationId)
        let hasAccount = reader() != nil
        guard content.conversationId != nil else { return .account(accountDisplay: settings.account, hasAccount: hasAccount) }
        guard content.isRequestable else { return nil }
        return .conversation(conversationDisplay: settings.conversation, accountDisplay: settings.account, hasAccount: hasAccount)
    }

    /// L'interrupteur de la feuille : ce que la loi y a mis s'écrit tel quel.
    func change(_ setting: TranslationSheetLaw.Setting, of content: TranslatableContent) {
        switch setting {
        case .account(_, let language, let writes):
            settingWriter.writeAccount(writes, language: language)
        case .conversation(_, let writes):
            guard let conversationId = content.conversationId else { return }
            Task { [settingWriter] in await settingWriter.write(.setTranslationDisplay(writes), in: conversationId, known: nil) }
        }
    }

    // MARK: - Choisir

    /// - Parameter language: `nil` rend l'original. Une version qui manque se demande à Meeshy.
    func show(_ language: String?, of content: TranslatableContent) {
        noteReading(of: content, to: language)
        choose(language ?? content.originalLanguage)
        if let language, mayRequest(content), content.adding(arrived).isMissing(language) {
            center.ask(content.target, language: language, place: content.place)
        }
        speech.ask(language.flatMap { MeeshyUser.isSameLanguage($0, content.originalLanguage ?? "") ? nil : $0 }, of: [content.target.id])
        tellOutcome(of: content)
    }

    /// Ce que le dernier geste a donné, dit une fois tant que ce contenu est suivi (#26430).
    private func tellOutcome(of content: TranslatableContent) {
        speech.follow(isOnScreen: { _ in true }, state: { _ in
            TranslationSpeech.State(action: action(for: content), displayed: displayedLanguage(of: content))
        })
    }

    private func tellOutcome() {
        guard let content else { return }
        tellOutcome(of: content)
    }

    private func noteReading(of content: TranslatableContent, to language: String?) {
        guard !content.isProtected else { return }
        center.quality.note(
            contentId: content.target.id, kind: content.kind, originalLanguage: content.originalLanguage,
            from: displayedLanguage(of: content), to: language,
            isThere: language.map { !content.adding(arrived).isMissing($0) } ?? true
        )
    }

    /// « Traduction incorrecte » ; absent devant l'original et devant un contenu protégé.
    func incorrectReport(for content: TranslatableContent) -> (() -> Void)? {
        guard !content.isProtected, let language = displayedLanguage(of: content) else { return nil }
        let reading = TranslationReading(
            contentId: content.target.id, kind: content.kind, originalLanguage: content.originalLanguage, language: language)
        return { [quality = center.quality] in quality.reportIncorrect(reading) }
    }

    /// Le choix que l'écran avait gardé pour ce contenu quand sa rangée est sortie de la vue.
    func restore(_ language: String?) {
        guard chosen == nil, let language else { return }
        choose(language)
    }

    private func choose(_ language: String?) {
        if chosen != language { chosen = language }
    }

    // MARK: - Suivre

    /// Une voix partage l'adresse du contenu qui la porte : c'est lui que les pilules montrent, jamais elle.
    func appear(_ content: TranslatableContent?) {
        follow(content)
        guard let content, content.kind != .voice else { return }
        center.attach(self, refreshes: false)
    }

    func leave() {
        center.detach(self)
        speech.forget()
    }

    /// Un texte modifié rend ses versions périmées : le choix et ce qui était arrivé tombent avec elles.
    func follow(_ content: TranslatableContent?) {
        let previous = self.content
        self.content = content
        if let previous, previous.target != content?.target || previous.text != content?.text { forget() }
        guard let content else { return cancellables.removeAll() }
        guard previous?.target != content.target || cancellables.isEmpty else { return }
        subscribe(to: content)
    }

    private func forget() {
        speech.forget()
        choose(nil)
        if !arrived.isEmpty { arrived = [:] }
    }

    private func subscribe(to content: TranslatableContent) {
        cancellables.removeAll()
        let target = content.target
        let contentId = content.place.contentId
        Publishers.CombineLatest(center.$ledger.map { $0.entries(for: target) }.removeDuplicates(), network.onlineUpdates)
            .sink { [weak self] requests, isOnline in self?.adopt(requests: requests, isOnline: isOnline) }
            .store(in: &cancellables)
        center.$sheetContentId
            .filter { [isVoice = content.kind == .voice] in $0 == contentId && !isVoice }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.openAwaitedSheet() }
            .store(in: &cancellables)
        NotificationCenter.default.publisher(for: TranslationDisplayStore.didChange)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.adoptSettings() }
            .store(in: &cancellables)
        versions(of: target)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] language, text in self?.adopt(text, in: language) }
            .store(in: &cancellables)
        adoptSettings()
    }

    private func versions(of target: TranslationRequest.Target) -> AnyPublisher<(String, String), Never> {
        switch target.kind {
        case .post:
            socket.postTranslationUpdated.filter { $0.postId == target.id }.map { ($0.language, $0.translation.text) }.eraseToAnyPublisher()
        case .comment:
            socket.commentTranslationUpdated.filter { $0.commentId == target.id }.map { ($0.language, $0.translation.text) }.eraseToAnyPublisher()
        case .mediaCaption:
            socket.mediaCaptionTranslationUpdated.filter { $0.mediaId == target.id }.map { ($0.language, $0.translation.text) }.eraseToAnyPublisher()
        case .message, .attachment, .postMedia, .storyText:
            Empty().eraseToAnyPublisher()
        }
    }

    private func adopt(requests: [TranslationRequestLedger.Entry], isOnline: Bool) {
        let current = TranslationUnderWay(requests: requests, isOnline: isOnline)
        guard underWay != current else { return }
        underWay = current
        tellOutcome()
    }

    private func adopt(_ text: String, in language: String) {
        arrived[language] = text
        tellOutcome()
    }

    private func adoptSettings() {
        let current = store.settings(for: content?.conversationId)
        interfaceLanguage = readInterfaceLanguage()
        if settings != current { settings = current }
    }

    /// La pilule d'un échec mène ici, à la rangée qui a échoué.
    private func openAwaitedSheet() {
        guard center.sheetContentId != nil else { return }
        center.sheetContentId = nil
        isSheetOpen = true
    }
}

extension SocialTranslation: TranslationContentHost {
    func shows(contentId: String) -> Bool { content?.place.contentId == contentId }

    func isClosedToReader(contentId: String) -> Bool { shows(contentId: contentId) && content?.isProtected == true }

    func display(language: String, contentId: String) {
        guard shows(contentId: contentId) else { return }
        choose(language)
        center.adopted(contentId: contentId)
    }

    /// Le socket porte d'ordinaire la version ; quand il l'a manquée (app fermée, réseau coupé), elle se relit.
    func translationArrived(_ entry: TranslationRequestLedger.Entry) async {
        let language = entry.request.targetLanguage
        guard let content, entry.request.target == content.target else { return }
        do { try await Task.sleep(for: .seconds(Self.arrivalGrace)) } catch { return }
        guard let current = self.content, current.target == content.target, current.adding(arrived).isMissing(language),
              let text = await reread(content, language),
              self.content?.target == content.target, self.content?.text == content.text else { return }
        adopt(text, in: language)
    }
}

private extension TranslatableContent {
    /// La conversation où ce contenu se lit ; `nil` pour un contenu social.
    var conversationId: String? {
        guard case .message(let conversationId, _) = place, !conversationId.isEmpty else { return nil }
        return conversationId
    }
}

/// Relit chez le serveur la version d'un contenu que le socket n'a pas portée.
nonisolated enum SocialTranslationReread {
    private static let commentPage = 50

    static let version: @Sendable @concurrent (TranslatableContent, String) async -> String? = { content, language in
        switch content.place {
        case .post(let postId, let commentId):
            await text(in: versions(of: content.target, postId: postId, commentId: commentId), language: language)
        case .story(let storyId, let commentId?):
            await text(in: versions(of: content.target, postId: storyId, commentId: commentId), language: language)
        case .story(let storyId, nil):
            await text(in: versions(ofStory: storyId), language: language)
        case .mood(let statusId):
            await text(in: versions(of: content.target, postId: statusId, commentId: nil), language: language)
        case .message:
            nil
        }
    }

    private static func versions(of target: TranslationRequest.Target, postId: String, commentId: String?) async -> [String: String] {
        if let commentId {
            let page = try? await PostService.shared.getComments(postId: postId, cursor: nil, limit: commentPage)
            return page?.data.first { $0.id == commentId }?.translations?.mapValues(\.text) ?? [:]
        }
        guard let post = try? await PostService.shared.getPost(postId: postId) else { return [:] }
        guard target.kind == .mediaCaption else { return post.translations?.mapValues(\.text) ?? [:] }
        return post.media?.first { $0.id == target.id }?.captionTranslations?.mapValues(\.text) ?? [:]
    }

    /// La lecture unitaire garde aussi la story en cache : le lecteur y reprend ses textes un à un.
    private static func versions(ofStory storyId: String) async -> [String: String] {
        guard let post = try? await StoryService.shared.fetchPost(id: storyId),
              let story = [post].toStoryGroups().first?.stories.first else { return [:] }
        return TranslatableContent(story: story)?.translations ?? [:]
    }

    private static func text(in versions: [String: String], language: String) -> String? {
        versions.first { MeeshyUser.isSameLanguage($0.key, language) }?.value
    }
}
