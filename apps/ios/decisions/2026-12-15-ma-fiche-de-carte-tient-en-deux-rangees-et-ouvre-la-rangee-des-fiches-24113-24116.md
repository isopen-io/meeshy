## Ma fiche de carte tient en deux rangées et ouvre la rangée des fiches (#24113, #24116)

**Date** : 2026-12-15 · **Statut** : adoptée · **Issues** : #24113, #24116 (milestone « La carte et les profils se lisent par des signaux, pas par des phrases »)

**Contexte.** Ma fiche de la carte unifiée faisait le double de la fiche d'un ami. Elle portait les visages de qui me voit, une rangée « Ce que je montre », un chevron pour la replier et son propre geste de tirage. Elle ne disait rien de mes Sangs, qui voient ma position en direct par défaut : sans partage, elle affichait « Personne » alors que mes Sangs me voyaient. Le fantôme ne se réglait que depuis mon profil. Les fiches des personnes vivaient dans une rangée et la mienne dans une autre : balayer ne menait jamais à moi, et la carte volait vers chaque personne en la cadrant avec moi.

Le porteur a demandé (2026-12-15) :
- ma fiche réduite de moitié ;
- « Créer une conversation » et « Créer une story » sur ma fiche ;
- les Sangs pris en compte : temps réel par défaut, ou le mode fantôme sans position ;
- ma batterie en pour cent sur ma fiche ;
- balayer les fiches change d'ami et déplace la carte sur lui avec un effet élastique ;
- balayer tout à gauche, au-delà des amis, affiche ma fiche et ses réglages.

**Décision.**

1. **Une seule rangée, ma fiche en tête** (`UnifiedMapCardPages`). La rangée a pour pages ma fiche, puis la fiche de chaque personne localisée, dans l'ordre du rail. Ma page porte l'identifiant de ma tête de rail (`UnifiedMapRailModel.meId`), donc le rail et la rangée disent le même choix.
   - S'arrêter sur une personne la choisit. S'arrêter sur ma page ouvre ma fiche.
   - Un choix fait ailleurs (rail, épingle) amène sa page sans la rejouer.
   - Tirer la rangée vers le bas rend la carte : plus personne de choisi, et ma fiche repliée en sa poignée.
   - La rangée se monte dès que l'une ou l'autre fiche est due (`UnifiedMapStage.showsCardRow`).
2. **Le vol du balayage est élastique et ne cadre que la personne** (`UnifiedMapViewModel.swiped(to:)`, `UnifiedMapPersonFraming.onHer`).
   - Elle seule est cadrée, sur au moins le rayon d'ouverture.
   - La carte y arrive en ressort (`LocationMapFocus.springs`, `LocationMapFocusMotion` : 0,7 s, amortissement 0,72).
   - Revenir à ma fiche en balayant vole vers moi de la même façon (`UnifiedMapCamera.located(…, springs:)`).
   - Le rail et les épingles gardent le cadrage « elle et moi », sans ressort.
   - « Réduire les animations » pose la carte sans voler, donc sans ressort.
3. **Ma fiche en deux rangées, comme celle d'un ami** (98 pt de hauteur minimale, que Dynamic Type grandit).
   - En haut : mon avatar, « Ma position », ma batterie en pour cent, puis la ligne de ma position suivie de petits signes (précision, point choisi, batterie qui part, mes Sangs) et un bouton ⋯. Le ⋯ porte « Qui me voit », une personne à la fois, les réglages et « Tout arrêter ».
   - En bas, les boutons du kit compact : activer ma position s'il le faut, partager ou gérer, le fantôme, une discussion (« Créer une conversation »), une story (« Créer une story »).
   - Les visages de qui me voit, la rangée « Ce que je montre », le chevron et le geste propre de ma fiche sont partis. Replier reste une action VoiceOver.
4. **Mes Sangs me voient en direct, comptés une fois** (`UnifiedMapSelfCardModel.make(…, bloods:, isGhost:)`).
   - Le compte en tête est celui de tous ceux qui me voient : partages et Sangs, sans doublon.
   - Quand seuls mes Sangs me voient, la ligne dit « (goutte) 2 · en direct », et VoiceOver dit « Mes Sangs me voient en direct : 2 ».
   - Un mineur, dont le verrou du Sang est ouvert, peut y être compté en trop. C'est le côté prudent : la fiche ne dit jamais « personne » à tort.
5. **Le fantôme se règle sur ma fiche, avec le même modèle que mon profil** (`LocationGhostModel`).
   - Le geste se voit tout de suite et se défait si la passerelle refuse, avec un toast.
   - En fantôme, la ligne dit « En pause », comme le profil. Personne ne me voit, Sang compris ; aucun signe ne s'affiche ; la capsule « N voient ta position » se tait (`UnifiedMapViewers.count(…, isGhost:)`).
   - Mes partages restent dans le ⋯ : ils reprennent en quittant le fantôme.
6. **« Créer une conversation » et « Créer une story » quittent la carte d'abord** (`UnifiedMapScreenActions.leaving`).
   - La conversation ouvre la même feuille que le « + » de la liste et ⌘N (`Notification.Name.meeshyOpenNewConversation`, reçue par `NewConversationSheetHost`).
   - La story ouvre le composer (`openStoryComposer`).

**Conséquences.**
- `UnifiedMapPersonCardRow` devient générique sur la vue de ma fiche, et ne suit que les personnes montées (`UnifiedMapCardPages.people(in:)`).
- `UnifiedMapPersonFace.viewerFaces` et les tailles `personRowHeight`, `viewerAvatar` et `cardBadge` sont retirés : plus rien ne les dessine.
- Neuf clés de catalogue ajoutées, en sept langues : `unifiedMap.self.live`, `bloodsSeeMe`, `manageShort`, `enableShort`, `ghost`, `conversation`, `newConversation`, `story`, `newStory`.
- Ce que le test unitaire ne prouve pas : la sensation du ressort (amortissement, durée) et le passage d'une page à l'autre au doigt se vérifient sur appareil.
- Témoins :
  - `UnifiedMapCardRowModelTests` (pages, ma fiche en tête, balayer au-delà du premier ami) ;
  - `UnifiedMapCameraTests` (ressort, « Réduire les animations ») ;
  - `UnifiedMapViewModelTests` (balayer cadre la personne seule et en ressort ; le rail cadre elle et moi) ;
  - `UnifiedMapStageTests` (rangée, Sangs, fantôme, capsule) ;
  - `UnifiedMapChromeTests` (la ligne de ma fiche avec Sangs et fantôme).
