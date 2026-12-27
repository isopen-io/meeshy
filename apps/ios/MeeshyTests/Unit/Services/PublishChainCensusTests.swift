import XCTest
import MeeshySDK
@testable import Meeshy

/// **Le recensement de la chaîne de publication** (#5196).
///
/// ## Pourquoi ce fichier existe
///
/// Un post peut partir par DEUX voies, et elles ne portent pas la même chose :
///
/// | voie | corps | quand |
/// |---|---|---|
/// | EN LIGNE | `CreatePostRequest` (SDK) | `PostService.create` |
/// | DURABLE | `CreatePostBody` (app) | `FeedViewModel.publish` → `OutboxDispatcher` — **tout post du meuble**, en ligne comme hors ligne |
///
/// Les deux frappent le MÊME schéma serveur (`CreatePostSchema` — il n'y a
/// qu'un contrat, pas deux). Un champ présent dans l'un et absent de l'autre
/// n'est donc jamais une différence de contrat. C'est **soit une PERTE** —
/// silencieuse, le dépôt l'a payée sept fois : ni le compilateur, ni le schéma,
/// ni le serveur ne la signalent, puisque le serveur publie sans le champ —
/// **soit une CAPACITÉ qu'aucune porte du meuble n'offre**. Les deux se
/// corrigent différemment, et `absentsDeLaVoieDurable` porte la distinction.
///
/// `CreatePostBody` porte lui-même le diagnostic :
///
/// > *« Ce type est un INVENTAIRE recopié à la main : rien n'y signale un champ
/// > absent — ni le compilateur, ni le schéma, ni le serveur, qui publie sans
/// > lui. »*
///
/// **Sept champs ont déjà été perdus à ce mètre.** Cinq sont réparés et portent
/// chacun leur commentaire disant pourquoi ils manquaient : `location`,
/// `discoverabilityPrecision`, `repostOfId`, `mobileTranscription`,
/// `storyEffects` (#4756), auxquels s'ajoute `mediaCaption` (#5142). Chaque
/// réparation a coûté une mesure à l'écran, parce que rien d'autre ne pouvait
/// la déclencher.
///
/// ## La forme retenue, et pourquoi c'est celle-là
///
/// Ce n'est **pas** un douzième témoin champ par champ. Il y en a déjà onze dans
/// `OutboxDispatcherCreatePostEncodingTests`, et ils n'ont attrapé aucune des
/// sept pertes : un témoin par champ ne peut, par construction, rien dire du
/// champ auquel personne n'a pensé.
///
/// C'est un **RECENSEMENT par réflexion** — `Mirror` sur une instance, la
/// définition de Swift lui-même pour « propriété stockée ». La même règle
/// qu'emploient déjà `SceneObjectFieldCensusTests` et
/// `CanvasV3ExhaustivityTests` sur les modèles d'objet : une seconde convention
/// en aurait fait deux.
///
/// > **Un inventaire humain se maintient à la main ; un recensement se maintient
/// > tout seul.** Le § 6 bis du modèle du composer a tiré cette leçon pour la
/// > CHARGE d'un objet et l'a appliquée en faisant RÉPANDRE les cinq branches du
/// > convertisseur passerelle. La chaîne de publication est la même forme, un
/// > étage plus haut, et personne ne l'y avait portée.
///
/// Détail : `docs/product/meeshy-composer-modele.md` § 6 bis-2.
final class PublishChainCensusTests: XCTestCase {

    // MARK: - Les inventaires, par réflexion

    private func champs<T>(_ instance: T) -> Set<String> {
        Set(Mirror(reflecting: instance).children.compactMap(\.label))
    }

    /// La voie EN LIGNE. Tous ses paramètres ont un défaut : l'instance nue
    /// suffit à énumérer ses champs.
    private func voieEnLigne() -> CreatePostRequest { CreatePostRequest() }

    /// La voie DURABLE. Son `init` mémberwise n'a **aucun** défaut — et c'est
    /// délibéré (règle 1 de `PublishIntent` : chaque site DÉCLARE ce qu'il
    /// publie). L'énumération les nomme donc tous, ce qui est exactement ce
    /// qu'on veut d'un recensement.
    private func voieDurable() -> CreatePostBody {
        CreatePostBody(
            content: nil, mediaIds: nil, visibility: "PUBLIC",
            originalLanguage: nil, type: nil, moodEmoji: nil,
            audioUrl: nil, audioDuration: nil, visibilityUserIds: nil,
            location: nil, mentions: nil, discoverabilityPrecision: nil,
            repostOfId: nil, mobileTranscription: nil, storyEffects: nil,
            mediaCaption: nil, mediaAlt: nil, allowSoundExtraction: nil,
            commentsDisabled: nil, communityId: nil
        )
    }

    /// **Renommages à la traversée.** Un champ peut voyager sous un autre nom
    /// d'un maillon à l'autre — le recensement doit le SAVOIR, sinon il compte
    /// une perte là où il n'y a qu'un alias.
    ///
    /// Vide entre les deux corps : ils partagent le vocabulaire du fil. Le seul
    /// renommage connu de la chaîne est en AMONT — `CreatePostPayload
    /// .attachmentIds` devient `mediaIds` au dispatch, un renommage INTERNE au
    /// client, documenté sur `OutboxDispatcher`. Il n'entre donc pas ici.
    private static let alias: [String: String] = [:]

    /// **Les champs du contrat que la voie DURABLE n'atteint pas** — et ils n'y
    /// manquent pas pour la même raison, ce qui change le correctif de chacun.
    ///
    /// **Réécrit le 2026-09-05, après `a372e2484e`.** Cette table s'appelait
    /// `sansTransportNiProducteur`, et le nom est devenu FAUX pour la moitié de
    /// son contenu le jour où le meuble a gagné une porte de texte alternatif.
    /// Le verdict n'a pas changé ; sa RAISON, si.
    ///
    /// | champ | producteur atteignable depuis le meuble | pourquoi il n'atteint pas la file |
    /// |---|---|---|
    ///
    /// **`mediaAlt` a QUITTÉ cette liste le 2026-09-05, dans la journée où il y
    /// était entré.** Il y est resté le temps d'un correctif : la voie durable
    /// le porte désormais de bout en bout — `ComposerDocumentDraft.mediaAlts` →
    /// `PublishIntent.document` (réaligné sur l'index de `localMedia`, comme les
    /// légendes) → `enqueuePostMedia` → `CreatePostPayload.mediaAlts` →
    /// `serverKeyedTexts` → `CreatePostBody.mediaAlt`.
    ///
    /// **`allowSoundExtraction` a QUITTÉ cette liste à son tour (#3996).** Il y
    /// était entré pour la raison inverse de `mediaAlt` — non pas « perdu en
    /// route » mais « aucune porte ne l'écrit sur cette voie »
    /// (la bascule ne vivait que dans l'atelier). La voie durable le
    /// porte désormais de bout en bout, elle aussi — `ComposerDocumentDraft
    /// .allowSoundExtraction` → `PublishIntent.document` →
    /// `enqueuePostMedia` → `CreatePostPayload.allowSoundExtraction` →
    /// `CreatePostBody.allowSoundExtraction`. La table reste VIDE plutôt que
    /// supprimée : elle documente la distinction pour le prochain champ qui
    /// s'y trouvera.
    ///
    /// > **Une justification de garde se périme comme un compte.** L'ancienne
    /// > disait « rien ne peut écrire ces deux champs » ; c'est resté vrai pour
    /// > `allowSoundExtraction` et c'est devenu faux pour `mediaAlt` sans que ce
    /// > fichier bouge — le verdict identique masquait le changement. Ce qui a
    /// > sauvé la table n'est pas un témoin : c'est d'avoir relu le commit
    /// > voisin qui ouvrait la porte.
    ///
    /// ## Ce que cette entrée a coûté et appris, en une journée
    ///
    /// Le matin, `mediaAlt` était rangé ici sous « rien ne l'écrit ». Un commit
    /// voisin (`a372e2484e`) a ouvert la porte de saisie, et la ligne est
    /// devenue fausse **sans que ce fichier bouge** : le verdict — « absent de
    /// la voie durable » — restait identique, seule sa RAISON avait changé.
    ///
    /// > **Une garde peut décrire correctement une perte à venir et ne pas la
    /// > voir arriver.** Sa condition de bascule (« le jour où un post portera
    /// > une description ») n'était vérifiée par aucun témoin — c'était de la
    /// > prose. Le seul témoin possible est celui qui COMPTE les champs, et il
    /// > était neutralisé par l'exemption même qui portait cette prose.
    ///
    /// Ce qui bloquait le correctif n'était aucun des quatre maillons : c'était
    /// un PONT manquant en amont. `applyContentMedia` frappe l'`objectId`,
    /// copie la source vers `tmp/<objectId>.<ext>` — et jetait la
    /// correspondance. Le meuble tient les alternatives par identifiant
    /// d'OBJET (la seule clé qui survive au remplacement d'un fichier sur la
    /// même scène) ; la voie durable réaligne par URL SOURCE. Les deux clés
    /// sont justes à leur étage, et un seul site connaissait les deux.
    ///
    /// > Reconstruire ce pont par l'ORDRE aurait tenu jusqu'au premier des
    /// > trois `continue` de cette boucle — que #4879 a rendus bruyants parce
    /// > qu'ils arrivent. L'alternative d'une photo serait passée sous la
    /// > suivante, en silence, sur le chemin dont on venait de rendre les
    /// > échecs visibles.
    ///
    /// Sur l'autre voie — celle de la SCÈNE, que prend une story — le champ
    /// voyage depuis le même jour : `publishStoryScene()` y posait
    /// `ComposerMediaAccessibility.empty`, la greffe n'étant câblée que sur la
    /// remise à l'atelier (`ComposerMediaAltDoorTests
    /// .test_chaqueRemiseDeLaCharge_passeParLaGreffe`).
    ///
    /// **La liste est VIDE depuis #3996**, et le reste comme ANCRE plutôt que
    /// de disparaître : aucun champ NEUF ne peut la rejoindre en silence, et y
    /// AJOUTER un exige de passer ici et de dire pourquoi. C'est
    /// l'interruption qui fait le travail, pas le nombre.
    ///
    /// Suivi : #5196 · le recensement face au CONTRAT : #5239.
    private static let absentsDeLaVoieDurable: Set<String> = []

    private func manquantsSurLaVoieDurable() -> Set<String> {
        let durable = champs(voieDurable())
        return champs(voieEnLigne())
            .subtracting(durable)
            .subtracting(Self.alias.keys.filter { durable.contains(Self.alias[$0]!) })
    }

    // MARK: - Le témoin qui compte

    /// **Aucun champ NEUF ne manque à la voie durable.**
    ///
    /// C'est le témoin qui aurait attrapé les sept pertes, et le seul qui puisse
    /// attraper la huitième : il ne connaît aucun champ en particulier.
    func test_aucunChampNeuf_neManqueALaVoieDurable() {
        let nouveaux = manquantsSurLaVoieDurable()
            .subtracting(Self.absentsDeLaVoieDurable)

        XCTAssertTrue(
            nouveaux.isEmpty,
            """
            \(nouveaux.sorted().joined(separator: ", ")) : ce champ existe sur la voie EN LIGNE \
            (`CreatePostRequest`) et pas sur la voie DURABLE (`CreatePostBody`) — celle que prend \
            TOUT post du meuble. Les deux frappent le MÊME schéma serveur : ce n'est donc pas une \
            différence de contrat.

            DEUX questions, dans cet ordre, et elles n'ont pas le même correctif :

            1. Un site atteignable depuis le meuble peut-il ÉCRIRE ce champ ? Si non, le porter \
               seul fabriquerait un champ INERTE — il faut d'abord une PORTE. Inscris-le alors \
               dans `absentsDeLaVoieDurable` avec son producteur et l'endroit où il est monté.
            2. Si oui, c'est une PERTE, et elle est silencieuse : ni le compilateur, ni le schéma, \
               ni le serveur ne la signalent. Porte le champ sur les quatre maillons — \
               `PublishIntent` → `OfflineQueue.enqueuePostMedia` → `CreatePostPayload` → \
               `CreatePostBody`.

            Une exemption est une DÉCISION, jamais un constat.
            """
        )
    }

    /// **La liste des champs ABSENTS de la voie durable est EXACTE.**
    ///
    /// Le pendant du témoin ci-dessus, et il tombe dans l'autre sens : réparer
    /// un champ rend ce témoin rouge, ce qui oblige à venir retirer son nom —
    /// et donc à relire la RAISON inscrite en face, qui est ce qui se périme
    /// le plus vite dans cette table.
    /// C'est voulu — une liste de défauts qu'on peut vider sans la relire
    /// redevient un inventaire à tenir à la main, exactement ce que ce fichier
    /// existe pour supprimer.
    func test_laListeDesAbsentsDeLaVoieDurable_estExacte() {
        XCTAssertEqual(
            manquantsSurLaVoieDurable(), Self.absentsDeLaVoieDurable,
            """
            La liste épinglée ne décrit plus la réalité. Si un champ a été RÉPARÉ — porte OUVERTE \
            et transport posé —, retirer son nom de `absentsDeLaVoieDurable` (et fermer sa part \
            de #5196). S'il a été AJOUTÉ, lire le \
            message du témoin voisin avant d'y toucher.
            """
        )
    }

    /// **Le recensement des deux corps est le compte réel.**
    ///
    /// Ce témoin ne compare rien : il INTERROMPT. Un champ ajouté à l'un des
    /// deux corps le fait rougir en nommant le nouveau compte, et la question
    /// qu'il pose est celle que les sept pertes n'ont jamais eu l'occasion de
    /// se voir poser : *ce champ traverse-t-il l'autre voie ?*
    func test_leRecensementDesDeuxCorps_estLeCompteReel() {
        // **19 depuis #16541 : `commentsDisabled`** (relevé #16585). Sur cette
        // voie il n'a aucun producteur, et c'est juste : elle ne sert plus que
        // la feuille du fil et le son emprunté, qui n'offrent pas le choix. Il
        // ne s'offre qu'au meuble, qui part par la voie durable. `nil` omet la
        // clé, et l'absence vaut « ouvert ».
        // **20 depuis #21455 : `communityId`.** Il traverse aussi la voie
        // DURABLE, et il y naît en amont : `ComposerIntent.communityId` (la porte
        // de l'onglet Publications) → `PublishIntent.document` →
        // `enqueuePostMedia` → `CreatePostPayload.communityId`, recopié par
        // `withUploadedMedia`.
        // **21 depuis le 2026-12-06 : `originPosition`** (la ville d'origine, #22373). Il traverse la voie
        // DURABLE : `PublicationOriginLocator.cachedOrigin()` le relève sans attente à la mise en file, le
        // dispatcher le recopie (`OutboxDispatcher+Publications`, `PublicationOriginRule.resolved`) et, si la
        // ligne n'en portait pas (médias, lignes anciennes), le relève au départ. `CreatePostBody.originPosition`.
        // **22 depuis #22821 : `allowKeeping`.** Il traverse la voie DURABLE et naît en amont : le ⋯ du meuble
        // → `ComposerDocumentDraft.allowingKeeping` → `PublishIntent.allowingKeeping` → `enqueuePostMedia` →
        // `CreatePostPayload.allowKeeping`, recopié par `withUploadedMedia`.
        XCTAssertEqual(champs(voieEnLigne()).count, 22,
                       "`CreatePostRequest` (voie EN LIGNE) a changé de taille — ce champ neuf "
                       + "traverse-t-il la voie DURABLE ?")
        // 17 depuis le 2026-09-05 : `mediaAlt`. Il ne NAÎT pas ici — il vient
        // des quatre maillons amont, chacun ajouté dans le même lot
        // (`ComposerDocumentDraft.mediaAlts` → `PublishIntent.document` →
        // `enqueuePostMedia` → `CreatePostPayload.mediaAlts`), et c'est
        // exactement la question que ce compte pose.
        //
        // **18 depuis le 2026-09-10 : `allowSoundExtraction`** (relevé #6011).
        // Même réponse, vérifiée maillon par maillon avant d'abaisser la
        // référence — `ComposerDocumentRules:592` (le draft le déclare) →
        // `ComposerDocumentDurablePublisher:83` (draft → intent) →
        // `MutationPayloads:529` (le payload durable le porte) →
        // `OfflineQueue+PostMediaProgress:101` (la file le transporte). Il ne
        // naît pas ici.
        //
        // **Le symptôme qui a trahi le lot précédent** : `voieDurable()`
        // construisait DÉJÀ ses dix-huit arguments — il fallait bien que le
        // fichier compile — pendant que l'attendu restait à dix-sept. Ajuster
        // le constructeur d'un cliquet sans répondre à sa question, c'est le
        // faire taire sans l'écouter ; il ne reste alors qu'un rouge que
        // personne ne sait plus lire.
        //
        // **19 depuis le 2026-11-07 : `commentsDisabled`** (#16541, relevé
        // #16585). La première réponse à ce compte a été NON : le champ
        // naissait ici, relu d'un registre `UserDefaults` à côté de la ligne,
        // borné à 64 entrées et sans transaction commune avec elle. Il suit
        // désormais les quatre maillons — `ComposerDocumentDraft
        // .closingComments` → `ComposerDocumentLookBake` →
        // `PublishIntent.document` → `enqueuePostMedia` → `CreatePostPayload`,
        // recopié par `withUploadedMedia` qui réécrit la ligne pendant
        // l'envoi. Et en amont de la file, le brouillon rouvert le relit de
        // `ComposerAutosaveSnapshot` : sans lui, « Rouvrir en brouillon »
        // republiait ouvert sous un nouvel identifiant.
        // **21 depuis le 2026-12-06 : `originPosition`** — la réponse est la même que celle de la voie en ligne
        // juste au-dessus : il vient de la mise en file (`cachedOrigin`) ou du départ (dispatcher), jamais d'ici.
        // **22 depuis #22821 : `allowKeeping`** — il vient des quatre maillons nommés juste au-dessus.
        XCTAssertEqual(champs(voieDurable()).count, 22,
                       "`CreatePostBody` (voie DURABLE) a changé de taille — ce champ neuf "
                       + "vient-il des quatre maillons amont, ou naît-il ici ?")
    }
}
