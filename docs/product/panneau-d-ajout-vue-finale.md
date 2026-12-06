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

## Ce qui reste ouvert

- **Onglet Contact** : la directive ne le nomme pas. Il est ajouté pour ne pas perdre la tuile Contact ; le porteur confirme sa place.
- **Le Sondage sur une scène** : absent tant que la scène ne sait pas le poser.
- **Le chip document d'une scène** exige que le serveur accepte et serve un objet « document » de scène, sans casser les anciens clients (lot `serveur-document-sur-scene`).
- Les décisions L1 à L6 et les questions du § 11 de la planche du 4 décembre restent ouvertes.
