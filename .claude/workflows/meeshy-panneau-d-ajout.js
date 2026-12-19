export const meta = {
  name: 'meeshy-panneau-d-ajout',
  description:
    "Chantier #22411 « le (+) et la porte Ajouter d'une scène ouvrent le même panneau d'ajout, Kernel compris » (planche docs/product/panneau-d-ajout-vue-finale.md, milestone #322) : UNE chaîne par session (ios d'abord, puis serveur, android, web). Lot après lot : issue ouverte ou retrouvée, développement par meeshy-issues-dev (TDD, revue, audit des lots sensibles, preuve CI par workflow_dispatch, PR vers dev), guichet de fusion (dev fusionnée dans la branche, gardes rejouées, fusion, issue fermée avec sa preuve). Android et web ne partent sur un lot qu'une fois son jumeau iOS fusionné.",
  whenToUse:
    "Lancer ou reprendre le panneau d'ajout et le Kernel dans une session par plateforme. Args : { plateforme ('ios' par défaut | 'serveur' | 'android' | 'web'), attribution (lignes de pied de commit de la session ; défaut aucune), seulement [clés], sauter [clés], fusionner (true), milestone (322), chantier (22411), repo ('/home/user/meeshy'), base ('dev'), essais (2), qualite ('extra' par défaut : opus en effort maximal pour développer, relire, corriger et fusionner | 'standard'), syncMinutes (5) }.",
  phases: [
    { title: 'Ouvrir', detail: 'retrouve ou ouvre la sous-issue de chaque lot de la chaîne' },
    { title: 'Développer', detail: 'un lot à la fois, par le workflow meeshy-issues-dev' },
    { title: 'Fusionner', detail: 'guichet : dev dans la branche, gardes sur l arbre fusionné, fusion, clôture' },
  ],
}

// ---------------------------------------------------------------------------
// PARAMÈTRES
// ---------------------------------------------------------------------------
const A = args && typeof args === 'object' ? args : {}
const P = typeof A.plateforme === 'string' && A.plateforme ? A.plateforme : 'ios'
const REPO = typeof A.repo === 'string' && A.repo ? A.repo : '/home/user/meeshy'
const GH = 'isopen-io/meeshy'
const BASE = typeof A.base === 'string' && A.base ? A.base : 'dev'
const CHANTIER = Number.isInteger(A.chantier) ? A.chantier : 22411
const MILESTONE = Number.isInteger(A.milestone) ? A.milestone : 322
const FUSIONNER = A.fusionner !== false
const ESSAIS = Number.isInteger(A.essais) && A.essais >= 0 ? A.essais : 2
const ATTR = typeof A.attribution === 'string' ? A.attribution.trim() : ''
const SAUTER = new Set(Array.isArray(A.sauter) ? A.sauter : [])
const SEULEMENT = new Set(Array.isArray(A.seulement) ? A.seulement : [])
const QUALITE = A.qualite === 'standard' ? 'standard' : 'extra'
const SYNC_MIN = Number.isInteger(A.syncMinutes) && A.syncMinutes > 0 ? A.syncMinutes : 5

const PLANCHE = 'docs/product/panneau-d-ajout-vue-finale'
const DOC = `${PLANCHE}.md`

// ---------------------------------------------------------------------------
// LES CHEMINS DE CHAQUE CHAÎNE — la règle qui rend la fusion sans conflit
// ---------------------------------------------------------------------------
const CHEMINS = {
  serveur: ['services/gateway/', 'packages/shared/'],
  ios: ['apps/ios/', 'packages/MeeshySDK/'],
  android: ['apps/android/'],
  web: ['apps/web/'],
}
const REGLE_CHEMINS = p => `CHEMINS DE LA CHAÎNE « ${p} » : tu n'écris QUE sous ${CHEMINS[p].map(c => `\`${c}\``).join(' et ')}. ` +
  `Aucun fichier d'une autre chaîne (${Object.keys(CHEMINS).filter(k => k !== p).map(k => CHEMINS[k].join(', ')).join(' ; ')}), ` +
  `rien sous \`${PLANCHE}/\`, \`docs/product/kit/\` ni \`.claude/\`. ` +
  (p === 'ios'
    ? `Exception unique : la chaîne iOS est la RÉFÉRENCE, elle seule pose les vecteurs de recette \`docs/product/kit/K<nn>-<Nom>.vectors.json\` de ses composants. `
    : `Les vecteurs \`docs/product/kit/K<nn>-*.vectors.json\` se LISENT s'ils sont déjà sur ${BASE} ; sinon prends les mesures de la fiche de la planche, et dis-le dans la PR. `) +
  `S'il te faut un changement hors de tes chemins (un type partagé, une route, une clé), tu ne l'écris pas : tu ouvres une issue pour la chaîne concernée et tu gardes ton lot rétrocompatible (champ absent ⇒ ancien comportement).`


const COMMUN = `Chantier #${CHANTIER}. Lis d'abord \`${DOC}\` (ce que la directive tranche, les neuf lois, l'index des écrans, ce qui est remplacé, ce que le code iOS donne déjà) puis les sources que ton lot cite sous \`${PLANCHE}/src/\` (balisage HTML des planches : disposition, hiérarchie, états, libellés). ` +
  `La planche du 2026-12-04 \`docs/product/kernel-attachements/\` (\`conception.md\` et \`planche/*.dc.html\`) reste en vigueur pour le Kernel (N0–N16), ses alertes (E1–E5, W1) et les destinations (D), avec les amendements du § 16 de sa conception ; l'écran F (\`${PLANCHE}/src/Fusion.dc.html\`) dit le sort de chaque idée : AUCUNE ne se perd. ` +
  `Conformité = disposition, hiérarchie, états et gestes ; polices, rayons et teintes viennent du design system de la plateforme. ` +
  `Règles : on EXTRAIT avant de créer (le jumeau le plus complet du code DEVIENT le composant) ; K56 \`MeeshyAddPanel\` est un composant de kit agnostique (aucun singleton Meeshy, l'hôte lui passe onglets, genres, plafond, verbe) ; l'orchestration (quel onglet, quelle source) reste côté app. ` +
  `NE RÉIMPLÉMENTE RIEN DE CE QUI EXISTE : le document liste ce que le code iOS donne déjà (§ « Ce que le code iOS donne déjà », § « Le Kernel iOS aujourd'hui ») et la planche G nomme les sites à étendre (MessageActionVerb, MessageActionResolver, MessagePieceMenu, MediaSaveDestination, MediaSaveCoordinator, RecentMediaCell, KernelIncoming, KernelVaultModel, ComposerDrawerPager, ComposerAttachmentOffer, RecentMediaStrip, SourcesSheet, KernelAddView) ; vérifie aussi les lots DÉJÀ fusionnés de ce chantier sur ${BASE} (\`gh api -X GET search/issues -f q='repo:${GH} is:issue is:closed "clé de lot :" in:body'\`) et pars de ce qu'ils ont livré. ` +
  `AUCUNE RÉGRESSION DE FEATURE : ce que le code porte et que la planche ne montre pas se garde, à la place la plus sobre. Cache d'abord, optimiste, hors ligne en lecture. Rétrocompatible : un ancien client marche contre le nouveau serveur, et l'inverse.`

const NOM = { ios: 'iOS', android: 'Android', web: 'Web' }
const PREUVE = {
  ios: 'Preuve : `./apps/ios/meeshy.sh test` n\'existe pas en session cloud ; les gardes de texte tournent en local (check_house_rules.sh, check_cohesion_budget.sh, check_test_registration.sh, check-accent-color-hardcoding.mjs, projet Xcode régénéré) et la compilation plus les tests se prouvent par workflow_dispatch de ios.yml au SHA de tête.',
  android: 'Preuve : workflow_dispatch de android.yml (assembleDebug + testDebugUnitTest) au SHA de tête ; gardes locales du dépôt avant.',
  web: 'Preuve : suite complète depuis `apps/web`, build, cliquets et gate de poids, en local dans le conteneur.',
  serveur: 'Preuve : `bun run test:coverage` du gateway et tests de `packages/shared`, en local (parité bun de la CI).',
}

// ---------------------------------------------------------------------------
// LES LOTS — l'ordre est l'ordre de dépendance ; une chaîne s'arrête au premier lot non fusionné.
// `attend` : clé d'un lot d'une AUTRE chaîne dont l'issue doit être fermée avant de partir.
// iOS est la référence : un lot Android ou web attend son jumeau iOS (règle posée dans le déroulé).
// ---------------------------------------------------------------------------
const CLIENT = [
  { cle: 'panneau-socle', vues: ['Main'],
    titre: p => `${NOM[p]} : le (+) déplie sous la barre un panneau d'ajout à neuf onglets en bas et filtres en haut, et les onglets existants y passent sans rien perdre`,
    quoi: 'LE SOCLE. K56 `MeeshyAddPanel` (kit) : deux présentations (intégrée sous la barre à la place du clavier, feuille basse), rangée d\'onglets EN BAS en chips qui glissent avec la pastille qui suit le doigt, rangée de chips de filtre EN HAUT fournie par l\'onglet, glissement horizontal entre onglets, poignée (haut agrandit, bas ferme), POIGNÉE DE DÉFILEMENT RAPIDE à droite de toute liste longue (l\'onglet fournit ses repères : date, période, lettre, pack ; une bulle annonce le repère courant ; VoiceOver : action réglable qui saute de repère en repère), sélection numérotée cumulée entre onglets, plafond et verbe fournis par l\'hôte. En conversation : les neuf onglets Récents · Galerie · Fichiers · Stickers · Sondage · Position · Contact · Emoji · Meeshy, filtrés par l\'offre de l\'hôte (loi 3) ; Stickers, Emoji, Sondage et Position reprennent EXACTEMENT ce que font aujourd\'hui leurs onglets ou tuiles ; Contact liste amis, contacts et conversations à partager (reprend la tuile Contact, poignée par lettre) ; Récents montre provisoirement la bande des médias récents ; Galerie, Fichiers et Meeshy montrent provisoirement leur contenu actuel (bande récente, sélecteur système, feuille Sources) — les lots suivants les remplacent. Le choix rejoint la zone d\'attachement, le panneau reste ouvert, le (+) porte le compte. Caméra en haut à droite et micro dans le champ inchangés. iOS : `ComposerDrawerPager`, `ComposerDrawerTabs`, `ComposerAttachmentOffer` deviennent K56 et son offre ; l\'ancien onglet « Plus » disparaît. Témoins : l\'offre de chaque hôte (conversation chiffrée, invité, commentaire) rend les bons onglets ; aucune tuile morte.' },
  { cle: 'galerie', vues: ['Main'],
    titre: p => `${NOM[p]} : l'onglet Galerie montre Récents, Favoris, Vidéos, Images et les collections de la pellicule, celles de même nom fusionnées en une`,
    quoi: 'P2. Chips fixes Récents · Favoris · Vidéos · Images, puis les collections de l\'utilisateur ; deux collections de même nom (album iCloud, partagé, local) n\'en font qu\'une, sans doublon d\'élément. État « accès limité » avec le bouton système pour élargir (S4). Grille paresseuse, vignettes en cache, sélection numérotée, poignée de défilement rapide par date (années, mois) à droite, plein écran par la poignée du haut. La loi de fusion des collections est une fonction pure testée.' },
  { cle: 'recents-usage', vues: ['Main'],
    titre: p => `${NOM[p]} : l'onglet Récents liste tout ce qui se partage — images, conversations, amis, contacts, scènes, réels, sons, stickers, fichiers — rangé selon l'usage, chaque section ouvrant tout son type`,
    quoi: 'P1. Un journal LOCAL d\'usage (ce qui a été joint, posé ou inséré, par genre, borné, sans réseau) alimente les sections ; leur ordre suit la fréquence d\'usage récente par genre (fonction pure testée, départage stable). Genres : images, vidéos, conversations, amis, contacts, scènes, publications, réels, sons, stickers, emojis, fichiers (tout ce qui se partage). Chips Tout · Images · Conversations · Amis · Contacts · Scènes · Réels · Sons · Stickers · Fichiers. LA PREMIÈRE TUILE de chaque section est le raccourci « Tout » qui ouvre tout le contenu de ce type (son onglet ou sa vue complète). Poignée de défilement par période (Aujourd\'hui, Hier, Cette semaine, ce mois, mois précédents). Un contenu protégé ne s\'y inscrit jamais.' },
  { cle: 'fichiers', vues: ['Main'],
    titre: p => `${NOM[p]} : l'onglet Fichiers montre en tête les documents et sons déjà passés par Meeshy, et « Parcourir » ouvre le sélecteur du système`,
    quoi: 'P3. Chips Récents · PDF · Sons · Documents · Archives · Parcourir… ; la liste vient des pièces envoyées et reçues (cache local, puis route existante de recherche d\'attachments ; jamais un contenu protégé). « Parcourir… » ouvre le sélecteur du système et revient au panneau. Poignée de défilement par date.' },
  { cle: 'meeshy-espace', vues: ['Main', 'Meeshy-Kernel'],
    titre: p => `${NOM[p]} : l'onglet Meeshy réunit mes scènes, stories, réels, publications, les médias de mes conversations, mes audios et documents, cherchables par publication`,
    quoi: 'P4 et K4. Chips Scènes · Stories · Réels · Publications · Conversations · Médias · Audios · Documents · Kernel ; recherche dans ses publications ; sections par publication, poignée de défilement par date ; un média choisi part avec sa référence (« Extrait de ma story du 2 déc. », S3c), la scène entière en carte. Reprend le contenu de la feuille Sources (Scènes, Conversations) et les routes existantes (`GET /me/media-library`, `GET /attachments/search`, mes stories). Ouvert hors composition (poignée tirée, ou depuis le profil), l\'espace finit par les quatre destinations D : Envoyer, Publier, Garder, Enregistrer.' },
  { cle: 'kernel-durcissement', vues: ['Garder-Kernel'], sensible: true,
    titre: p => `${NOM[p]} : le Kernel tient sa promesse — rien n'est écrit en clair, quitter révoque la session, et chaque écran N1 à N14 rend l'état que la conception décrit`,
    quoi: 'AVANT toute nouvelle porte vers le Kernel. Solde le relevé « Le Kernel iOS aujourd\'hui » du document (table et défauts transverses), en TDD : (1) aucun fichier déchiffré sur disque — la source Kernel remet des données en mémoire ou un fichier détruit dès sa consommation, jamais `tmp/sources/` qui survit ; (2) quitter un hôte du Kernel appelle `lock()` (révocation serveur), pas seulement `forgetKeys()` ; (3) le compteur réel d\'essais pour un code de catégorie, N5 compris ; « Annuler » de N5 revient au pavé sans fermer l\'hôte ; N4 repasse en verrouillé à l\'échéance ; (4) N11 dit chaque échec et garde l\'élément, noms de photos lisibles, identifiants stables ; (5) `reRegister` passe par le client injecté ; `delete()` n\'évince que la vignette supprimée ; (6) N1 refuse la date de naissance, N2 dit la destruction au 10e échec ; S7 dit si la cible est chiffrée ou non ; (7) témoins de `KernelVaultModel` par un client OPAQUE simulé. Sur Android et web : les mêmes propriétés, prouvées sur leur coffre, si #21489 est fermée.' },
  { cle: 'kernel-panneau', vues: ['Meeshy-Kernel'], sensible: true,
    titre: p => `${NOM[p]} : le Kernel s'ouvre dans l'onglet Meeshy sans cadenas, se verrouille dès qu'on en sort, et un dossier à code reste ouvert une minute après en être sorti`,
    quoi: 'K1 à K3. Le chip Kernel montre le pavé dans le panneau (rien de visible avant le code : ni nombre, ni vignette). Aucun cadenas affiché. LOI DE VERROUILLAGE, type pur testé : quitter le Kernel (autre chip, autre onglet, panneau ou feuille fermés, app en arrière-plan) verrouille TOUT aussitôt et efface le cache mémoire des vignettes ; sortir d\'un dossier à code propre en restant dans le Kernel le garde ouvert 60 s, puis il redemande son code ; y revenir avant la minute ne redemande rien. Le réglage « verrouillage automatique » de N12 disparaît (rétrocompatible : une valeur stockée est ignorée). « Ajouter au Kernel » prend aussi dans Galerie, Fichiers, caméra et l\'espace Meeshy. L\'échelle d\'échecs, les alertes et la destruction ne changent pas. Avant de joindre ou de poser un élément du Kernel : l\'avertissement de sortie S7.' },
  { cle: 'garder-dans-kernel', vues: ['Meeshy-Kernel'], sensible: true,
    titre: p => `${NOM[p]} : une story, un réel, une publication ou un seul de leurs médias se garde dans le Kernel depuis l'espace Meeshy`,
    quoi: 'K4 et la destination D « Garder ». Depuis l\'espace Meeshy plein écran, « Garder » chiffre sur l\'appareil la sélection (médias de mes scènes, médias de mes conversations non protégés) et la range dans la catégorie déduite du type ; un contenu protégé ou la scène d\'un autre ne se garde jamais (droits d\'origine, § 13). N15 (pièce reçue) et N16 (depuis le composer) gardés. Toast unique pour un lot.' },
  { cle: 'ajouter-au-kernel-partout', vues: ['Garder-Kernel'], sensible: true,
    titre: p => `${NOM[p]} : « Ajouter au Kernel » est dans l'appui long et le « ⋯ » de chaque image, vidéo, document, son et publication qu'on peut enregistrer`,
    quoi: 'G1 à G8, loi 9. UN verbe : `keepInKernel` dans `MessageActionVerb` (« Ajouter au Kernel »), offert par `MessageActionResolver.candidates` et `MessagePieceMenu.actions` juste après « Enregistrer », sous la même garde (`exits.offers(.save)`, pièce non protégée) ET seulement si le Kernel est disponible ; `MediaSaveDestination.kernel` le met dans toutes les feuilles « Enregistrer » (galerie de conversation, plein écran audio, visualiseur de document, posts, réels, stories, hub des médias) ; `RecentMediaCell` et la Galerie du panneau l\'ajoutent sous Ajouter · Sélectionner · Éditer, la barre de sélection porte « Kernel ». La feuille G6 consomme `KernelIncoming` : catégorie déduite du type, pavé du code si fermé, chiffrement sur l\'appareil puis envoi en file, toast G7, échec dit. Publication à plusieurs médias : « toute la publication » ou « ce média ». Chaque `switch` sur les énumérations d\'action gère le cas (overlay, menu natif d\'édition, offre de ligne pour VoiceOver). Contenu protégé : jamais (témoin par forme de protection). Conversation chiffrée de bout en bout : offert, rien ne transite en clair par le serveur.' },
  { cle: 'scene-feuille', vues: ['Scene-Ajout'],
    titre: p => `${NOM[p]} : la porte « Ajouter » d'une story, d'une publication ou d'un réel ouvre le même panneau en feuille, et ce qu'on y choisit se pose sur la scène`,
    quoi: 'C1 et C2. Le rail du composer de scène ouvre K56 en feuille sur l\'onglet voulu (Média → Galerie, Son → Meeshy/Audios avec « Créer un son » en tête et le chip « Sons Meeshy », Sticker → Stickers) ; l\'offre de l\'hôte scène exclut Sondage tant que la scène ne sait pas le poser. Geste final « Poser (n) » : image et vidéo en calques, son en son de la scène, document en chip (lot suivant). Le Kernel s\'y ouvre et s\'y verrouille comme partout ; avertissement S7 avant de poser. Les anciennes feuilles (photothèque seule, Création audio, stickers) restent joignables tant que ce lot n\'est pas recetté.' },
  { cle: 'scene-document-chip', vues: ['Scene-Ajout'], attend: 'serveur-document-sur-scene',
    titre: p => `${NOM[p]} : un PDF ou tout autre document se pose sur une scène en chip cliquable, et le toucher ouvre le document sans perdre la story`,
    quoi: 'C3 et C4. Un document choisi dans le panneau se pose en chip (type + nom), calque déplaçable et redimensionnable comme le chip de lien. À la lecture, toucher le chip met la story en pause et ouvre la visionneuse de documents existante par-dessus ; la fermer reprend la story. Contrat serveur : lot `serveur-document-sur-scene` ; un ancien client qui ne connaît pas l\'objet le voit en lien (repli servi par le serveur).' },
  { cle: 'retrait-ancien', vues: ['Fusion', 'Existant'],
    titre: p => `${NOM[p]} : la feuille Sources modale et les anciennes portes d'ajout se retirent, plus rien ne s'ajoute hors du panneau`,
    quoi: 'DÉCOMMISSION, en dernier. Vérifie ligne à ligne l\'écran F : chaque idée a sa place livrée sur cette plateforme ; sinon NE RETIRE RIEN, ouvre l\'issue de ce qui manque et rends le lot bloqué. Puis retire la feuille Sources modale, l\'onglet « Plus », les feuilles d\'ajout dédiées de la scène, leurs clés de catalogue orphelines et leurs témoins devenus sans objet.' },
]

const SERVEUR = [
  { cle: 'serveur-document-sur-scene',
    titre: 'Serveur : une story, une publication ou un réel porte un document en chip, servi aux nouveaux clients et en lien aux anciens',
    quoi: 'Le modèle de scène accepte un objet « document » (référence d\'attachment, nom, type MIME, taille, position, échelle) validé par Zod dans `packages/shared` ; la passerelle le sert aux clients qui l\'annoncent et rend aux anciens le même objet sous forme de lien vers le document (rétrocompatible, aucun champ retiré). Contrôle d\'accès : le document suit l\'audience de la scène. Sans migration de données (champ optionnel).' },
  { cle: 'serveur-recherche-mes-medias',
    titre: 'Serveur : je retrouve mes médias par le texte de leurs publications, et chaque média dit de quelle scène il vient',
    quoi: '`GET /me/media-library` gagne `q` (texte de la publication ou de la story, légende, hashtags, normalisé, borné), le filtre de genre (image, vidéo, audio, document) et rend pour chaque média sa référence d\'origine (`postId`, type, date). Pagination par le décodeur commun ; témoins de route (#21607). Uniquement les scènes de l\'appelant.' },
]

const lotsDe = p => p === 'serveur'
  ? SERVEUR.map(l => ({ cle: l.cle, titre: l.titre, sensible: true, attend: null, jumeau: null,
      notes: `${COMMUN}\n\n${l.quoi}\n\n${REGLE_CHEMINS(p)}\n${PREUVE[p]}` }))
  : CLIENT.map(l => ({ cle: `${p}-${l.cle}`, titre: l.titre(p), sensible: !!l.sensible,
      attend: l.attend || null, jumeau: p === 'ios' ? null : `ios-${l.cle}`,
      notes: `${COMMUN}\n\n${l.quoi}\nÉcrans à reproduire : ${l.vues.map(v => `\`${PLANCHE}/src/${v}.dc.html\``).join(', ')}. ${p === 'ios'
        ? 'iOS est la RÉFÉRENCE des deux autres plateformes : ce que tu tranches ici, dis-le dans la PR et dans l\'issue.'
        : `La référence est le lot iOS jumeau \`ios-${l.cle}\`, déjà fusionné sur ${BASE} : lis sa PR et son code, reproduis ses états, ses gestes et ses libellés ; transpose seulement ce que la plateforme impose (retour système, sélecteurs natifs).${['kernel-durcissement', 'kernel-panneau', 'garder-dans-kernel', 'ajouter-au-kernel-partout'].includes(l.cle) ? ' Si le coffre My Kernel n\'est pas encore servi sur cette plateforme (#21489 ouverte ; sur Android, il l\'est dès que le lot `android-kernel-coffre` du workflow meeshy-android-kernel-attachements est fusionné), n\'écris rien : rends le lot bloqué en le disant.' : ''}`}\n\n${REGLE_CHEMINS(p)}\n${PREUVE[p]}` }))

// ---------------------------------------------------------------------------
// DÉROULÉ
// ---------------------------------------------------------------------------
if (!CHEMINS[P]) {
  return { erreur: `args.plateforme obligatoire : 'serveur', 'ios', 'android' ou 'web' (reçu : ${JSON.stringify(A.plateforme)}). Une session par chaîne.` }
}
const TOUS = lotsDe(P)
const LOTS = TOUS.filter(l => !SAUTER.has(l.cle) && (!SEULEMENT.size || SEULEMENT.has(l.cle)))
log(`Qualité « ${QUALITE} », synchronisation avec ${BASE} toutes les ~${SYNC_MIN} min, au début de chaque étape et avant chaque push`)
log(`Chaîne « ${P} » : ${LOTS.length} lot(s) sur ${TOUS.length} — ${LOTS.map(l => l.cle).join(', ')} — ${FUSIONNER ? 'fusion lot après lot' : 'PR laissées ouvertes'}`)

phase('Ouvrir')
const NUMS = {
  type: 'object',
  properties: { lots: { type: 'array', items: { type: 'object', properties: { cle: { type: 'string' }, n: { type: 'number' }, etat: { type: 'string', enum: ['ouverte', 'fermée'] }, cree: { type: 'boolean' } }, required: ['cle', 'n', 'etat', 'cree'] } } },
  required: ['lots'],
}
NUMS.properties.deps = { type: 'array', items: { type: 'object', properties: { cle: { type: 'string' }, n: { type: 'number' }, etat: { type: 'string', enum: ['ouverte', 'fermée', 'absente'] } }, required: ['cle', 'n', 'etat'] } }
const DEPS = [...new Set(LOTS.flatMap(l => [l.attend, l.jumeau]).filter(Boolean))]
const ouvertes = await agent(`Dépôt \`${GH}\`, clone dans \`${REPO}\`. Chantier #${CHANTIER}. Pour CHAQUE lot ci-dessous, retrouve sa sous-issue ou ouvre-la. Ne développe rien.

Lots (clé — titre exact de l'issue) :
${LOTS.map(l => `- ${l.cle} — ${l.titre}`).join('\n')}

Méthode, lot par lot :
1. Cherche une issue qui porte déjà la clé : \`gh api -X GET search/issues -f q='repo:${GH} is:issue "clé de lot : <clé>" in:body'\` (\`gh\` ne sert QU'À cette recherche ; attends 3 s entre deux recherches). Si elle existe, rends son numéro et son état (ouverte ou fermée), \`cree: false\`.
2. Sinon ouvre-la avec l'outil GitHub MCP \`issue_write\` (charge-le par ToolSearch : \`select:mcp__github__issue_write\`), méthode \`create\`, \`parent_issue_number: ${CHANTIER}\`${MILESTONE ? '' : ''}, titre = le titre exact ci-dessus, corps :
   « ## Contexte » (2 phrases : le chantier #${CHANTIER}, la planche \`${DOC}\`, ce que ce lot livre) ; « ## Preuve » (les gates de la plateforme et la CI au SHA de tête) ; « ## Critère de fin » (le résultat du titre est vrai ; \`${BASE}\` fusionnée dans la branche, ses corrections gardées, gardes rejouées sur l'arbre fusionné ; issue fermée par la PR) ; « ## Dimensions visées » (3 à 5 des treize dimensions du CLAUDE.md racine, celles qui comptent pour ce lot) ; « ## Source » (\`${DOC}\`, \`.claude/workflows/meeshy-panneau-d-ajout.js\`) ; puis une ligne seule « clé de lot : <clé> » ; puis le pied « --- » et « _Generated by [Claude Code](https://claude.ai/code)_ ».
   ${MILESTONE ? `Puis rattache-la au milestone ${MILESTONE} (\`issue_write\`, méthode \`update\`, \`milestone: ${MILESTONE}\`).` : 'Aucun milestone à poser (le porteur ne l\'a pas encore créé).'}
3. Rends la liste complète : une entrée par lot.
4. DÉPENDANCES (aucune création, recherche seule) : pour chacune de ces clés d'autres chaînes, rends dans \`deps\` son numéro et son état, ou \`n: 0, etat: 'absente'\` si aucune issue ne la porte : ${DEPS.length ? DEPS.join(', ') : '(aucune)'}.`, { label: `ouvrir:${P}`, phase: 'Ouvrir', schema: NUMS })

if (!ouvertes) return { erreur: 'ouverture des issues perdue : relancer', chaine: P }
const num = Object.fromEntries(ouvertes.lots.map(x => [x.cle, x]))
const dep = Object.fromEntries((ouvertes.deps || []).map(x => [x.cle, x]))
const bloquePar = l => [l.attend, l.jumeau].filter(Boolean).find(k => !dep[k] || dep[k].etat !== 'fermée') || null

const GUICHET = {
  type: 'object',
  properties: { fusionne: { type: 'boolean' }, sha: { type: 'string' }, devContenu: { type: 'string' }, raison: { type: 'string' }, horsChemins: { type: 'array', items: { type: 'string' } } },
  required: ['fusionne', 'raison'],
}
const guichet = (l, pr) => agent(`GUICHET DE FUSION — chaîne « ${P} », lot « ${l.cle} », PR #${pr.pr} de \`${GH}\` (issue #${num[l.cle].n}), clone \`${REPO}\`. Tu fusionnes cette PR dans \`${BASE}\` SANS CONFLIT, ou tu dis pourquoi tu ne le fais pas. Charge les outils GitHub MCP par ToolSearch (\`pull_request_read\`, \`merge_pull_request\`, \`issue_write\`, \`add_issue_comment\`, \`actions_run_trigger\`, \`actions_list\`).

1. Relève la PR : branche de tête, état, fichiers modifiés. ${REGLE_CHEMINS(P)} Si un fichier modifié sort de ces chemins, NE FUSIONNE PAS : rends \`fusionne: false\`, la liste dans \`horsChemins\`.
2. Dans un worktree de la branche (\`git worktree add\` sous \`${REPO.replace(/\/[^/]+$/, '')}/wt-guichet-${l.cle}\`, quatre worktrees ouverts au plus dans tout le dépôt : range d'abord s'il le faut) : \`git fetch origin ${BASE}\` puis \`git merge --no-edit origin/${BASE}\` — jamais de rebase, jamais de \`--ours\` global. Là où les deux côtés ont touché le même endroit, LA CORRECTION DÉJÀ SUR ${BASE} SE GARDE et le lot s'y adapte ; un fichier de ${BASE} ne se remplace jamais par la version entière de la branche. Un conflit que tu ne sais pas trancher sans perdre un comportement : \`git merge --abort\`, \`fusionne: false\`, dis où.
3. Rejoue sur l'arbre FUSIONNÉ : ${PREUVE[P]} Une référence de cliquet se remesure sur un export de l'arbre fusionné (\`git archive\`). Rouge ⇒ corrige la cause racine (au plus ${ESSAIS} tours), jamais un test sauté ni désactivé ; toujours rouge ⇒ \`fusionne: false\`.
4. Pousse (\`git push -u origin <branche>\`, 4 essais espacés sur erreur réseau). Si la fusion de ${BASE} a changé du code compilé, relance la preuve CI au nouveau SHA de tête et attends son verdict. JUSTE AVANT de fusionner : \`git fetch origin ${BASE}\` ; si ${BASE} a avancé depuis ta fusion, refusionne-la, rejoue les gardes de texte et, si du code compilé a changé, la preuve CI — on ne fusionne jamais une branche qui ne contient pas la tête de ${BASE}.
5. Vert au SHA de tête : fusionne la PR (\`merge_pull_request\`, méthode \`merge\`). Puis commente l'issue #${num[l.cle].n} : la preuve (PR, SHA fusionné, gates, run CI), « ${BASE} fusionnée dans la branche au SHA <sha de ${BASE} contenu>, ses corrections gardées, gardes rejouées sur l'arbre fusionné », les dimensions mûres et celles qui restent (une issue par dimension qui reste, sous #${CHANTIER}) ; ferme l'issue si la PR ne l'a pas fermée. Termine ton commentaire par le pied « --- » puis « _Generated by [Claude Code](https://claude.ai/code)_ ».
6. Retire le worktree du guichet s'il est propre et poussé.
${ATTR ? `Pied de tout commit que tu crées :\n${ATTR}` : 'Aucune ligne Co-Authored-By dans tes commits.'}
Rends \`fusionne\`, le \`sha\` de fusion, \`devContenu\` (SHA de ${BASE} contenu dans la branche avant fusion) et la \`raison\` (une phrase).`, { label: `guichet:${l.cle}`, phase: 'Fusionner', model: 'opus', effort: QUALITE === 'extra' ? 'xhigh' : 'high', schema: GUICHET })

const bilan = []
const aDevelopper = LOTS.filter(l => num[l.cle] && num[l.cle].etat === 'ouverte')
for (const l of LOTS) if (!num[l.cle]) bilan.push({ cle: l.cle, etat: 'sans issue' })
for (const l of LOTS) if (num[l.cle] && num[l.cle].etat === 'fermée') bilan.push({ cle: l.cle, issue: num[l.cle].n, etat: 'déjà livré' })

const enIssue = (l, apres) => ({ n: num[l.cle].n, plateforme: P, cle: l.cle, notes: `${l.notes}${l.sensible ? '\n\nLOT SENSIBLE (contrôle d\'accès) : audit par l\'agent auditeur-adversarial avant toute fusion.' : ''}`, ...(apres ? { apres } : {}) })
const communs = { repo: REPO, base: BASE, essais: ESSAIS, qualite: QUALITE, syncMinutes: SYNC_MIN, ...(ATTR ? { attribution: ATTR } : {}) }

if (!FUSIONNER) {
  phase('Développer')
  const prets = []
  for (const l of aDevelopper) { if (bloquePar(l)) break; prets.push(l) }
  const r = await workflow({ scriptPath: `${REPO}/.claude/workflows/meeshy-issues-dev.js` }, { ...communs, issues: prets.map((l, i) => enIssue(l, i ? prets[i - 1].cle : null)) })
  return { chaine: P, mode: 'PR empilées, non fusionnées', deja: bilan, enAttente: aDevelopper.slice(prets.length).map(l => l.cle), ...r }
}

let arret = null
for (const l of aDevelopper) {
  if (arret) { bilan.push({ cle: l.cle, issue: num[l.cle].n, etat: 'non lancé', raison: `la chaîne s'est arrêtée à ${arret}` }); continue }
  const attente = bloquePar(l)
  if (attente) {
    bilan.push({ cle: l.cle, issue: num[l.cle].n, etat: 'en attente', raison: `le lot « ${attente} » ${dep[attente] && dep[attente].n ? `(#${dep[attente].n}) ` : ''}n'est pas encore fusionné : ${l.jumeau === attente ? 'iOS est la référence' : 'le contrat serveur manque'}` })
    arret = l.cle
    continue
  }
  phase('Développer')
  log(`Lot ${l.cle} (#${num[l.cle].n}) : développement depuis origin/${BASE}`)
  let r = null
  try { r = await workflow({ scriptPath: `${REPO}/.claude/workflows/meeshy-issues-dev.js` }, { ...communs, issues: [enIssue(l, null)] }) } catch (e) { r = null }
  const pr = r && Array.isArray(r.prs) ? r.prs[0] : null
  if (!pr) {
    const b = r && Array.isArray(r.bloques) && r.bloques[0] ? r.bloques[0].raison : 'développement perdu'
    bilan.push({ cle: l.cle, issue: num[l.cle].n, etat: 'bloqué', raison: b }); arret = l.cle; continue
  }
  phase('Fusionner')
  const g = await guichet(l, pr)
  if (g && g.fusionne) {
    bilan.push({ cle: l.cle, issue: num[l.cle].n, pr: pr.pr, etat: 'fusionné', sha: g.sha, devContenu: g.devContenu })
    log(`Lot ${l.cle} : PR #${pr.pr} fusionnée dans ${BASE}`)
  } else {
    bilan.push({ cle: l.cle, issue: num[l.cle].n, pr: pr.pr, etat: 'PR ouverte, non fusionnée', raison: g ? g.raison : 'guichet perdu', horsChemins: g ? g.horsChemins : undefined })
    arret = l.cle
  }
}

return {
  chaine: P,
  chantier: CHANTIER,
  fusionnes: bilan.filter(b => b.etat === 'fusionné').length,
  arretA: arret,
  lots: bilan,
  suite: arret
    ? `Régler le lot « ${arret} » (voir sa raison), puis relancer le même workflow avec la même plateforme : les lots fermés sont sautés.`
    : (P === 'ios' ? 'Chaîne iOS terminée : recette sur appareil et sur staging, puis lancer les chaînes android et web (et serveur si ce n\'est fait).' : 'Chaîne terminée : recette sur appareil et sur staging.'),
}
