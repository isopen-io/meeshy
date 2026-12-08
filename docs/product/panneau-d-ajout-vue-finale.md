# Panneau d'ajout et Kernel : la vue finale

> **Directive porteur du 2026-12-06** (#22411, milestone #322). Ce document fait foi sur la DISPOSITION, la HIÉRARCHIE, les ÉTATS et les GESTES de tout ce qu'on AJOUTE : en conversation, dans un commentaire, sur une scène (story, publication, réel). L'ÉTAT des tâches vit dans les issues du milestone #322, jamais ici. La référence est iOS ; Android et le web la reproduisent.

- Sources des planches : [`panneau-d-ajout-vue-finale/src/`](panneau-d-ajout-vue-finale/src/) (écrans P, K, C, F et l'existant iOS).
- Planche qu'elle prolonge, toujours valide pour le Kernel : [`kernel-attachements/`](kernel-attachements/) (conception + planches S, N, E, D du 2026-12-04).
- Planche qu'elle amende : [`barre-de-saisie-vue-finale.md`](barre-de-saisie-vue-finale.md) (loi 4 remplacée, voir ci-dessous).
- Workflow d'implémentation : [`.claude/workflows/meeshy-panneau-d-ajout.md`](../../.claude/workflows/meeshy-panneau-d-ajout.md).
- Un rendu en artifact existe (`https://claude.ai/artifact/M6WyJMQHkKbqt8DB4RrWCd`), mais il est éphémère : c'est ce fichier qui fait foi.

**Conformité = disposition, hiérarchie, états et gestes.** Les polices, les rayons, le verre et les teintes viennent du design system de chaque plateforme. Les planches sont des schémas, pas une charte.

## Ce que la directive tranche

1. **Le (+) déplie le panneau d'ajout SOUS `UniversalComposerBar`, à la place du clavier.** Ce qu'on touche rejoint la zone d'attachement au-dessus du champ, le panneau reste ouvert et le (+) affiche le compte.
2. **Les onglets sont EN BAS**, en chips qui glissent, et la pastille suit le doigt : Récents · Galerie · Fichiers · Stickers · Sondage · Position · Contact · Emoji · Meeshy. Un glissement horizontal change d'onglet.
3. **Les filtres sont EN HAUT** : une rangée de chips propre à chaque onglet.
   - **Galerie** : Récents, Favoris, Vidéos, Images, puis les collections de la pellicule. Deux collections de même nom ne font qu'une.
   - **Récents** : tout ce qui a servi récemment ET tout ce qui se partage — images, conversations, amis, contacts, scènes, publications, réels, sons, stickers, emojis, fichiers. Les sections se rangent selon l'usage de l'utilisateur, et des chips filtrent un secteur d'un geste. **La première tuile de chaque section, « Tout », ouvre tout le contenu de ce type.**
   - **Contact** : amis, contacts et conversations, à partager.
   - **Meeshy** : Scènes, Stories, Réels, Publications, Conversations, Médias, Audios, Documents, Kernel. C'est l'espace de l'utilisateur : gestion de ses scènes, recherche de ses images par publication, historique de ses stories, ses médias, audios et documents, le Kernel et ses réglages.
4. **Toute liste longue a sa POIGNÉE DE DÉFILEMENT RAPIDE à droite**, dans chaque onglet. En la tirant, une bulle annonce où l'on est : la date (année, mois) dans la Galerie, les Fichiers et Meeshy ; la période (Aujourd'hui, Hier, Cette semaine…) dans Récents ; la lettre dans Contact ; le pack ou la catégorie dans Stickers et Emoji.
5. **Le même panneau s'ouvre en FEUILLE** depuis la porte « Ajouter » d'une scène (story, publication, réel). L'hôte déclare ce qu'il accepte, et le geste final dit ce qu'il fait : « Poser (n) » sur une scène.
6. **Une scène reçoit un PDF, ou tout autre document, en CHIP cliquable**, comme un lien. Toucher le chip ouvre la visionneuse ; la story se met en pause, puis reprend à la fermeture.
7. **Le Kernel n'affiche aucun cadenas.**
   - En sortir le verrouille toujours, aussitôt : autre chip, autre onglet, panneau fermé, app en arrière-plan.
   - Un dossier qui a son propre code reste ouvert **1 min** après qu'on en est sorti, tant qu'on est encore dans le Kernel. Passé ce délai, il redemande son code.

## Les lois

1. **Un panneau, deux présentations** : intégré sous la barre, ou en feuille sur une scène. Les deux sont rendus par UN composant, K56 `MeeshyAddPanel` (jusqu'ici `MeeshySourceSheet` dans la planche du 4 décembre), qui porte aussi la poignée de défilement rapide : l'onglet ne fournit que ses repères.
2. **Une feature, un chemin.** La caméra reste en haut à droite de la plaque (son appui long ouvre la Galerie) et le micro reste dans le champ : ni l'une ni l'autre n'ont d'onglet. Toute tuile de l'ancien « Plus » devient un onglet.
3. **Ce qui ne peut pas agir n'apparaît pas.**
   - En conversation chiffrée ou pour un invité, pas de Sondage.
   - Sur une scène, pas de Sondage tant que la scène ne sait pas le poser.
   - Aucun contenu protégé (vue unique, éphémère, flouté) n'apparaît, dans aucune source.
4. **Une sélection se cumule entre onglets et entre sources**, numérotée dans l'ordre du choix, jusqu'au plafond de l'hôte (10 en conversation).
5. **Un média de Scène part avec sa référence** : « Extrait de ma story du 2 déc. ». La scène entière part en carte (S3c de la planche du 4 décembre).
6. **Sortir du Kernel le verrouille** (directive, point 7). Avant qu'un élément du Kernel soit joint ou posé, l'avertissement de sortie s'affiche (S7).
7. **Cache d'abord** : jamais de squelette sur un cache non vide. Les grilles sont paresseuses. Une vignette du Kernel n'est déchiffrée qu'à l'affichage, jamais écrite en clair sur le disque.
8. **« Réduire les animations » garde l'intention** : la pastille d'onglet change sans glisser, et le rebond d'apparition (#21479) devient un fondu.
9. **« Ajouter au Kernel » est dans tout appui long et tout « ⋯ » d'un média, d'un document, d'un son ou d'une publication qui peut sortir de son support** (directive du 2026-12-06). Le verbe est UN : une ligne de `MessageActionVerb`, une destination `MediaSaveDestination.kernel`, offerte par la même loi que « Enregistrer » (`MessageExitOffer .save`) et rangée juste après lui. Le contenu protégé (vue unique, éphémère, flamme, flouté non dévoilé, story d'un autre sans sortie permise) ne l'offre jamais. Une conversation chiffrée de bout en bout l'offre : le média est rechiffré pour le Kernel sur l'appareil, sans passer par le serveur. L'original reste où il est. Ce verbe réalise N15 et N16 de la planche du 4 décembre, et la destination D « Garder » en devient le libellé.

## Les écrans

| Id | Écran | Source | Ce qu'il fixe |
|---|---|---|---|
| P1 | Récents | `src/Main.dc.html` | tout ce qui se partage, sections dans l'ordre d'usage, tuile « Tout » en tête, poignée par période |
| P2 | Galerie | `src/Main.dc.html` | chips fixes puis collections fusionnées, sélection numérotée, poignée de défilement par date, plein écran par la poignée du haut |
| P3 | Fichiers | `src/Main.dc.html` | les fichiers déjà passés par Meeshy en tête, « Parcourir… » vers l'app Fichiers |
| P4 | Meeshy | `src/Main.dc.html` | recherche par publication, sections par scène, référence d'origine |
| P5 | Stickers, Sondage, Position, Contact, Emoji | `src/Main.dc.html` (bandeau du bas) | les filtres de chaque onglet |
| K1 | Entrer dans le Kernel | `src/Meeshy-Kernel.dc.html` | le pavé dans le panneau, rien de visible avant le code |
| K2 | Kernel ouvert | `src/Meeshy-Kernel.dc.html` | dossiers, récents, « Ajouter au Kernel » (Galerie, Fichiers, caméra, Meeshy), réglages |
| K3 | Dossier à code | `src/Meeshy-Kernel.dc.html` | la règle de verrouillage, en quatre lignes |
| K4 | Meeshy plein écran | `src/Meeshy-Kernel.dc.html` | sélection puis Envoyer · Publier · Garder · Enregistrer |
| C1 | Feuille d'ajout sur une scène | `src/Scene-Ajout.dc.html` | même panneau, « Poser (n) » |
| C2 | Scène, depuis le Kernel | `src/Scene-Ajout.dc.html` | avertissement de sortie, verrouillage à la fermeture |
| C3 | La scène porte un document | `src/Scene-Ajout.dc.html` | chips document, lien et son |
| C4 | Ouvrir le document | `src/Scene-Ajout.dc.html` | visionneuse par-dessus, story en pause |
| G1 | Image reçue | `src/Garder-Kernel.dc.html` | appui long : « Ajouter au Kernel » sous « Enregistrer », aussi dans le menu d'une pièce |
| G2 | Document reçu | `src/Garder-Kernel.dc.html` | appui long d'un PDF : le verbe est offert (pas de « Composer ») ; aussi dans le « ⋯ » du visualiseur |
| G3 | Vocal ou son | `src/Garder-Kernel.dc.html` | appui long et rangée du plein écran ; la transcription n'est pas gardée |
| G4 | Publication, story, réel | `src/Garder-Kernel.dc.html` | « ⋯ » à côté de « Sauvegarder » ; « toute la publication ou ce média » |
| G5 | Image de la Galerie | `src/Garder-Kernel.dc.html` | aperçu + Ajouter · Sélectionner · Éditer, puis « Ajouter au Kernel » ; barre de sélection « Kernel » |
| G6 | Feuille « Ajouter au Kernel » | `src/Garder-Kernel.dc.html` | catégorie déduite et modifiable ; pavé du code si le Kernel est fermé |
| G7 | Gardé | `src/Garder-Kernel.dc.html` | toast « Gardé dans Images · Ouvrir » ; échec dit, jamais avalé |
| G8 | Contenu protégé | `src/Garder-Kernel.dc.html` | le verbe n'existe pas |
| F | Fusion | `src/Fusion.dc.html` | chaque idée des trois sources et ce qu'elle devient |
| E | Existant iOS | `src/Existant.dc.html` | l'état relevé le 2026-12-06, ce qui se migre |

Les écrans N0 à N16 (Kernel), E1 à E5 et W1 (alertes) et D (destinations) de [`kernel-attachements/`](kernel-attachements/) restent en vigueur, avec trois amendements, tous dans l'écran F :
- N7 n'affiche plus de cadenas ;
- N12 ne règle plus le délai de verrouillage, désormais toujours immédiat (sauf la minute d'un dossier) ;
- K56 est renommé `MeeshyAddPanel`.

## Ce qui est remplacé

- **Barre de saisie, loi 4** (« onglets balayables Récents · Stickers · Emoji · Plus ») : elle est remplacée par les neuf onglets ci-dessus. Les lois 1, 2, 3, 5, 6, 7 et 8 tiennent.
- **La feuille modale « Sources »** (`apps/ios/Meeshy/Features/Kernel/SourcesSheet.swift`, #22001) : son contenu migre dans l'onglet Meeshy, puis elle se retire dans un lot dédié, une fois la matrice complète.
- **Les portes Média, Son et Sticker du rail de la scène** : elles ouvrent le panneau en feuille sur l'onglet voulu. « Créer un son » reste en tête de l'onglet audio.

## Ce que le code iOS donne déjà (relevé sur `dev` le 2026-12-06)

| Pièce | Fichier | Devient |
|---|---|---|
| Pager à onglets du (+) | `Features/Main/Components/UniversalComposerBar+Attachments.swift` (`ComposerDrawerPager`) | le cadre de K56, onglets déplacés en bas |
| Offre de l'hôte | `Features/Main/Components/ComposerAttachmentLadder.swift` (`ComposerAttachmentOffer`, `ComposerDrawerTabs`) | la déclaration des onglets et genres de K56 |
| Bande des récents | `Features/Main/Components/RecentMediaStrip.swift` | la première section de Récents et de Galerie |
| Feuille Sources | `Features/Kernel/SourcesSheet.swift` | l'onglet Meeshy (Scènes, Conversations, Kernel) |
| Kernel | `Features/Kernel/*` (`KernelRootView`, `KernelAddView`, `KernelPinPad`, `KernelVaultModel`) | K1 à K3, plus la règle de la minute |
| Portails de la scène | `Features/Composer/MeeshyComposerHost+Portals.swift`, `ComposerRailCopy.swift` | les portes ouvrent K56 en feuille |

## Le Kernel iOS aujourd'hui (relevé sur `dev` le 2026-12-06)

**Il n'est pas joignable en production** : `KernelOpaqueProvider.current` (`apps/ios/Meeshy/Features/Kernel/KernelOpaqueProvider.swift:18`) rend `nil` tant que le XCFramework de `packages/KernelOpaque` n'est pas publié ; Réglages › Sécurité dit « pas encore disponible » et l'onglet Kernel de la feuille Sources est caché. Les vues existent, avec ces écarts (le lot `kernel-durcissement` les solde avant tout ajout) :

| Vue | Écart |
|---|---|
| N1 | aucun refus de date de naissance ; alphanumérique pas marqué « recommandé » |
| N2 | ne dit pas la destruction au 10e échec |
| N4 | le décompte (`Text(style: .relative)`) ne repasse jamais en « verrouillé » à la fin de la pause |
| N5 | « Annuler » appelle `dismiss()` et ferme toute la feuille hôte |
| N7 | pas de Récents ; cadenas encore affiché |
| N8 | ni sélection multiple, ni Envoyer, ni Exporter ; pas de type de document, pas de durée ni de lecture pour l'audio |
| N9 | le code de catégorie reçoit un `KernelLockInfo` factice : ni essais restants, ni N5 |
| N10 | aucune action ; pas de liste des zip |
| N11 | échecs avalés et feuille fermée ; noms de photos en UUID ; `ForEach(id: \.name)` collisionne ; ni caméra, ni « supprimer l'original » |
| N12 | délai de verrouillage encore réglable (retiré par § 16) ; pas de GPS dans les alertes |
| N14 | aucun chemin 2FA (`confirmDestroy(emailToken:)` jamais appelé) |
| N15, N16 | absents (planche G) |
| S7 | message statique, ne regarde pas si la cible est chiffrée de bout en bout |

Défauts transverses : la source « Kernel » de la feuille Sources écrit le fichier déchiffré dans `tmp/sources/` (contraire à N10 et à la loi 7) ; fermer les Réglages efface les clés locales sans révoquer la session serveur ; la feuille Sources ne verrouille rien en disparaissant ; `reRegister` ignore le client injecté ; `delete()` vide toutes les vignettes ; le délai vit dans un `@AppStorage` d'`ObservableObject` et le verrou d'arrière-plan part dans une `Task` non attendue ; aucun test de `KernelVaultModel`.

## Créer et configurer le Kernel (ajout du 2026-12-07)

La planche du 4 décembre décrivait l'ouverture du Kernel, pas sa **création** ni sa **configuration**. Quatre planches les fixent, avec un bouton **(i)** sur chaque écran qui ouvre son explication en feuille (planches interactives).

| Id | Écran | Source | Ce qu'il fixe |
|---|---|---|---|
| N0 | Bienvenue | `src/Setup-1.dc.html` | trois promesses (chiffré sur l'appareil, le code est la clé, protégé contre les essais), montré une fois |
| N1a | Type de code | `src/Setup-1.dc.html` | alphanumérique recommandé, 6 chiffres minimum, jauge de solidité |
| N1b | Créer le code | `src/Setup-1.dc.html` | règles cochées pendant la frappe (longueur, suite, date de naissance, nom) |
| N1c | Confirmer | `src/Setup-1.dc.html` | erreur sans compter d'échec (le Kernel n'existe pas encore) |
| N2a | Avant de valider | `src/Setup-2.dc.html` | échelle 3/5/7/10, adresse des alertes masquée, case « personne ne peut récupérer mon code » obligatoire |
| N2b | Catégories | `src/Setup-2.dc.html` | hériter ou code propre, réglable plus tard, « Passer » |
| N2c | Prêt | `src/Setup-2.dc.html` | ce qui a été créé, premiers ajouts (Galerie, Fichiers, Caméra) |
| N2d | Interrompu | `src/Setup-2.dc.html` | sans réseau rien n'est créé (tout ou rien), reprise à l'étape |
| R0 | Réglages (remplace N12) | `src/Config-1.dc.html` | code, type, catégories, journal, appareils, GPS des alertes, stockage, destruction ; aucun délai de verrouillage |
| C1 à C3 | Changer le code | `src/Config-1.dc.html` | code actuel (compte comme un essai), nouveau code, terminé : aucun fichier rechiffré, autres appareils verrouillés, mail de confirmation |
| K-cat1 à K-cat4 | Code propre d'une catégorie | `src/Config-2.dc.html` | activer (autre code ou même code), créer et confirmer, actif, retirer en saisissant le code de la catégorie |
| R1 | Appareils et sessions | `src/Config-2.dc.html` | verrouiller un autre appareil ou partout (`kernel:state`) |

Règles : une décision par écran ; barre de progression ; retour arrière sans perte jusqu'à la fermeture ; aucune erreur de création ou de confirmation ne compte comme un échec ; tout ce qui touche à un code existant suit l'échelle d'échecs.

## Décisions du 2026-12-07

Demande du porteur du 2026-12-07. **Elle prime sur les sections précédentes là où elles divergent.** Relevé de `dev` au simulateur le même jour : le (+) déplie bien le panneau sous la barre, avec les neuf onglets en bas, mais Galerie, Fichiers, Sondage, Position, Contact et Meeshy n'y sont que des PORTES (`ComposerDrawerDoorPage`, `ComposerDrawerPages.swift:54`) qui ouvrent une feuille modale ; il n'y a aucun filtre en haut, aucune poignée de défilement rapide, et le panneau garde une hauteur fixe.

| # | Décision | Écrans |
|---|---|---|
| 1 | **Le panneau MONTRE la vue de chaque onglet en ligne** — la grille de la Galerie, la liste des Fichiers, l'espace Meeshy, les contacts, le sondage à composer, la carte de position — et plus jamais un bouton qui ouvre une feuille. La feuille du système ne reste que derrière « Parcourir… » (Fichiers) et « Toute la photothèque ». | P, P1–P5 |
| 2 | **Le panneau se tire au doigt sans accroc** : poignée et glissé, trois détentes (compacte = hauteur du clavier, moyenne, grande), suivi du doigt image par image à 120 Hz, ressort du kit (`MeeshyMotion`) au relâcher, aucune image perdue ; clavier ↔ panneau sans saut de la rangée du champ. Les lois `ComposerPanelHeightLaw` et `ComposerPanelHandleLaw` portent ces détentes. | P |
| 3 | **Les chips de filtre en haut de chaque onglet** et TOUTES les features de la planche du panneau, développées une à une, iOS d'abord ; Android et web ont leurs issues jumelles. | P1–P5 |
| 4 | **Le Kernel intégré au panneau** (onglet Meeshy, sans cadenas, verrouillé dès qu'on en sort) et « Ajouter au Kernel » partout (appui long et « ⋯ »), après le solde des écarts du § « Le Kernel iOS aujourd'hui » (lot `kernel-durcissement`). | K1–K4, G1–G8 |
| 5 | **Le Kernel se recette en local avant toute publication** : `KernelOpaqueFFI.xcframework` se construit sur le poste par `packages/KernelOpaque/scripts/build-kernel-opaque-xcframework.sh` (cibles `aarch64-apple-ios`, `aarch64-apple-ios-sim`, `x86_64-apple-ios` ; construit et vérifié le 2026-12-07, liaison Swift identique à celle du dépôt, somme `d5f0fc6636ea358d9e7d3470397828297ed339e157fff7bd56417874da5be1b7`). Un build Debug local l'embarque sans rien committer de binaire ; la CI et la production gardent la release publiée comme seule source. | K1 |
| 6 | **Un seul composant, deux montages, une graine** (ajout du porteur le même jour). Le panneau d'ajout est UN composant — K56 `MeeshyAddPanel` (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyAddPanel.swift`, qui porte déjà `MeeshyAddPanelPresentation.embedded` / `.sheet` et un onglet initial) habillé par l'app — monté (a) EN BAS de la zone de saisie, redimensionnable, et (b) en FEUILLE UNIQUE autonome sur tout hôte sans barre (scène, story, publication, réel, commentaire). Les deux montages consomment la même **graine** `ComposerAddPanelSeed`, type valeur pur et testé : onglet initial, onglets offerts, filtres initiaux, sélection simple ou multiple (et plafond), destination (envoyer dans une conversation, poser sur une scène, joindre à une publication ou un commentaire), invité, conversation chiffrée de bout en bout, genres que l'hôte accepte. Aujourd'hui l'offre se déduit des fermetures câblées par la barre (`ComposerAttachmentOffer`, `UniversalComposerBar+Attachments.swift:163`) et la scène ouvre d'autres feuilles : la graine remplace cette déduction pour les DEUX montages, aucune vue n'est dupliquée. Dans les deux montages on CRÉE et on AJOUTE les mêmes choses : une publication, un emoji, un sticker, des médias (photo, vidéo, son, document), un sondage, un contact, un contenu Meeshy ou Kernel — chacun absent (jamais grisé) si la graine ne l'offre pas. Une graine par hôte a son témoin. Lot dédié `panneau-graine`, juste après le panneau sous la barre et avant les onglets. | P, C1 |
| 7 | **Sondage et Position gardent leur feuille tant que le panneau ne cède pas au clavier** (revue du lot `ios-panneau-en-ligne`, 2026-12-07). Montés en ligne, leurs champs levaient le clavier PAR-DESSUS le panneau : on ne pouvait plus composer un sondage ni chercher un lieu. La conversation ne sert donc en ligne que Contact et Meeshy (`ComposerDrawerInlinePages.conversationTabs`) ; Sondage et Position y rentrent avec #22785 (le panneau cède au clavier, la page remonte au-dessus, le Sondage tient à la hauteur compacte, la carte compacte de P5, la permission de position à la première visite seulement). Galerie et Fichiers restent des portes jusqu'à P2 et P3 : l'écran P n'est donc pas encore conforme à la décision 1, et #22694 ne se ferme pas avant eux. Ouvert, le (+) devient × sur l'accent et garde son compte ; le toucher replie le panneau sur la compacte puis rend le clavier. | P, P5 |
| 8 | **La graine est LUE, par chaque hôte et par le panneau** (relecture du lot `panneau-graine`, 2026-12-08). `UniversalComposerBar.addPanelSeed` n'a plus de défaut : le compilateur exige une graine de chaque hôte (conversation, commentaires, détail d'une publication, réponse à une story, réponse à un média, message rapide d'une fiche ; la feuille de la scène choisit `.publication`, `.reel` ou `.scene` selon le format qui gouverne la scène). Le panneau lit tous ses champs : `destination` donne le verbe (« Envoyer (n) » sous la barre, « Poser (n) » sur une scène ou une publication, « Ajouter (n) » ailleurs, `ComposerAddPanelVerbLaw`) ; `selection` plafonne la grille des récents (`RecentMediaSelection`, refus au-delà, zone comptée) ; `initialFilters[.recents]` pose la puce de la grille à l'ouverture (le réel s'ouvre sur ses Vidéos). | P, C1 |
| 9 | **Les puces de la grille des médias** : « Récents · Favoris · Vidéos · Images » en haut de la grille (`RecentMediaFilter`, lecture PhotoKit filtrée hors du fil principal). Elles vivent aujourd'hui sur l'onglet qui porte la grille, Récents ; elles passent sur la Galerie quand P2 en fera une grille en ligne (albums compris), Récents devenant alors le mélange de toutes les sources (P1). | P2, C1 |
| 10 | **La feuille d'une scène : « Ajouter à la scène · Poser (n) »** (écran C1). Le titre et le verbe sont ceux du panneau, la feuille ancrée n'a plus d'en-tête « · OK ». Récents y est servi (grille en sélection d'emblée, plafond de la graine) ; « Poser (n) » pose tous les médias choisis sur la scène puis referme la feuille. L'onglet Meeshy reste ABSENT de la scène tant qu'elle ne sait pas poser un contenu Meeshy ou Kernel (loi 3 : ce qui ne peut pas agir n'apparaît pas) — écart à la planche C1, suivi par son issue. | C1 |
| 11 | **Récents en sections, rangées par l'usage** (lot `ios-recents`, 2026-12-08, #22446). Dans la conversation, Récents montre une section par type que la barre sait AJOUTER — Images (la tête déjà lue de la photothèque), Contacts (les cartes déjà partagées), Stickers (« Mes stickers ») —, rangées par ce que l'utilisateur ajoute le plus (`ComposerRecentsUsage`, lu en synchrone : ni squelette ni attente). La première tuile de chaque section, « Toutes » / « Tous », ouvre l'onglet du type entier (Galerie, Contact, Stickers) ; en haut, « Tout » puis une puce par section, qui n'en montre qu'une, en grille. La grille des médias et ses quatre puces passent sur la Galerie (décision 9 réalisée côté conversation ; la feuille d'une scène garde la grille sur Récents). Conversations, amis, scènes, réels, sons et fichiers n'ont pas encore de chemin d'envoi depuis la barre : leurs sections restent ABSENTES (loi 3), chacune suivie par son issue, comme la poignée par période. **Relecture du 2026-12-08** : Récents lit la tête de la photothèque par SON modèle (`RecentMediaStripModelHolder.head`, jamais filtré : la puce de la Galerie ne touche plus la section Images) et le suspend quand il quitte l'écran ; l'usage et les contacts sont lus UNE fois à l'ouverture du panneau (`ComposerRecentsSnapshot` dans `ComposerDrawerSelection`) — l'ordre ne bouge pas sous le doigt pendant qu'on choisit ; les compteurs sont divisés par deux au-delà de 60 ajouts, l'usage récent l'emporte sur celui des premiers jours ; des contacts partagés, seul l'IDENTIFIANT du carnet est gardé, par compte, purgé à la déconnexion (#9225 / #9230) — le nom est relu du carnet à l'affichage, une fiche disparue quitte les récents, et la section Contacts est absente sans accès au carnet ; un média que PhotoKit ne prépare pas, ou une fiche disparue, le dit (avertissement et toast) ; un choix de Récents passe par le même relais que l'onglet qui porte son type. Alignement sur P1 : tuiles et avatars ronds de 52 pt qui suivent la taille du texte, avatar sans nom (le nom est dit à VoiceOver), pastille numérotée sur une image déjà jointe. Écart assumé : la section s'intitule « Contacts » et non « Amis et contacts » — les amis ont un chemin d'envoi depuis la barre depuis le lot `ios-contact` (décision 14, une carte Meeshy), mais un ami partagé n'entre pas encore dans Récents : suivi par #22836. | P1 |
| 12 | **La Galerie : puces fixes puis collections réunies par nom, poignée par mois** (lot `ios-galerie`, 2026-12-08, #22445 ; revue du même jour). Dans la conversation, la Galerie porte la grille des médias ; après « Récents · Favoris · Vidéos · Images » viennent les collections de la pellicule (albums de l'appareil, d'iCloud et partagés, puis Captures d'écran, Selfies, Panoramas), deux albums de même nom — à la casse, aux accents et aux espaces près, en bordure comme à l'intérieur — ne faisant qu'une puce (`ComposerGalleryCollection.merge`). Une collection choisie montre sa carte (« Vacances · 214 éléments », et « 3 albums « Vacances » réunis en une collection » quand il y en a plusieurs) ; une puce fixe la quitte ; la photothèque relue, la collection choisie reprend ses albums du jour, ou tombe si son nom a disparu. **La poignée vit dans une MARGE réservée à droite de la page** (`MeeshyAddPanel`, 28 pt, posée dès que l'onglet sert des repères pour que la grille ne se relaie pas) : elle ne chevauche ni tuile, ni pastille de sélection, ni « Sélectionner », ni « Ajouter (n) », ni la carte ; les ANNÉES se posent le long de la piste (`MeeshyAddPanelScrollRule.sections`), la bulle annonce le MOIS (« Août 2026 »), et **le curseur suit la première rangée visible de la grille** (`RecentMediaVisibleWindow`), valeur VoiceOver comprise — jamais le dernier mois tiré. **Le saut vise une DATE, jamais un rang** : si la grille porte déjà le mois, elle y défile ; sinon elle relit une FENÊTRE qui commence au mois tiré (`RecentMediaStripModel.anchor(before:)`, une page de 40 puis les suivantes au défilement), et la grille ne dépasse JAMAIS son plafond de 400 médias, quelle que soit la photothèque ; un glissé qui survole vingt mois coalesce ses lectures ; la fermeture rend la tête. Au-dessus du premier mois de la fenêtre, la grille ne montre rien de plus récent : on remonte par la poignée. **L'index ne lit jamais toute la photothèque** : le total vient de PhotoKit (`PHFetchResult.count`, paresseux), les repères d'un ÉCHANTILLON de 240 rangs (`ComposerGallerySampling` — un mois de quelques photos entre deux échantillons peut manquer à la piste, jamais à la grille), le compte d'un album de `estimatedAssetCount` quand PhotoKit le connaît ; le tout GARDÉ par portée tant que la photothèque ne change pas (rouvrir la Galerie ou revenir sur une puce ne relit rien), oublié sur `photoLibraryDidChange` et relu, coalescé, si le panneau est ouvert ; relu aussi dès que l'accès aux photos est accordé dans le panneau. Collections et repères sont lus hors du fil principal, jamais avant l'accès (`ComposerGalleryIndex`), et seul le panneau les observe. Le plein écran est la grande détente de la poignée du haut ; la sélection numérotée est celle de la grille. **La tuile « Toute la photothèque » et « Sélectionner » restent dans la grille** bien que P2 ne les dessine pas : le silence de la planche n'est pas une prescription, la première est le seul chemin vers le sélecteur du système (décision 1) et le second le chemin visible de la sélection multiple (#9683). La feuille d'une scène garde ses quatre puces sur Récents. | P2 |
| 13 | **Fichiers : les documents et les sons déjà passés par Meeshy en tête, puis « Parcourir… »** (lot `ios-fichiers`, 2026-12-08, #22447). Dans tout hôte de la barre qui reçoit un fichier par la voie d'un dépôt (`onIngest`, qui garde la règle de l'invité), l'onglet Fichiers n'est plus une porte : il liste en ligne les documents et les sons envoyés ou reçus, les plus récents d'abord, lus de la base locale des messages (cache d'abord, jamais le réseau ; `ShareableFileAttachments`, un par fichier). Il ne propose JAMAIS ce qu'un message ou une pièce protège — supprimé, éphémère, vue unique, flouté, chiffré de bout en bout — ni un visuel, une carte de contact ou un vocal enregistré (vocal, talkie, messagerie) : rien ne quitte par là une conversation chiffrée. Chaque ligne : la pastille du type (l'extension, PDF rouge, son indigo, archive jaune, document bleu), le nom, puis « Envoyé » ou « Reçu de Léa » et la date ; la poignée de défilement saute par mois. Les puces de la planche — Récents · PDF · Sons · Documents · Archives — puis « Parcourir… », une puce qui ouvre l'app Fichiers (UIDocumentPicker de l'hôte) sans changer le filtre ; un type sans fichier le dit et garde « Parcourir… ». Un toucher télécharge la pièce (ou reprend la copie du cache audio), la joint sous son nom d'origine et laisse le panneau ouvert ; une copie qui échoue le dit par un toast. La feuille d'une scène garde la porte. Écarts assumés : la ligne dit « Envoyé », pas « Envoyé à Marc », tant que le nom de la conversation n'est pas lu avec la pièce ; les fichiers venus de « Parcourir… » sans avoir été envoyés n'entrent pas dans la liste (ils n'ont pas de copie gardée). | P3 |
| 14 | **Contact : Récents · Amis · Contacts, poignée par lettre** (lot `ios-contact`, 2026-12-08, #22494). Dans la conversation, l'onglet Contact porte en haut les puces de la planche : « Récents » (les cartes du carnet déjà partagées, lues à l'ouverture du panneau, présente seulement s'il y en a), « Amis » (les amis acceptés, servis du cache des amis puis réchauffés en silence, absente pour un invité) et « Contacts » (le carnet) ; la première servie est choisie à l'ouverture. Amis et Contacts portent à droite la poignée du kit qui annonce la LETTRE (accents et casse repliés, « # » pour ce qui ne commence pas par une lettre latine, `ComposerContactLetters`). Un ami montre son avatar (contour équipé, présence telle que la passerelle la sert, donc déjà passée par la loi de visibilité), le nom sous lequel le lecteur le voit et son pseudo. **Décision par défaut, tracée sur l'issue** (sa question 2) : un ami partagé part comme une carte de visite qui ne porte que son nom de PROFIL et son adresse `meeshy.me/@pseudo` (`ComposerFriendCard`) — jamais un numéro, une adresse e-mail, ni le nom personnel que le lecteur lui donne — par le même relais que la carte d'un contact du carnet, qui rejoint la zone et laisse le panneau ouvert. La puce « Conversations » reste ABSENTE (loi 3) : la barre n'a pas de chemin pour envoyer une conversation. **Le kit en sort corrigé** : la rangée de puces du panneau est identifiée par son onglet (`MeeshyAddPanel.filterRow`, `.id(tab)`) ; partagée, elle gardait pour une puce de même identifiant et de même titre le relais de l'onglet précédent (« Contacts » de Contact filtrait la section Contacts de Récents) — contournement d'un seul hôte : la cause (la cellule de puce `Equatable` garde un relais périmé) est suivie par #22850. **Relecture du 2026-12-08** : le curseur de la poignée suit la lettre de la PREMIÈRE rangée visible (décision 12 ; `ComposerContactVisibleTop`), et le pas VoiceOver part de cette lettre (`MeeshyAddPanelMarks.stepped`) — Fichiers garde le défaut, antérieur, suivi par #22851 ; les repères se calculent au chargement (`ComposerContactIndex`), jamais dans `body` ; Amis montre un squelette tant que le cache est vide et qu'une lecture est en cours, et un état hors ligne / erreur DISTINCT de « aucun ami » (une liste vide n'est « aucun ami » que confirmée par un cache frais ou par le serveur, `MentionContactsStore.isConfirmed`) ; Récents distingue un carnet illisible de cartes partagées qui n'y sont plus. | P5 |

Ordre des écrans à livrer, iOS : la bande au-dessus de la barre (barre de saisie, décisions du même jour) ; le panneau en ligne redimensionnable (P) ; le composant unique à deux montages et sa graine (P, C1) ; puis Récents (P1), Galerie (P2), Fichiers (P3), Meeshy (P4), Contact, Stickers et Emoji, Sondage et Position (P5) ; puis le Kernel (durcissement, K1–K3, K4, G1–G8) ; la feuille sur une scène (C1, C2) ; le retrait de l'ancien (F, E) en dernier.

## Ce qui reste ouvert

- **Onglet Contact** : la directive ne le nomme pas. Il est ajouté pour ne pas perdre la tuile Contact ; le porteur confirme sa place.
- **Le Sondage sur une scène** : absent tant que la scène ne sait pas le poser.
- **Le chip document d'une scène** exige que le serveur accepte et serve un objet « document » de scène, sans casser les anciens clients (lot `serveur-document-sur-scene`).
- Les décisions L1 à L6 et les questions du § 11 de la planche du 4 décembre restent ouvertes.
