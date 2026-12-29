# Meeshy - CLAUDE.md

> ## ⛔ Aucune feature sans issue — règle de démarrage (directive 2026-08-26)
> **Avant d'écrire la première ligne d'une feature, d'une amélioration ou d'un correctif non trivial**, ouvrir (ou retrouver) son **issue** dans `isopen-io/meeshy`, la placer dans un **milestone précis** (nommé par le résultat attendu, avec échéance) et l'inscrire au projet « Meeshy — pilotage » (https://github.com/orgs/isopen-io/projects/1) avec `Status = In Progress`. Le commit qui livre la ferme (`Closes #n`) avec sa preuve (gate, mesure, PR). **Une tâche sans issue n'existe pas ; un travail sans milestone n'est pas planifié.** Ce qu'on découvre en chemin (dette, dimension non mûre, suivi) devient une issue à son tour — jamais une ligne dans un fichier ou une page. Détail : § « Pilotage du développement » du `CLAUDE.md` racine.

> ## 🚦 STAGING D'ABORD, PRODUCTION RÉTROCOMPATIBLE, E2EE OPTIONNEL (directive porteur 2026-10-03, #9228)
> Décisions prises après l'audit multi-dimension du 2026-10-02. Chacune a son issue, et l'issue fait foi.
> - **`dev` = staging. Claude y est autonome sur TOUT** (#9226) : toute PR vers `dev` fusionne automatiquement dès la CI verte, et Claude gère seul les déploiements, migrations et données de staging. Les lots de cryptographie, d'authentification et de migration de données passent en plus par l'agent `auditeur-adversarial` avant fusion.
> - **La production ne reçoit que ce que le staging a validé, et c'est Claude qui promeut le CODE** (#9223, tranché le 2026-10-04). Il promeut seul quand la CI est verte, la recette sur staging passée et le retour arrière prêt, puis rend compte au porteur. **Les migrations et les purges de données de production attendent le feu vert du porteur**, chacune précédée d'une sauvegarde vérifiée.
> - **La production a des utilisateurs : toute évolution est RÉTROCOMPATIBLE** (#9223, #9231). Un ancien client fonctionne contre le nouveau serveur, et l'inverse, pendant la transition. Un ancien chemin (route, événement socket, champ, format chiffré) ne se retire qu'à zéro usage mesuré, ou après qu'une version minimale a invité l'utilisateur à mettre à jour. Jamais de bascule sèche.
> - **Le chiffrement de bout en bout est OPTIONNEL, activé par conversation, IRRÉVERSIBLE, et la traduction automatique existe dans les deux modes** (#9224, #9229, #12949). Sans E2EE : toutes les features serveur. Avec E2EE : le serveur ne voit jamais le clair, la traduction se fait sur l'appareil, et les features qui exigent le clair côté serveur sont absentes, l'interface le disant. Un message en clair dans une conversation chiffrée est refusé (fail-closed). **Une conversation chiffrée de bout en bout ne repasse jamais en clair** (décision porteur du 2026-10-25, #12949) : aucune route, admin comprise, ne la rétrograde (`409 E2EE_IRREVERSIBLE`), et un client qui l'a vue `e2ee` ignore toute rétrogradation servie. Pour revenir au clair, on crée une autre conversation.
> - **Carnet d'adresses : le serveur ne garde en clair que les contacts INSCRITS** (#9225, #9230). D'un non-inscrit, il ne garde qu'une empreinte HMAC à clé secrète, sans nom, qui ne sert qu'à annoncer « X a rejoint Meeshy ».
> - **Staging et production partagent un serveur physique, dans deux dossiers distincts, mais ni base, ni Redis, ni réseau, ni secrets** (#9232). Moins de 1 000 utilisateurs : on reste simple. Mais rien ne doit empêcher de monter vite à 100 000 (passerelle sans état, médias derrière une interface S3, bases authentifiées et sauvegardées hors site).
> - **Meeshy est gratuit : NLLB-200 et MMS-TTS restent tant que c'est le cas** (#9227). Toute monétisation est précédée de leur remplacement par des modèles sous licence commerciale.
> - **Les compétences manquantes sont des agents spécialisés** (`.claude/agents/`) : `crypto-e2ee`, `sre-infra`, `conformite-juridique`, `auditeur-adversarial`. Ils outillent le travail. Ils ne remplacent ni un audit cryptographique tiers, ni un avis juridique signé, et ils le disent quand c'est cela qui est requis.

> ## 🟢 LE KOTLIN NATIF EST DÉGELÉ — `apps/android` vise l'ISO de l'application iOS (directive porteur 2026-10-22, #11570)
> **Le gel du 2026-09-16 est levé par directive du porteur.** `apps/android` reçoit de nouveau des features, des portages d'écran et des mises à parité, et son objectif est l'iso de l'application iOS : mêmes features, mêmes états, même disposition, même hiérarchie et mêmes gestes. **La référence est `apps/ios` + `packages/MeeshySDK`**, comme pour `apps/web`. La transposition est Material/Compose seulement là où la plateforme l'impose (retour système, notifications, partage).
> - **Les lois à miroirs se relisent de nouveau « touche les TROIS »** (Prisme § 3 et ses familles, présence, accent, actions). Les divergences du miroir Kotlin consignées pendant le gel redeviennent de la dette à solder, chacune par une issue.
> - **La coque Capacitor `apps/web/android` continue sous sa propre directive (2026-09-07).** Le dégel ne la retire pas. **L'app native a repris la fiche Play `me.meeshy.app` (décision porteur 2026-10-29, #13619, qui remplace #11570) ; la coque est renommée `me.meeshy.webapp` et mise hors service pour le moment.** La passerelle lit `me.meeshy.app` comme native. Le `namespace` Kotlin reste `me.meeshy.app` (ADR-028 de `apps/android/decisions.md`).
> - **Le seul compilateur Android joignable est la CI `android.yml`** : `dl.google.com` est refusé par le proxy des conteneurs. Un lot Android est prouvé par `assembleDebug` + `testDebugUnitTest` verts sur sa PR, jamais par un « ça devrait compiler ».

> ## 🧊 (CLOS le 2026-10-22 — #11570) LE DÉVELOPPEMENT ANDROID KOTLIN EST GELÉ (directive porteur 2026-09-16)
> **Bandeau CLOS, conservé pour l'histoire : il décrit l'état du dépôt du 2026-09-16 au 2026-10-22.** Le bandeau ci-dessus le remplace. Ses interdits ne s'appliquent plus.
>
> **`apps/android` — l'application NATIVE Kotlin (1 582 fichiers `.kt`, 254 559 lignes, mesurés le 2026-09-16) — ne reçoit plus de développement.** Aucune feature, aucun portage d'écran, aucune mise à parité, y compris si une issue ouverte avant cette date le demande : ces plans sont SUSPENDUS, ils ne se rejouent pas. Le gel porte sur le développement, pas sur le code : rien n'est supprimé, `android.yml` continue de tourner, et la reprise se décidera par une directive, jamais par une session.
>
> **CE QUE LE GEL NE TOUCHE PAS — la coque Android de `apps/web`** (ex `apps/web-v2`, renommée le 2026-09-24, #7668). Ce sont DEUX Android, et la confusion coûterait le chantier en cours : `apps/web/android` est une coque Capacitor qui ne porte AUCUN Kotlin écrit à la main (mesuré : 0 fichier `.kt`, 3 fichiers Java générés). La directive 2026-09-07 fait de `apps/web-v2` « une application similaire à `apps/ios` pour le web ET Android EN UNE FOIS » — c'est elle qui sert Android désormais, et elle continue à plein régime. Geler le Kotlin natif ne retire pas Android du produit : **cela fait de la coque le chemin Android.**
>
> **L'UNIQUE exception, même régime que celui du legacy web jusqu'à son retrait (#7668) :** un incident de production, une faille de sécurité ou une régression bloquante sur l'application déjà publiée se corrige — au minimum, et sans rien ajouter d'autre.
>
> **Conséquence sur les règles « toute évolution touche les TROIS ».** Le dépôt énonce plusieurs lois à trois miroirs (Prisme Linguistique § 3 et ses quatre familles, présence § « Source de vérité TS »). Tant que ce gel tient, elles se lisent **« touche les DEUX »** — web et iOS — et **une divergence du miroir Kotlin n'est PAS un défaut à corriger** : c'est la conséquence assumée du gel. Ne pas ouvrir d'issue pour « remettre Android à parité » ; ne pas compter Android comme dimension manquante (§ 13, Complétude) d'une feature web ou iOS. Un lot qui TOUCHE une de ces lois note, dans son commentaire de clôture, ce que le miroir Kotlin n'a pas reçu — la dette se CONSIGNE, elle ne se solde pas.

> ## ✅ UNE SEULE APPLICATION WEB : `apps/web` (2026-09-24, #7668)
> **Le legacy Next.js a quitté le dépôt, et `apps/web-v2` a pris son chemin et son nom de paquet (`@meeshy/web`, version 2.0.x — la numérotation du chantier continue, elle ne repart pas de la 1.x du legacy).** meeshy.me la servait depuis le 2026-09-15 (conteneur `meeshy-frontend`, image `isopen/meeshy-web-v31`, construite depuis `apps/web/Dockerfile` par `docker.yml` — le nom d'image est l'affaire de #7709).
>
> - Il n'y a plus de « legacy à ne pas toucher » ni de « chantier » : `apps/web` EST l'application web, et elle suit l'interface iOS (bandeau ci-dessous, § « La v2.0 suit l'interface iOS », toujours en vigueur).
> - La dernière forme du legacy est gelée sous le tag **`legacy-web-final`** : `git checkout legacy-web-final -- apps/web` la restaure, `node apps/web/scripts/route-inventory.mjs` y lit encore ses adresses.
> - Le volume Docker `frontend_uploads` (monté en production sur `/srv/legacy-uploads/u:ro`) porte les téléversements du temps du legacy : il n'est pas dans le dépôt et ne part pas avec le code.
> - Une loi à miroirs dont la colonne web citait un fichier du legacy se relit ainsi : si l'application **consomme** `@meeshy/shared`, la colonne web n'a plus de miroir à garder ; si elle **réimplémente**, la colonne pointe `apps/web/src/…` ; si elle ne porte pas encore la dimension, c'est une issue, jamais un chemin mort.
> - Les journaux (`tasks/`), les CHANGELOG et les récits datés gardent `apps/web` au sens du legacy et `apps/web-v2` au sens du chantier : ils racontent ce qui était vrai à leur date, et ne se réécrivent pas.

> ## 🛑 (CLOS le 2026-09-24 — #7668) LA V3 EN DÉVELOPPEMENT EST ANNULÉE — le chantier web est `apps/web-v2` (2.0.0) (directives porteur 2026-09-07 et 2026-09-10)
> **Bandeau CLOS, conservé pour l'histoire : il décrit l'état du dépôt du 2026-09-07 au 2026-09-24.** Depuis, `apps/web-v2` s'appelle `apps/web` et le legacy n'est plus dans le dépôt (bandeau ci-dessus). Son tableau, son exception « le legacy SERT les utilisateurs » et ses chiffres ne s'appliquent plus ; seule la règle « la v2.0 suit l'interface iOS » reste en vigueur.
>
> **Deux applications web coexistent, et leurs noms ont changé le 2026-09-07 puis le 2026-09-10. Lire ce tableau avant de toucher à quoi que ce soit :**
>
> | répertoire | ce que c'est | état |
> |---|---|---|
> | `apps/web` | le LEGACY | **sert meeshy.me**, 74 routes, 100 % du trafic |
> | `apps/web-v2` | **le chantier**, version **2.0.0** — ex `apps/web-v3` (la v3.1), ex `apps/web-v4` | la seule application web en développement ; elle deviendra `apps/web` quand elle sera mûre en staging |
>
> **L'ancienne refonte v3 est ANNULÉE, et elle a quitté le dépôt (#5994).** Aucune feature, aucun correctif, aucun portage d'écran ne la ressuscite — y compris si une issue ouverte avant le 2026-09-07 le demande, y compris si son `ordre.md` ou sa matrice des 31 vues le prévoyait : **ces plans sont périmés, ils ne se rejouent pas.**
>
> **`apps/web-v2` est le SEUL chantier web, en version 2.0.0** (la v3.1 jusqu'au 2026-09-10). Il deviendra `apps/web` quand il sera mûr en staging ; le legacy reste en production d'ici là. Son pilotage est le lot #5491 et ses issues.
>
> **L'UNIQUE exception au gel : `apps/web` (le legacy) SERT les utilisateurs jusqu'à la bascule.** Un incident de production, une faille de sécurité ou une régression bloquante s'y corrige — au minimum, et sans rien ajouter d'autre.
>
> **La v2.0 suit l'interface iOS**, pas la planche web : `apps/ios` et `packages/MeeshySDK` sont la référence de disposition, de hiérarchie, d'états et de gestes. La palette est DÉRIVÉE de `MeeshyColors.swift` (`packages/design-tokens/ios.css`, généré — #5445) ; `tokens.css` est la table héritée de l'ancienne refonte, encore importée par la v2.0 (`src/styles/app.css`, `src/styles/institutional.css`), et plus gardée par aucun gate depuis son retrait (#6000).
>
> **Ce que la bascule coûte, remesuré le 2026-09-11 sur `dev`** : le legacy sert **74 routes** (1 252 fichiers, 243 681 lignes hors tests) ; le chantier en sert **16** (200 fichiers, 32 044 lignes hors tests, plus 133 fichiers de témoins). Il n'est plus « sur fixtures sans API ni temps réel » — 4 fichiers appellent le réseau et 11 touchent au socket, les 16 fixtures cohabitant avec ces branchements. **Tout chiffre de ce paragraphe se remesure avant d'être cité : il a déjà été faux dans les deux sens.** La parité est un chantier — elle se pilote par #5491, jamais par ce fichier. Les décisions d'architecture et de produit du chantier vivent dans `apps/web/decisions.md`.

## Project Overview
Meeshy is a high-performance real-time messaging platform with multi-language translation, voice cloning, and end-to-end encryption. It supports 100k+ messages/second with simultaneous multi-language translation.

## Pilotage du développement — GitHub Project, exclusivement (directive 2026-08-26)

**Le développement de Meeshy se pilote UNIQUEMENT depuis GitHub** : le projet Projects v2 « Meeshy — pilotage » (org `isopen-io`, projet #1 — https://github.com/orgs/isopen-io/projects/1), les milestones et les issues du dépôt `isopen-io/meeshy`. Rien d'autre ne fait foi sur l'état d'une tâche — ni un fichier `tasks/todo-*.md`, ni une page publiée, ni un message de session.

| Objet | Où il vit | Règle |
|---|---|---|
| Une tâche | une **issue** | titre SÉMANTIQUE (le résultat attendu), corps = Contexte · Preuve · Critère de fin · source (`tasks/…:ligne`, spec, planche) ; les codes internes (`T2.1`, `Lot H`, `P0 …`) vont dans le corps, jamais dans le titre |
| Un livrable | un **milestone** avec échéance | nommé par le résultat (« Une story ne peut plus partir deux fois »), jamais A/B/C, Vague, Phase 1 |
| L'état | les champs du projet : `Status`, `Priorité`, `Horizon`, `Début`, `Échéance`, `Tâche P0` | l'état se LIT dans le projet et ne se recopie dans aucun fichier |
| La fin | l'issue **fermée** par le commit qui la livre (`Closes #n`) avec sa preuve (gate, mesure, PR) | « partiel » est un Status, pas un état livrable |
| Le plan | un milestone + ses issues + leurs dépendances | un plan qui n'est pas dans le projet n'existe pas |
| Une décision produit ouverte | une issue labellisée `décision-produit`, assignée au porteur | jamais une question qui traîne dans un doc |

**Les artifacts (`claude.ai/code/artifact/…`) servent à TROIS choses, et trois seulement : les BROUILLONS (draft d'un doc, d'une spec, d'une analyse à faire valider), le DESIGN (planches, maquettes, vues cibles, iconographie, prototypes visuels) et les COMPTES RENDUS de communication (bilan de session, rapport d'audit, compte rendu de revue, note au porteur).** Un artifact n'est jamais un tableau de bord d'avancement, une liste de tâches à cocher ni une source d'état : s'il montre l'état d'une tâche, c'est au titre d'un compte rendu DATÉ, et l'issue GitHub a raison en cas d'écart. Ne pas ouvrir de page « progress », « suivi », « todo » ou « pilotage » — ouvrir des issues.

Corollaires :
- `tasks/*.md` sont des JOURNAUX et des SOURCES : on y lit l'histoire et on y renvoie depuis les issues ; on ne s'en sert plus pour piloter. les leçons restent vivantes, une par fichier sous `tasks/lessons/` (#7711) — c'est le seul tracker de fichier maintenu ; `tasks/lessons.md` n'en est plus que la carte.
- Une session qui démarre un chantier commence par lire ses issues (`gh issue list --milestone "<nom>" --state open`, `gh project item-list 1 --owner isopen-io`) et pose `Status = In Progress` ; une session qui livre ferme ses issues et dit, dans le commentaire de clôture, ce qui est mûr et ce qui reste (voir les treize dimensions ci-dessous). Le scope `project` du token est requis pour les champs (`gh auth refresh -s project,read:project`).
- **Une session distante n'écrit PAS dans le projet** : son proxy refuse GraphQL et les routes `orgs/…/projectsV2` (mesuré le 2026-12-16). Le workflow `pilotage-projet.yml` le fait pour elle avec le secret `PROJECT_TOKEN` (#24158). Une issue ouverte entre au projet en `Todo`, et `Début : AAAA-MM-JJ` / `Échéance : AAAA-MM-JJ` dans son corps posent ses dates. Une PR qui la cite (`Closes`/`Refs #n`) la passe `In Progress`, et sa fermeture la passe `Done`. Tout autre champ se pose par dispatch : `gh api -X POST repos/isopen-io/meeshy/actions/workflows/pilotage-projet.yml/dispatches -f ref=dev -f 'inputs[issues]=<n,n>' -f 'inputs[status]=In Progress' -f 'inputs[echeance]=AAAA-MM-JJ'` (aussi `debut`, `priorite`, `horizon`).
- Les documents de design du dépôt (`docs/product/*.html`, `docs/product/*.md`) gardent leur rendu publié en artifact — c'est du design, autorisé — mais l'ÉTAT des tâches qu'ils décrivent vit dans les issues, jamais dans le document.

### La branche poussée tôt, complément de « aucune feature sans issue » (directive 2026-09-06, #5243)

**L'issue dit QUOI ; la branche poussée dit QUI, MAINTENANT.** `Status = In Progress` vit dans Projects v2 (GraphQL) : une session distante ne peut ni le lire de façon fiable ni le poser en continu, et le tableau ne dit que ce que les autres ont *annoncé*. **Git est le seul substrat que toutes les sessions partagent, voient, et peuvent écrire** — c'est donc lui qui porte la réservation, jamais une convention non actionnable par tout le monde.

1. **Pousser le squelette dans les quinze minutes**, avant d'écrire la logique — un commit poussé (squelette, témoin rouge, ou même le seul fichier de spécification) est visible de toute session en un `fetch` ; c'est gratuit, la branche existe de toute façon.
2. **Corollaire d'asymétrie — la règle de tranchage, pas un conseil : quand deux lots se disputent un fichier, celui qui n'a rien écrit cède.** Un lot arrêté avant sa première écriture ne coûte que de la lecture ; l'autre a déjà payé. Aucune négociation n'est nécessaire — la décision se lit depuis ce que git montre.
3. Une session qui découvre, au relevé, qu'une branche vivante écrit déjà ses chemins cède ce travail et en prend un autre — elle ne négocie pas, ne fusionne pas en avance, ne double pas.

**ET « CE LOT EST-IL DÉJÀ PRIS ? » SE LIT PAR UNE COMMANDE, jamais par une enquête à la main** (#22200) :

```bash
node scripts/ci/lot-libre.mjs <issue> --moi <ta-branche>   # 0 tu écris · 1 tu cèdes · 2 lecture impossible
node scripts/ci/lot-libre.mjs <issue> --chemins <a> <b>    # + le CONTENU, délégué au relevé par chemins
```

**`--chemins` RAFRAÎCHIT le distant (≈ 2 min) depuis #24791, et c'est la moitié
qui manquait.** Le relevé énumérait `refs/remotes/origin/` — ce que le clone a
FETCHÉ — alors qu'un conteneur de session ne fetche que `dev`, par son nom (§
« Git Operations » ci-dessous) : **2 refs locales pour 3 702 têtes au distant**,
et la commande rendait « aucune branche vivante n'écrit » depuis une cécité
totale. Le 2026-12-19, cela a coûté **trois lots** menés jusqu'à leur PR puis
cédés (#24774, #24776, #24782) à une PR ouverte 40 minutes plus tôt qui écrivait
les mêmes fichiers. Le relevé SONDE désormais sa complétude
(`git ls-remote --heads origin`, sans objets) et **une vue partielle rend 2,
jamais 0** ; `--sans-fetch` en dispense quand le clone est déjà complet. Détail :
`tasks/lessons/un-releve-qui-lit-sa-vue-locale-du-distant-la-presente-comme-le-distant.md`.

> **Un relevé partiel ne rend pas MOINS de résultats : il rend ZÉRO
> contention**, et zéro contention a la forme d'une autorisation. Corollaire,
> valable pour tout outil qui énumère pour conclure : *que rend-il quand son
> corpus est vide, et cette sortie se distingue-t-elle de « rien à signaler » ?*

La raison d'être de cette commande est une collision MESURÉE : le 2026-12-06,
**deux sessions ont livré #21946 en parallèle** (PR #22162 poussée à 02:54, PR
#22179 à 05:52 — avec, à cet instant, une PR ouverte depuis 2 h 32 portant
`Closes #21946`), et leurs deux branches rendent **neuf conflits**, dont le
fichier au cœur du lot. Un cycle entier à jeter.

La cause n'était pas l'absence d'outil — `scripts/releve-branches-vivantes.mjs`
(#5242) existe et aurait vu le conflit. C'était une **asymétrie de forme** entre
deux étapes du même relevé de terrain : « `dev` est-elle verte ? » est une
commande à code de sortie, citée ici, donc les deux sessions l'ont jouée ; « ce
lot est-il pris ? » était une enquête en prose citée nulle part, donc **une sur
deux l'a jouée**.

> **Une étape sautée est indiscernable d'une étape propre.** C'est la leçon
> #21126 ci-dessus — *une suite sautée est VERTE* — portée au protocole de
> réservation : un relevé non joué ne rougit pas, il rend le silence, et le
> silence a la forme d'une autorisation. D'où une commande, et d'où sa place
> ici : ce qui est écrit comme commande se joue.

La question se pose **par ISSUE** avant de se poser par chemin : au moment où le
corollaire d'asymétrie exige la décision — avant la première ligne — on connaît
son numéro d'issue, pas encore ses chemins.

Cette doctrine réduit la FENÊTRE de collision (le seul facteur à forte dynamique — sessions actives et surface de travail ne baissent pas) ; elle ne prétend pas supprimer la collision. Les collisions d'**espace de noms partagé** (numéros de leçon, cliquets mesurés, registres générés) relèvent d'une règle différente : un identifiant qui ne s'alloue pas ne collisionne pas (#5102).

### Plusieurs sessions poussent sur `dev` en même temps : se synchroniser sans s'attendre (directive porteur 2026-12-25)

**Personne n'attend personne.** Pas de tour de rôle, pas de message « j'ai fini » : git est le seul endroit que toutes les sessions voient, et il refuse de lui-même une poussée qui perdrait du travail.

1. **Se synchroniser avant de commencer, après chaque commit, et avant de s'arrêter.** Dans un clone à soi (session cloud, clone dédié) : `peer sync`. La commande prend les commits des autres, les joint aux siens, pousse, et recommence seule si quelqu'un a été plus rapide. Elle ne touche jamais au travail non commité, et un conflit ne change rien. Sans Peer installé : `git fetch origin dev && git merge origin/dev && git push origin HEAD:dev`, à rejouer si la poussée est refusée.
2. **Dans le dossier principal du Mac, partagé par plusieurs sessions** : `peer sync --pull` pour recevoir. Pour pousser, seulement ses propres commits, reconstruits sur `origin/dev` ; jamais tout le `dev` local.
3. **Des commits petits et fréquents**, une idée chacun, verts sur ce qu'ils touchent. Un commit gardé une heure est l'endroit où naissent les conflits.
4. **En conflit, garder les deux changements.** S'ils se contredisent, ce qui est déjà sur `dev` gagne et le lot s'adapte.
5. **Celui qui n'a rien écrit cède et prend un autre lot tout de suite** ; il n'attend pas la fin de l'autre.
6. **`dev` rouge : qui le voit corrige**, par un petit commit ; les autres continuent.

Jamais : `push --force` sur une branche partagée, rebase de commits poussés, `git stash` ou `reset --hard` dans un dossier partagé. Peer fait tout cela seul pour ses lots (`peer help together`). La règle propre au développement de Peer est dans le `CLAUDE.md` de `isopen-io/peer`.

### Avant de proposer une PR : fusionner `dev` dans sa branche, en gardant les corrections de `dev` (directive porteur 2026-11-15, #18654)

**Une PR ne se propose que sur une branche qui CONTIENT la tête de `dev`.** Le 2026-11-15, quarante-cinq PR ouvertes sur des bases anciennes ont été fusionnées d'un coup : `dev` a mis une soirée à repasser au vert (fonction déclarée par deux PR, gardes de source ignorées, références de cliquets périmées, projet Xcode non régénéré, tests écrits pour la langue du poste).

1. **Avant d'ouvrir la PR, et de nouveau avant de la fusionner** : `git fetch origin dev` puis fusionner `origin/dev` DANS la branche (jamais un rebase qui réécrit, jamais un `--ours` global). Là où les deux côtés ont touché le même endroit, **la correction déjà sur `dev` se garde** et le lot s'y adapte ; un fichier de `dev` ne se remplace jamais par la version entière de la branche.
2. **Rejouer sur l'arbre FUSIONNÉ**, pas sur l'arbre d'avant : compilation, suites touchées, et les gardes de texte — sur iOS `check_house_rules.sh`, `check_cohesion_budget.sh`, `check_test_registration.sh`, `node scripts/check-accent-color-hardcoding.mjs` et le projet Xcode régénéré (`xcodegen generate`) ; sur le web la suite complète depuis `apps/web`, le build et les cliquets ; sur Android `assembleDebug` et les tests des modules touchés. Une référence de cliquet se remesure sur un export de l'arbre fusionné (`git archive`), jamais sur un arbre qui porte du travail non poussé.
3. **Un test ne dépend ni de la langue ni du système du poste** : il lit son attendu dans le catalogue de la langue courante ou épingle la langue, et il passe sous le compilateur de la CI (Xcode 26) comme sous celui du poste.
4. **L'issue du lot le dit** : son critère de fin porte « `dev` fusionnée dans la branche, ses corrections gardées, gardes rejouées sur l'arbre fusionné », et son commentaire de livraison donne le SHA de `dev` contenu. Une PR dont la branche ne contient pas la tête de `dev` ne se fusionne pas : on la met à jour d'abord.

## Roadmap — un produit très optimisé, hyper fluide, mûr sur treize dimensions (directive 2026-08-26)

La roadmap (milestones + champ `Horizon` du projet ; analyse dans `docs/product/roadmap-produit-2026-08.md`) ne suit pas une liste de features : elle suit la réalisation d'un produit **TRÈS optimisé — sans aucune lenteur —, HYPER fluide, aéré, agréable visuellement ET fonctionnellement**. Chaque feature, existante ou à venir, est portée à MATURITÉ sur les treize dimensions ci-dessous. Une feature « qui marche » mais qui rame, à qui il manque un état, qu'on ne trouve pas ou qu'on n'ose pas modifier n'est pas livrée.

| # | Dimension | La question à poser | Le témoin |
|---|---|---|---|
| 1 | Sécurité | Qui peut voir / faire ça — et qu'est-ce qui part À CÔTÉ ? | gardes fail-closed testées, champs voisins relus, secrets hors dépôt |
| 2 | Performance | Combien de temps avant que l'utilisateur VOIE quelque chose ? | p95 mesuré (API, rendu, démarrage à froid) ; cache-first : jamais de spinner sur un cache non vide |
| 3 | Optimisation mémoire | Que reste-t-il en mémoire une fois l'écran quitté ? | aucune rétention (cycles ARC, listeners, caches non bornés), profil sur appareil réel |
| 4 | Fluidité | Y a-t-il UNE image perdue pendant le geste ? | 60/120 fps au scroll, aux transitions et pendant la frappe ; optimistic update sur chaque action |
| 5 | Facilité d'accès | Peut-on y arriver sans le savoir, sans voir, sans la souris ? | VoiceOver / TalkBack / lecteur d'écran, contrastes, cibles 44 pt, clavier, RTL, Dynamic Type |
| 6 | Cohérence de positionnement | Est-ce à la place où l'utilisateur la chercherait, avec le vocabulaire du reste ? | même geste ⇒ même effet sur les trois plateformes ; même mot, même icône, même couleur de contexte |
| 7 | Facilité d'usage | Combien de gestes pour l'usage nominal ? | chemin nominal ≤ 2 gestes, défauts justes, zéro configuration obligatoire |
| 8 | Expérience utilisateur | Est-ce agréable, aéré, lisible — a-t-on envie d'y revenir ? | états vide / chargement / erreur / hors-ligne dessinés, feedback instantané, animation qui explique |
| 9 | Compatibilité | Ça marche sur quoi ? | iOS 16→26 + iPad, Android API cible, navigateurs courants, réseau lent, hors-ligne, clair/sombre, 7 langues |
| 10 | Utilité | À quel besoin réel ça répond — l'a-t-on mesuré ? | usage mesuré (analytics, retours) ; sinon la feature sort de la roadmap (§ 4 du doc) |
| 11 | Maintenabilité | Peut-on la changer sans la casser ? | UNE source de vérité, tests de comportement, TypeScript strict, aucune jumelle divergente |
| 12 | Simplicité d'usage | L'utilisateur a-t-il DÛ comprendre quelque chose pour s'en servir ? | **la complexité se paie dans le CODE, jamais chez l'utilisateur** : on complexifie volontiers l'implémentation (résolution automatique, cache, pré-calcul, inférence) pour que la feature s'utilise sans friction |
| 13 | Complétude | Manque-t-il un état, un cas, une plateforme, une langue ? | matrice cas × plateforme remplie ; « partiel » est un Status d'issue, pas un livrable |

Règles de tenue :
- Une issue de feature déclare, à sa création, les dimensions qu'elle vise ; à sa fermeture, elle dit lesquelles sont mûres et ouvre une issue par dimension qui ne l'est pas (même milestone ou suivant — jamais oubliée).
- **Une lenteur est un BUG, pas une dette.** Un écran qui attend le réseau alors que le cache a des données, une liste qui saccade, une action sans feedback immédiat ont au moins la priorité de la feature qu'ils dégradent, et se corrigent avant toute nouvelle feature du même écran.
- Un milestone se compose en équilibrant les treize dimensions — pas trois issues de sécurité et zéro de fluidité. Le champ `Horizon` ordonne ; l'analyse 360° (`docs/product/roadmap-produit-2026-08.md` § 2) alimente.
- Cache-First, Stale-While-Revalidate, Optimistic Updates, Offline Graceful Degradation, Zero Unnecessary Re-render (§ Instant App Principles) et le Prisme Linguistique sont les MÉCANISMES par lesquels les dimensions 2, 4, 6, 7, 8 et 12 se réalisent — ils ne sont pas optionnels.

## Prisme Linguistique — Philosophie Produit

> ### 🎯 ÉTAPE ACTUELLE : L'ORIGINAL PAR DÉFAUT (directive porteur 2026-12-24, #26310)
> **La cible ne change pas** : à terme, chacun lit et écoute tout le contenu dans sa langue, l'original à un geste. Tout ce que ce chapitre décrit reste vrai du **mode automatique**, et le code du Prisme ne se supprime pas.
>
> **La raison de l'étape** : les traductions ne sont pas encore assez bonnes pour être imposées. En attendant :
> - **toute surface affiche l'ORIGINAL par défaut** : messages, vocaux, légendes, posts, réels, commentaires, stories, aperçus, notifications ;
> - **un geste** (« Voir en français ») mène à la langue de l'interface, le même endroit ramène à l'original (« Voir l'original ») ; rien ne paraît sur un contenu que le lecteur sait lire ;
> - **dans une conversation, ce geste est un DRAPEAU, jamais une phrase** (directive porteur 2026-12-28, #26779) : celui de la langue que le toucher donne, la langue proposée ou la langue d'origine du message, avec un petit signe quand la demande court, attend le réseau, a échoué ou n'aboutira pas ; une langue sans drapeau montre son code court, et la phrase entière reste dite par VoiceOver, TalkBack et les lecteurs d'écran. Sous un vocal sans texte, il s'efface quand un drapeau du lecteur mène déjà à la même langue (loi `voiceFlagsOffer`, `packages/shared/utils/voice-transcript.ts`, vecteurs `voice-flags-offer`) : une langue ne se montre pas deux fois. Publications, commentaires, stories, réels, appels et profils gardent le verbe. Vecteurs : section `drapeau` de `docs/product/kit/K51-MeeshyTranslationMark.vectors.json` ;
> - **la traduction automatique est un réglage volontaire, désactivé par défaut**, en général (`application.translationDisplay`) et par conversation (`UserConversationPreferences.translationDisplay`) ;
> - **un contenu créé part dans la langue de l'interface de son auteur** ; une autre langue détectée se signale à l'envoi, elle ne s'applique jamais en silence.
> - **dans une conversation, la dernière langue qu'on y a écrite passe devant l'interface** (#26727, 2026-12-27) : elle est active d'office dans la pastille de langue, et l'envoi ne la redemande plus. Seule une AUTRE langue reconnue pose encore la question, et sa réponse devient la langue retenue. `resolveComposeLanguage()` (`packages/shared/utils/compose-language-memory.ts`) décide : choix de l'auteur, brouillon repris, langue retenue, interface. La mémoire est locale, par compte et par conversation ; hors d'une conversation, l'interface garde son rang.
>
> **Aucun écran ne décide lui-même.** `resolveTranslationDisplay()` (`packages/shared/utils/translation-display.ts`) dit quelle version montrer : choix sur le contenu, réglage de la conversation, réglage du compte, règles servies par le serveur, original. `resolveTranslationEngine()` (`packages/shared/utils/translation-engine.ts`) dit qui traduit : déjà disponible, appareil, Meeshy ; un contenu chiffré de bout en bout ou protégé ne part jamais au serveur. Vecteurs communs dans `fixtures/reading-modes/` (`translation-display`, `translation-engine`, `translation-request-state`, `translation-announcement`, `compose-language-question`, `compose-language-memory`) ; toute évolution touche les TROIS plateformes.
>
> **Deux pièges.** Ne pas vider `ReaderPrism` ni `resolveUserLanguagesOrdered` pour obtenir l'original : ces listes servent aussi à PROPOSER des langues, à filtrer le cache et à préparer les traductions ; la porte se pose au-dessus. Et ne pas relire `autoTranslateEnabled` : vrai par défaut, il ne dit pas si la personne l'a voulu.
>
> **Conditions de sortie, paire de langues par paire de langues** : la qualité est mesurée sur le jeu d'essai versionné, les seuils sont ceux que le porteur a acceptés (#26321), et le porteur a donné son accord. Alors le serveur passe la paire en automatique par défaut, et peut revenir en arrière, sans nouvelle version des apps ; le choix explicite de l'utilisateur gagne toujours.

Le Prisme Linguistique est le principe fondamental de l'experience Meeshy :

**Par defaut, l'utilisateur consomme tout le contenu dans sa langue principale configuree.** Les traductions sont appliquees automatiquement, de maniere elegante et discrete — l'utilisateur ne devrait jamais ressentir de friction linguistique.

### Principes
- **Transparence** : Le contenu traduit s'affiche comme du contenu natif. Pas de popup, pas de banniere intrusive
- **Discretion** : Un indicateur subtil (icone translate, badge langue) signale qu'une traduction est active, sans distraire
- **Exploration** : L'utilisateur peut a tout moment voir l'original ou explorer d'autres langues via un geste naturel (long press, tap icone)
- **Automatisme** : La resolution de langue preferee est automatique (langue principale > langues secondaires > original)
- **Coherence** : Le prisme s'applique a TOUT le contenu — messages texte, transcriptions audio, metadonnees, previews

### Pipeline technique
```
Message recu → Detection langue originale → Traduction auto (NLLB-200 via translator)
→ Stockage MongoDB (MessageTranslation[]) → Push Socket.IO → Client affiche dans langue preferee
```

### Resolution de langue
Ordre de resolution pour le contenu (messages, transcriptions) — identique partout :
1. `systemLanguage` — langue primaire configuree dans l'app (priorite la plus haute)
2. `regionalLanguage` — langue secondaire configuree dans l'app
3. `customDestinationLanguage` — langue de destination personnalisee
4. `deviceLocale` — locale appareil (`Locale.current` iOS, `Accept-Language` web), 4e priorité 2026-05-26
5. Fallback : `'fr'`

Source de verite : `resolveUserLanguage()` dans `packages/shared/utils/conversation-helpers.ts`
iOS : `MeeshyUser.preferredContentLanguages` dans `packages/MeeshySDK/Sources/MeeshySDK/Auth/MeeshyUser.swift`

**La locale appareil intervient en 4e priorité — jamais en remplacement des préférences in-app.** Un utilisateur francophone avec un iPhone en anglais voit toujours ses messages en français (priorité 1) ; la locale anglaise n'intervient que si aucune traduction française n'est disponible ET qu'une traduction anglaise existe. Source de vérité : `resolveUserLanguage()` dans `packages/shared/utils/conversation-helpers.ts` accepte `{ deviceLocale }` en 2e argument.

Source de verite gateway : `packages/shared/utils/conversation-helpers.ts` → `resolveUserLanguage()`
Source de verite iOS : `ConversationViewModel.preferredLanguages` + `preferredTranslation(for:)` — et `preferredLanguages` PROJETTE `ReaderPrism.resolve(for:)` (`packages/MeeshySDK/Sources/MeeshySDK/Auth/ReaderPrism.swift`, la descente STRICTE, rangs 1→4 sans repli « fr »), la MÊME fonction que `MessagePersistenceActor.readerPrism()` remet aux chemins socket et NSE pour graver `replyToJson`. Deux boucles jumelles gravaient deux citations pour un même message dès que la locale appareil manquait au serveur ou qu'aucune langue n'était configurée, et chaque ouverture rejouait un changement de ligne pour un contenu identique (2026-09-03, #4945). `MeeshyUser.preferredContentLanguages` (repli « fr ») sert les DÉFAUTS de composition, jamais ce qui se grave ni ce qui s'affiche en conversation.

### Regles critiques du Prisme
1. **Si aucune traduction ne matche la langue preferee, afficher le contenu original (retourner `nil`).** Ne JAMAIS tomber sur `translations.first` comme fallback — l'absence de traduction vers la langue preferee signifie que le contenu est deja dans cette langue.
2. **La locale appareil entre en 4e priorité (Prisme étendu 2026-05-26)** — après `systemLanguage`, `regionalLanguage`, `customDestinationLanguage`. Elle ne les supplante jamais. iOS l'injecte via header `X-Device-Locale` ; gateway la persiste opportunément dans `User.deviceLocale`.
3. **La langue d'origine concourt à son RANG dans le prisme, jamais comme court-circuit (2026-08-10).** Un résolveur parcourt les langues du lecteur DANS L'ORDRE ; la première servie gagne — par une traduction, ou parce que le message est déjà écrit dedans. Ne JAMAIS écrire « si la langue d'origine appartient au prisme ⇒ afficher l'original » : cette formulation rétrograde la langue PRIMAIRE dès que la langue d'origine occupe un rang inférieur, ce que produit mécaniquement la locale appareil (règle 2). Prisme `['fr','en']`, message anglais, traduction française disponible ⇒ **« Bonjour »**, jamais « Hello ». Sources de vérité, une par client : `resolveLastMessagePreview()` (`packages/shared/utils/conversation-helpers.ts`, consommée par le web), `MeeshyConversation.resolvedLastMessagePreview` (`packages/MeeshySDK/.../Models/MeeshyConversation.swift`) et `resolveLastMessagePreview()` (`apps/android/core/model/.../lang/LastMessagePreviewResolver.kt`) — toute évolution touche les TROIS. Android a rejoint la règle au cycle 118 : son `ApiConversation` ne déclarait ni `lastMessageTranslations` ni `lastMessageOriginalLanguage`, donc le décodeur les jetait et la ligne de liste restait dans la langue de l'expéditeur pour tout le monde. **Quand cette liste dit « jumelles », compter les clients avant de la croire.**

   **Cette règle gouverne TROIS familles de résolveurs, pas une** (cycle 120). L'énumération initiale ne couvrait que l'APERÇU DE LISTE ; le cycle 119 a ajouté l'AUDIO ; le cycle 120 a trouvé la troisième — les POSTS/COMMENTAIRES — dont le web ne descendait PAS le prisme (il ne résolvait que le rang 1, ratant toute traduction d'un rang inférieur quand le rang 1 manquait — cas nominal dès que la locale appareil, rang 4, diffère de la langue applicative) :

   | famille | web | iOS | Android |
   |---|---|---|---|
   | aperçu de liste | `resolveLastMessagePreview()` (`packages/shared/utils/conversation-helpers.ts`) | `MeeshyConversation.resolvedLastMessagePreview` | `LastMessagePreviewResolver.kt` |
   | audio (transcription + piste jouée) | `resolveAudioTrack` + `servedTranscript` (`apps/web/src/lib/api/prism.ts`) | `AudioTrackLanguageResolver.resolve` | `resolveTranslatedAudio` (`BubbleContentBuilder.kt`) |
   | audio **sur l'écran verrouillé** (piste ATTACHÉE au push) | résolu **SERVEUR** : `NotificationService.servedAttachmentMedia`, élu par la langue du texte servi | idem (NSE) | idem |
   | posts / commentaires | `resolveFeedText` (`apps/web/src/lib/feed/text.ts`) + `resolveStoryCaption` (`apps/web/src/lib/stories/caption.ts`), tous deux sur `served()` (`apps/web/src/lib/api/prism.ts`) qui appelle `resolvePrismTranslation` | `APIPost.resolveTranslation` (`packages/MeeshySDK/.../Models/PostModels.swift`) | `LanguageResolver.preferredTranslation` (`apps/android/core/model/.../lang/`) |
   | **bannière de notification** (message, réponse, mention) | résolu **SERVEUR**, une fois pour les trois clients : `NotificationService.previewPrismSource` + `prismTranslation` (`services/gateway/.../notifications/`), partagé par les trois éventails → le CORPS servi et, en projection, `translatedContent` / `translatedLanguage` sur le fil APNs/FCM | idem (NSE) | idem |

   **La quatrième famille est résolue côté SERVEUR** — c'est ce qui l'a tenue hors des trois énumérations précédentes, qui balayaient les clients. Un résolveur de Prisme n'est pas nécessairement dans un client : dès qu'un contenu part vers un destinataire NOMMÉ (un push, un e-mail, un digest), c'est la passerelle qui descend son prisme. Trouvée au cycle 121 en posant la question de la 261 sur un type de contenu de plus : « et le texte poussé dans une notification, qui le résout ? ».

   **Un contenu résolu voyage avec son MÉDIUM (cycle 128).** La famille AUDIO ci-dessus a DEUX lignes parce que le cycle 123 n'en avait corrigé qu'une : il a fait descendre le prisme au TEXTE de la bannière d'un vocal, et laissé douze lignes plus bas, dans le même objet littéral, `firstAttachmentUrl: first?.fileUrl` — l'original, sans condition. Une bannière **en français** au-dessus d'un `UNNotificationAttachment` qui **parle anglais**. La piste TTS vivait pourtant sur la colonne que l'éventail lisait déjà (`MessageAttachment.translations[lang].url`), dont `transcriptTranslationTexts()` ne prenait que le texte ; sa jumelle `transcriptTranslationTracks()` (`packages/shared/types/attachment-audio.ts`) en est le site unique.

   > **La question à poser à un correctif de Prisme n'est pas seulement « sert-il le bon texte ? » mais « qu'est-ce qui part À CÔTÉ du texte qu'il vient de corriger ? »** — c'est la leçon 275 (une protection se mesure sur tout ce que la charge TRANSPORTE) portée d'une garde de confidentialité à un correctif de résolution.

   Et **la piste est élue par la langue du TEXTE SERVI, jamais par une descente indépendante** : deux descentes parallèles serviraient « la réunion est déplacée » au-dessus d'une piste espagnole — un défaut PIRE que celui qu'on corrige, parce qu'il a l'air d'une traduction ratée plutôt que d'une traduction absente. Détail : `tasks/lessons.md` § 284.

   **La descente elle-même est UNE fonction** : `resolvePrismTranslation()` (`packages/shared/utils/conversation-helpers.ts`), qui rend `{ language, text } | null` — `null` ⇒ servir l'original. `resolveLastMessagePreview()` en est désormais une projection. Tout consommateur TS qui doit DIRE dans quelle langue il sert (et pas seulement afficher un texte) l'appelle plutôt que de réécrire la boucle : c'est la réécriture qui a produit trois familles divergentes en trois cycles.

   **Les TROIS éventails de `messageNotificationFanOut` descendent le Prisme depuis le cycle 122.** `createReplyNotification` et `createMentionNotification` posaient `content: params.messagePreview` — l'original — et ne poussaient ni `translatedContent` ni `translatedLanguage` : une bannière de réponse ou de mention arrivait toujours dans la langue de l'expéditeur pendant que celle d'un message simple servait la traduction. Défaut DISTINCT de celui du cycle 121 (ABSENCE du Prisme, pas un mauvais rang). La descente est désormais un site UNIQUE côté serveur — `NotificationService.prismTranslation`, alimenté par `pushableTranslations` + `loadMessagePrismSource` — que les trois éventails partagent ; l'éventail de mentions relit la source UNE fois pour tous ses destinataires, la descente restant par lecteur.

   **Et un contenu résolu doit être SERVI, pas seulement transporté (cycle 122).** La descente ci-dessus alimente `translatedContent` / `translatedLanguage` sur le fil push — **des champs qu'AUCUN client ne lit** (mesuré : ni la NSE iOS, ni l'app, ni Android, ni le service worker web). Le seul texte que les trois plateformes rendent est `payload.body`, et il restait composé depuis l'aperçu ORIGINAL : le symptôme visé — deux textes pour un même message — survivait intact, une couche plus bas. **La question à poser à tout résolveur de Prisme n'est donc pas seulement « élit-il le bon rang ? » mais « qui AFFICHE ce qu'il élit ? »** — un correctif dont la valeur n'atteint aucun lecteur n'a corrigé personne. Le corps de la bannière ET le `Notification.content` persisté portent désormais le texte servi, sur les trois éventails ; `translatedContent`/`translatedLanguage` restent dans le contexte PERSISTÉ de la notification, mais **ne voyagent plus sur le fil APNs/FCM depuis #14319** : aucun lecteur mesuré, et une traduction en clair n'a rien à faire dans une charge que personne n'affiche. Seuls `content`/`originalLanguage` (pré-enregistrement NSE) et les clés de détail (lues par la NSE iOS, le service worker web et la coque Android) restent à côté du corps.

   **Ce qui traduit un aperçu dépend de ce que l'aperçu EST, et le site qui l'a COMPOSÉ est le seul à le savoir** : `Message.translations` ne traduit QUE `Message.content`. D'où `PreviewPrismBasis` (cycle 123), un type SOMME que l'éventail déclare — `message-content` (nominal) · `protected-placeholder` (éphémère / vue unique / flouté / chiffré : un placeholder, que rien ne traduit) · `transcript` + SA carte (`MessageAttachment.translations`). Un booléen « substituable ou non » ne pouvait pas dire la troisième forme, qui n'est pas non-substituable mais substituable par une AUTRE carte.

   **Le corps servi et les champs du fil sont DEUX PROJECTIONS D'UNE SEULE descente (cycle 123).** Ils venaient de deux résolutions parallèles, gardées différemment : `servedPreview` par la base de l'aperçu, `translatedContent`/`translatedLanguage` par rien. Pour un message à VUE UNIQUE, la bannière affichait donc son placeholder pendant que la charge APNs transportait à côté la traduction EN CLAIR du texte masqué — puis la persistait dans la ligne `Notification` (le pipeline de traduction n'ayant, mesuré, aucun gate sur `isViewOnce` / `isBlurred` / `expiresAt`). **La question à poser à un résolveur de Prisme est donc triple** : élit-il le bon rang (cycle 121) ? qui AFFICHE ce qu'il élit (cycle 122) ? et **que transporte-t-il À CÔTÉ de ce qu'il affiche** (cycle 123) ? La bannière d'un VOCAL descend sa propre carte depuis le même lot — `transcriptTranslationTexts()` (`packages/shared/types/attachment-audio.ts`) est le site UNIQUE du dépouillement `AttachmentTranslations` → `langue → texte`.

   **Cycle 124 — la protection était ANNONCÉE par deux champs et APPLIQUÉE par aucun.** Le cycle 123 a fermé le FIL d'un message protégé ; son CORPS était déjà perdu une couche PLUS HAUT que toute déclaration de base. `notificationPreviewForPush = firstAttachmentTranscript ?? notificationPreview` faisait gagner la transcription INCONDITIONNELLEMENT sur le placeholder que `protectedPreview` venait de composer : un vocal ÉPHÉMÈRE / à VUE UNIQUE / FLOUTÉ / CHIFFRÉ poussait **son texte transcrit entier sur l'écran verrouillé**. `previewIsProtectedPlaceholder` gouvernait `previewBasis`, jamais l'aperçu lui-même — et `pushPreviewBasis`, élisant `transcript` avant de regarder la protection, offrait en prime la carte de l'attachment à la descente, que seul le verrou `notificationLocKey` retenait.

   > **Un champ de service qui DÉCLARE une restriction ne la fait pas respecter.** La question à poser à toute garde n'est pas « est-elle posée ? » mais **« le texte qu'elle gouverne est-il bien celui qui part ? »**. C'est la forme du cycle 123 avec l'inversion qui la rend pire : ici l'hôte rend PLUS que ce que le résolveur autorise. La question à un résolveur de Prisme est donc QUADRUPLE — bon rang (121) ? qui l'affiche (122) ? que transporte-t-il à côté (123) ? **et le texte qu'il reçoit a-t-il le droit d'être là (124) ?**

   **Cycle 125 bis — répondre par un VOCAL poussait une bannière au CORPS VIDE.** `buildMessageNotificationBodyI18n` — le compositeur qui remplace un texte ABSENT par le libellé du premier média (« 🎤 Message vocal · 0:12 ») — n'était appelé que par `createMessageNotification`. Les éventails RÉPONSE et MENTION posaient `content: servedPreview(...)`, une projection plus PAUVRE : sur le MÊME message, les membres du fil voyaient la transcription et **celui à qui on répond ne voyait RIEN**. Site unique désormais : `servedBannerBody()`, et `NotificationBannerMedia` sépare la charge par l'USAGE de ses champs — ce qui compose un TEXTE (les trois) / ce qui transporte un FICHIER (le message simple seul, décision assumée : y attacher le média inline rouvrirait la surface que le cycle 125 vient de resserrer).

   > **Deux sites qui partagent le sous-helper d'une règle ont l'air de partager la règle.** La divergence ne se voit pas dans « qui appelle quoi » mais dans « qui appelle la COMPOSITION ». Et **un corps VIDE n'est pas « un autre choix de produit »** : le suivi avait été classé « décision produit » deux cycles de suite, ce qui était juste sur la langue et faux sur ce que l'utilisateur VOIT. Devant une telle étiquette, demander — *quel produit choisirait ça ?* Détail : `tasks/lessons.md` § 277.

   **Cycle 126 — et un lot qui fait CONVERGER une chaîne laisse derrière tout ce qui la QUALIFIE.** Deux champs de l'éventail n'ont pas suivi le lot ci-dessus, pour une raison qu'il faut dire à voix haute : **ils ne composent aucune chaîne.** `notificationLocKey` QUALIFIE le placeholder d'un message protégé (la NSE le rend depuis sa propre table) et sert de SECOND VERROU à `createNotification` ; `messageCreatedAt` / `messageType` portent l'horloge SERVEUR de la bulle que la NSE PRÉ-ENREGISTRE — sans eux, la bulle d'une réponse était datée par l'horloge du DEVICE et se rangeait au mauvais endroit du fil. `createMessageNotification` tenait les deux de sa relecture VIVANTE ; réponse et mention n'ont que `loadMessagePrismSource`, dont le `select` ne les demandait pas.

   > **Un lot qui partage une valeur composée doit énumérer ce qui voyage AVEC elle, pas seulement ce qui la compose.** Un champ qui QUALIFIE un texte — clé de localisation, horloge, type, base — ne se trouve pas en cherchant « qui compose ce texte ? » : par construction, il n'apparaît dans aucune composition. C'est la forme du cycle 125 rejouée un cran plus haut, et le même angle mort : le niveau d'abstraction du correctif rend invisible ce qui ne participe pas à sa phrase.

   Sites : `MessageBannerSource` (la source du Prisme ET l'horloge, deux types car deux questions), `messageClockFields()` et le `notificationLocKey` servi aux trois lots. Corollaire de structure : **un relais qui RECOPIE champ par champ est un inventaire à tenir à jour** — `createMentionNotificationsBatch` en recopiait neuf, retenant en silence chaque champ ajouté en amont. Il RÉPAND désormais, ne nommant que les deux champs qui changent de nom. Détail : `tasks/realtime-sync-audit-2026-08-24-cycle126.md`, `tasks/lessons.md` § 279.

   **Cycle 125 — les quatre gardes gardaient une CHAÎNE, et le fichier partait à côté.** `protectedPreview`, `previewPrismSource`, `prePersistedMessageFields` et le verrou du cycle 124 sont justes, testées, bien placées : toutes retiennent du TEXTE. Douze lignes sous la dernière, dans le même objet littéral, `firstAttachmentUrl: first?.fileUrl` partait sans aucune condition — et la NSE iOS télécharge cette URL puis l'attache en `UNNotificationAttachment` sans jamais regarder `notificationLocKey`. **Une photo à VUE UNIQUE s'affichait ENTIÈRE sur l'écran verrouillé sous une bannière disant « 👁️ 🖼️ ».** Aucun texte n'avait besoin de fuir pour que le secret parte.

   > **Une protection de CONTENU se mesure sur tout ce que la charge TRANSPORTE, jamais sur sa seule chaîne** — texte, fichier, nom de fichier, taille, durée, vignette, URL. Et le défaut ne se cachait pas dans un fichier oublié : il était dans l'objet voisin, écrit par la même main, invisible parce qu'il ne compose aucune chaîne. La question qui l'attrape se pose AU MOMENT du correctif : « la charge que ce site remet contient-elle autre chose que ce que je viens de garder ? », et elle se répond en lisant l'objet remis ligne à ligne.

   La protection d'un média se lit aux DEUX niveaux qui la déclarent : celui du MESSAGE (`protectedPreview`) et celui de la PIÈCE JOINTE (`maskedAttachment`, sa JUMELLE posée juste à côté d'elle — `MessageAttachment.isViewOnce / isBlurred / effectFlags`, que le `select` de l'éventail ne lisait pas du tout). Un seul prédicat, `mediaMayTravel`, gouverne `attachmentInfo` EN BLOC **et** `firstAttachmentTranscript` ; `createNotification` pose le second verrou sur `notificationLocKey`, dont `protectedPreview` est l'unique producteur du dépôt — sa présence est une DÉCLARATION de protection, jamais un indice. Détail : `tasks/realtime-sync-audit-2026-08-24-cycle125.md`, `tasks/lessons.md` § 275.

   **Le second suivi du cycle 122 est SOLDÉ au cycle 124 : le fil push porte enfin `content` et `originalLanguage`.** `NotificationService.prePersistMessage` (NSE) lisait ces DEUX clés ; le payload n'en portait AUCUNE (vérifié sur `createNotification`, seul producteur de `data`, et sur `PushNotificationService:785` qui pose `{...payload.data}`). La bulle pré-enregistrée au démarrage à froid était donc VIDE **et** étiquetée « en » pour tout le monde — la seconde moitié n'était pas dans le suivi, et c'est elle qui faussait la résolution du Prisme sur cette bulle. Ce qui voyage est l'ORIGINAL, jamais la traduction : `MessageRecord.content` est le champ d'origine, `originalLanguage` son étiquette, et la traduction a déjà `translatedContent`. `PreviewPrismBasis` y répond à une SECONDE question, distincte de « qu'est-ce qui traduit cet aperçu ? » : seul `message-content` EST le contenu du message.

   **Le suivi du cycle 124 — « les éventails RÉPONSE et MENTION ne portent aucune transcription » — est SOLDÉ au cycle 125 bis**, et ce qui QUALIFIE leur aperçu au cycle 126 (voir ci-dessus).

   **Le Prisme a DEUX faces, et les quatre familles ci-dessus n'en décrivent qu'une (cycle 125).** Elles gouvernent le CONTENU — quelle traduction servir. La seconde face est le **CADRAGE** : dans quelle langue on ADRESSE un lecteur (sujet d'e-mail, titre de notification, format de date). `NotificationService.resolveRecipientPrism` porte la distinction dans son doc-comment et rend les deux depuis UNE lecture — mais elle ne servait que les éventails de messages. **Dix-sept sites du gateway écrivaient vers un destinataire NOMMÉ en lisant `user.systemLanguage` en direct** : les onze e-mails transactionnels (réinitialisation de mot de passe, lien magique, vérification, changement de contact, suppression de compte, invitation, digest, diffusion), les notifications de diffusion et de nouvelle connexion, et les deux jumeaux de `SocketUser.language`. Site UNIQUE désormais : `services/gateway/src/utils/recipient-language.ts`, qui tient ENSEMBLE la forme du `select` et la descente — c'est la projection trop étroite, pas l'appel manquant, qui rend une descente impossible en aval sans qu'aucun témoin ne rougisse. Détail : `tasks/lessons.md` § Leçon 276.

   **Une énumération de sites porte DEUX affirmations** : « ces sites appliquent la règle » (vérifiable) et « ce sont les sites où la règle s'applique » (presque jamais vérifiée). Avant de se fier à une telle liste, demander : **cette règle gouverne-t-elle un autre TYPE DE CONTENU, et qui le résout ?** Le Prisme s'appliquant à TOUT le contenu (§ Cohérence), la réponse est en général oui — la troisième famille a été trouvée en posant exactement cette question. Et **un témoin de RANG s'écrit sur un rang AUTRE que le premier** : au rang 1, le court-circuit interdit et la règle juste rendent le même verdict, donc le témoin ne peut pas tomber. Détail : `tasks/lessons.md` § Leçon 261.

   **Web — suivi du cycle 120, SOLDÉ au cycle 123.** Les trois surfaces restées au rang 1 descendent désormais le prisme ordonné : COMMENTAIRES (`CommentList` → `CommentReplies` → `CommentThread` → `CommentItem`, câblé chez ses quatre hôtes : `PostDetail`, `StoryViewer`, `ReelsFeedScreen`), STATUS (`StatusBar` → `StatusPopover`, câblé par `PostsFeedScreen`) et STORIES (`StoryViewer`, les deux chemins legacy).

   **Le cycle 123 y a trouvé un défaut que « correct mais pas rang-conscient » ne décrivait pas** : sur le chemin legacy de `StoryViewer`, le CORPS de la story rendait `story.content` — l'ORIGINAL — pendant que la puce de `TranslationToggle` (montée `showContent={false}`, l'hôte positionnant le texte lui-même) annonçait la langue résolue. Le Prisme était ANNONCÉ sans être APPLIQUÉ. Le relais existait (`onDisplayedChange`) et sa documentation nommait exactement ce risque ; personne ne l'avait branché.

   > **Un hôte qui monte le résolveur en `showContent={false}` contracte une DETTE : rendre lui-même ce que le résolveur annonce.** Sans le relais, la surface est pire qu'une surface non câblée — elle AFFIRME une langue qu'elle ne sert pas. Chercher les hôtes de ce motif (`showContent={false}` sans `onDisplayedChange`) avant de conclure qu'une surface est « correcte ».

   Cette requête, lancée dans le même cycle, a rendu une QUATRIÈME surface : **`PostCard` — le corps d'un post dans le FIL**, rangé dans « fait » depuis le cycle 120 parce que `preferredLanguages` y arrivait bien. Ce qui manquait était en AVAL du résolveur. Le défaut y était pire qu'ailleurs : la variante `block` rend une zone « traductions disponibles » cliquable, et cliquer n'y changeait **rien** — le contrôle était INERTE. **Suivre une donnée jusqu'à son consommateur s'arrête un cran trop tôt : la suivre jusqu'au PIXEL.** Le témoin qui l'attrape n'interroge ni le rang ni le prisme, mais l'effet : « cliquer une traduction change-t-il le texte lu ? » — la loi 4 (« un contrôle existe s'il a un effet ») est ici un test de Prisme déguisé.

   Deux corollaires de forme, tirés du même lot :
   - **`preferredLanguages` est un tableau, donc son IDENTITÉ change à chaque rendu chez tout hôte qui le construit en ligne.** Couplé au relais, cela bouclait sans fin (effet → état de l'hôte → rendu → nouvelle identité → effet). L'effet de `TranslationToggle` dépend donc des trois PRIMITIVES servies, jamais de l'objet qui les porte : la boucle se referme à la source, quel que soit le site d'appel.
   - **Une chaîne de langues alimentant un résolveur se déclare AVANT les retours anticipés du composant** — dès qu'elle passe en `useMemo`, elle devient un hook.

   **Note de convergence (merge itération 257 ↔ cycle 123).** Les deux passes ont câblé COMMENTAIRES et STATUS en parallèle, à l'identique — l'implémentation retenue est celle de l'itération 257, la première mergée. L'itération 257 avait de plus IDENTIFIÉ le défaut du texte legacy de story et l'avait explicitement DIFFÉRÉ, en nommant la bonne raison : « y descendre le prisme désynchroniserait la pastille du texte — il faut d'abord câbler `onDisplayedChange` ». C'est exactement ce que le cycle 123 a fait, sur `StoryViewer` **et** sur `PostCard`, où le même motif était resté invisible parce que la surface figurait déjà dans la colonne des sites conformes.


## Architecture

```
apps/web (Vite + Preact + Capacitor : web, PWA, Android)   apps/ios (SwiftUI)
         ↓ WebSocket/HTTP              ↓ REST/WebSocket
services/gateway (Fastify 5 + Socket.IO + ZMQ)
         ↓ ZeroMQ (PUSH/SUB)
services/translator (FastAPI + PyTorch + Whisper + TTS)
         ↓
MongoDB 8 (Prisma) + Redis 8
```

### Monorepo Structure
```
apps/web/          → Vite + Preact + Capacitor (web, PWA et coque Android ; image 3400)
apps/ios/          → SwiftUI iOS app
services/gateway/  → Fastify 5 API + WebSocket (port 3000)
services/translator/ → FastAPI ML service (port 8000)
packages/shared/   → TypeScript types, Prisma schema, encryption
packages/MeeshySDK/ → Swift SDK for iOS
infrastructure/    → Docker, Traefik, env configs
scripts/           → Deployment & maintenance scripts
tests/             → E2E tests (Playwright)
docs/              → Architecture & feature documentation
```

### Build System
- **Package Manager**: **bun 1.3.14 (default locally — CI parity)**, pnpm 9+ (required: Turborepo runs on pnpm). The CI runs install/build/tests under bun by default (`PACKAGE_MANAGER` defaults to `bun`, `BUN_VERSION: '1.3.14'`). Run bun locally too — `node/jest` reports a higher, non-CI coverage number (gateway: ~67.5% node vs **62.9% bun**, identical on Node 22; the gap is bun-vs-node, NOT a Node version gap — all CI is Node 22).
- **Orchestrator**: Turborepo with remote caching
- **Workspaces**: `apps/*`, `services/*`, `packages/*`

### Local Test Parity (bun)
Reproduce CI coverage locally — the prerequisites below are what CI does automatically:
```bash
bun install --ignore-scripts --no-save                        # --no-save: see the bun.lock note below
cd packages/shared && npx prisma generate --generator client  # else ~17 gateway suites fail (commentId/PostMediaSelect)
cd packages/shared && bun run build                           # else SocialEventsHandler fails (CommentMediaUpdatedEventData missing from dist)
cd services/gateway && bun run test:coverage                   # 740/740 suites green
```

**`bun.lock` ne se committe que depuis le bun épinglé par la CI** (#20026). Un
bun plus récent (1.4.x des conteneurs de session) réécrit `bun.lock` de
`lockfileVersion` 1 en 3 sans changer une dépendance, et la CI comme les images
Docker ne le relisent plus. **Mesuré deux fois le 2026-12-04** : une session l'a
réécrit en format 3 et Docker a rendu « Unknown lockfile version » (`597086f606`).

**Et quand un lot DOIT committer `bun.lock`, voici comment obtenir le bun épinglé**
(#21512) : `bun.sh` est refusé par le proxy sortant des conteneurs, mais le
binaire est sur npm —

```bash
npm pack @oven/bun-linux-x64@1.3.14          # la version de BUN_VERSION, jamais « latest »
tar xzf oven-bun-linux-x64-1.3.14.tgz -C /tmp/bunpin
/tmp/bunpin/package/bin/bun --version        # vérifier AVANT d'installer
/tmp/bunpin/package/bin/bun install --ignore-scripts
node scripts/check-bun-lockfile-parity.mjs   # le gate dit si le format a tenu
```

Sans cette voie, l'interdit ci-dessus n'est pas praticable, et c'est ainsi qu'on
finit par committer un lockfile de format 3. D'où `--no-save` ci-dessus ; un `bun.lock` modifié
que le hook de fin de session réclame de committer se restaure, il ne se pousse
pas. `node scripts/check-bun-lockfile-parity.mjs` (job `quality`) le refuse, et
exige le même `BUN_VERSION` dans tous les workflows et Dockerfiles ; monter bun
se fait dans un lot dédié qui déclare le format écrit dans le script et
committe le lockfile migré.

**UN ARTEFACT PÉRIMÉ REND UN ROUGE QUI RESSEMBLE À UN DÉFAUT DU DÉPÔT**
(#20315). Les trois commandes ci-dessus ne manquent jamais bruyamment : elles
manquent sous la signature du code que quelqu'un d'autre vient de fusionner.
Mesuré trois fois dans la nuit du 2026-11-21 au 22, sur un arbre à jour de
`dev` — trois trace différentes, aucune ne disant « ton arbre n'est pas
préparé » :

| artefact périmé | ce que le rouge DIT | la commande qui l'efface |
|---|---|---|
| `packages/shared/dist` | `TypeError: communitiesEndpoints.byIdJoinLink is not a function` (5 rouges `apps/web`) | `cd packages/shared && bun run build` |
| `packages/shared/dist` | `Clé du jeu « undefined » lue en « fr » avant que sa partie du catalogue soit chargée` (2 rouges `apps/web`) | idem |
| client Prisma généré | `TS2353: 'joinLinkPausedAt' does not exist in type 'CommunityUpdateInput'` (`tsc` passerelle) | `cd packages/shared && npx prisma generate --generator client` |

> **Un rouge local qui nomme le code d'un lot fraîchement fusionné se confronte
> d'abord à l'ARBRE, pas au lot.** La CI construit `shared` et génère le client
> elle-même, donc elle ne voit jamais ces trois-là : un rouge local que la CI
> ne reproduit pas est un rouge d'arbre jusqu'à preuve du contraire.

> **ET CE TABLEAU SE LIT DANS LES DEUX SENS : un VERT local que la CI contredit
> est le même artefact périmé** (mesuré le 2026-12-04). Un témoin de `apps/web`
> rendait 19 verts chez nous et tombait en CI, parce que l'ensemble qu'il
> compare vient de `@meeshy/shared` et que `dist` précédait la fusion de `dev`
> qui l'avait enrichi. Ce sens-là est le pire des deux : **un rouge pose une
> question, un vert n'en pose aucune** — et un chiffre de suite mesuré sur un
> `dist` périmé part dans un corps de PR sans que rien ne demande à être
> vérifié. Les trois commandes ci-dessus ne sont donc pas un remède à un
> symptôme : ce sont les **préconditions d'une mesure**, à rejouer après CHAQUE
> fusion de `dev` et avant de citer un chiffre. L'ordre est : `fetch` → `merge`
> → `bun run build` dans `packages/shared` → `prisma generate` → les suites.

**Et la quatrième ligne n'est pas un ARTEFACT : c'est un BINAIRE SYSTÈME absent**
(mesuré le 2026-11-28). **SIX suites** rendent **17 rouges** dans un conteneur
de session, sur un arbre PARFAITEMENT à jour de `dev` et préparé selon les trois
commandes ci-dessus — mesuré sur la suite ENTIÈRE du gateway le 2026-11-28 au
soir (3 090 / 3 096 suites vertes, 45 964 / 45 982 témoins verts) :

| suite | ce qui tombe |
|---|---|
| `services/gateway/src/__tests__/unit/services/UploadProcessor.heif-conversion.test.ts` | « la ligne désigne un JPEG lisible, l'original HEIC est gardé dans `renditions` » et son jumeau chiffré |
| `services/gateway/src/routes/uploads/__tests__/tus-handler-heif-conversion.test.ts` | le même défaut sur le transport résumable |
| `services/gateway/src/services/attachments/__tests__/ExifStrip.gain-map.test.ts` | la carte de gain d'un HEIC |
| `services/gateway/src/services/attachments/__tests__/ExifStrip.orientation.test.ts` | l'orientation EXIF (`jpegtran`) |
| `services/gateway/src/services/attachments/__tests__/avif-variants.test.ts` | les variantes AVIF (`avifenc`) |
| `services/gateway/src/services/attachments/__tests__/heif-upload-conversion.test.ts` | la conversion HEIC à l'envoi |
| `services/gateway/src/services/stickers/__tests__/stickerAssetGate.images.test.ts` | un HEIC admis comme sticker (2 témoins) — **SEPTIÈME suite, mesurée le 2026-12-12 sur la suite entière (3 461 suites)** |

> **Ce compte a été écrit « trois suites, 4 rouges » le matin du 2026-11-28,
> remesuré SIX suites / 17 rouges le soir, puis SEPT suites / 20 rouges le
> 2026-12-12 — sur un dépôt inchangé sur ce point.** La septième n'est pas une
> régression : elle a paru parce que le cycle 247 a lancé la suite ENTIÈRE pour
> une autre raison, et elle vit dans une famille (`stickers`) que les six
> premières ne nommaient pas. **Un tableau de suites est une énumération, donc
> il porte la seconde affirmation que personne ne vérifie** (leçon 261) : ce
> compte-ci se remesure, il ne se cite pas. L'écart ne vient pas d'une régression : les trois premières ont été
> trouvées en rejouant les suites que le lot du matin touchait, et les trois
> autres n'ont paru qu'à la suite ENTIÈRE. **Un compte est une AFFIRMATION, et
> sa PORTÉE en est une aussi** (§ cliquet des schémas de réponse) : « j'ai
> mesuré 3 » et « il y en a 3 » sont deux phrases, et seule la seconde envoie
> quelqu'un conclure que son arbre est sain. Le remède n'est pas un chiffre
> plus gros, c'est de dire sur QUOI il a été compté — d'où la parenthèse
> ci-dessus.

Les trois premières sont dans la **voie de parité**
(`node scripts/ci/voie-parite.mjs --liste gateway`), donc elles rougissent au
premier job de la CI — celui qu'on regarde en premier.

La cause est que la CI installe `ffmpeg`, `jpegtran`, `avifenc`, **`heif-convert`**
et, depuis #21126, **`redis-server`** (étape « Install ffmpeg, jpegtran, avifenc,
heif-convert and redis-server (gateway) ») et que les conteneurs de session n'ont
que `ffmpeg` et `redis-server`. **Le discriminant est une commande, pas une
lecture de code** :

```bash
for b in heif-convert avifenc jpegtran ffmpeg redis-server; do printf '%-14s ' "$b"; command -v $b >/dev/null && echo présent || echo ABSENT; done
```

> **`redis-server` est entré dans cette liste par l'autre bout, et c'est la
> leçon de #21126.** Les quatre premiers RENDENT un rouge quand ils manquent :
> ils sont pénibles et honnêtes. Les deux suites qui exigent un Redis réel —
> dont celle qui prouve que la frappe n'atteint pas, **depuis un autre nœud**, un
> lecteur que la loi des cercles refuse (#21081, #16800) — se SAUTAIENT, et une
> suite sautée est VERTE. Mesuré sur le run 47342959710 : les tranches 2/3 et
> 3/3 du job passerelle rendaient chacune « Test Suites: 1 skipped », et la
> propriété de sécurité n'était gardée par personne. **Le discriminant d'un saut
> n'est donc pas la disponibilité du binaire mais l'ENVIRONNEMENT** : hors CI on
> saute en le disant, sous CI on rougit (`services/gateway/src/__tests__/helpers/redis-server-suite.ts`,
> site unique). Un conteneur de session reste donc silencieux sur ces deux
> suites ; la CI ne peut plus l'être.

Ce rouge se distingue des trois autres par ce qu'il demande : **rien.** Il n'y a
pas de commande qui l'efface, il n'y a qu'un fait à connaître — d'où sa place
ici. La confirmation se fait en rejouant la suite sur `origin/dev` NU : si les
mêmes témoins y tombent, aucun lot n'est en cause. C'est la mesure qui a été
faite, et c'est la seule qui tranche.

> **Un rouge reproductible sur `dev` nu n'accuse pas un lot — mais il n'accuse
> pas forcément l'ARBRE non plus.** La règle d'au-dessus envoie vérifier les
> artefacts ; quand ils sont tous à jour, la question suivante est
> **« qu'est-ce que la CI INSTALLE que je n'ai pas ? »**, et elle se répond dans
> le workflow, jamais dans le dépôt.

**Et la cinquième espèce ne demande ni commande ni paquet : LE RUNNER N'EST PAS
LE MÊME** (mesuré le 2026-12-04, #21472). La CI épingle `BUN_VERSION: 1.3.14` ;
un conteneur de session tourne sous le bun courant (1.4.4 au 2026-12-04), et
leurs runtimes ne se comportent pas pareil. Mesuré, même fichier, deux
runners :

| ce qui diverge | 1.3.14 (CI) | 1.4.4 (session) |
|---|---|---|
| `AsyncLocalStorage.enterWith()` dans un `beforeEach`, relu dans le corps du témoin | le store arrive | `undefined` (chaque hook et le corps sont des contextes frères) |

Ce seul écart rendait `apps/web/src/test-support/act-leak-guard.test.ts` rouge
en conteneur et VERT sur `dev` — et le cycle 229 en a conclu, à tort, que la
garde anti-cascade du web était cassée dans le dépôt.

> **Avant d'écrire « cassé sur `dev` », rejouer sous le bun que la CI ÉPINGLE**
> (`curl` de la release `bun-v<BUN_VERSION>`, deux minutes) **ou lire le job de
> `dev` lui-même.** Les quatre espèces précédentes s'effacent par une commande
> dans le dépôt ; celle-ci ne s'efface pas — elle se CONSTATE, et le
> discriminant est un numéro de version qui ne se lit nulle part dans le code.

**Et la SIXIÈME espèce ne demande rien du dépôt : elle demande de NE PAS TOUT
LANCER À LA FOIS** (mesuré le 2026-12-13, #23657). La suite ENTIÈRE de la
passerelle (`npx jest -w 2`, sans filtre) sature la mémoire du conteneur de
session — le noyau tue un processus, et deux suites tombent pour cette seule
raison :

| suite | dans la passe entière | lancée SEULE |
|---|---|---|
| `services/gateway/src/__tests__/tsc-never-loaded-tests-ratchet.test.ts` | ROUGE (109 s) | **VERT** |
| `services/gateway/src/__tests__/unit/routes/admin/admin-monitoring.test.ts` | ROUGE (32 s) | **VERT** |

Ce n'est pas un tirage : le cliquet #6160 lance `tsc` sur TOUS les fichiers de
test (le plus gros processus de la suite), et sous pression sa sortie rapetisse
— c'est alors son témoin de NON-VACUITÉ qui tombe, en disant « la commande voit
bien un corpus substantiel ». Il fait son travail ; simplement, **ce message se
lit comme « le dépôt a changé » alors qu'il dit « ma mesure n'a pas eu lieu »**.
`admin-monitoring` est une suite de route lente, qui dépasse son délai.

> **Le discriminant de cette espèce n'est ni une lecture ni une commande : c'est
> une RELANCE ISOLÉE.** Une suite rouge dans la passe entière et verte seule est
> de cette espèce. Le remède est de filtrer (`--testPathPatterns`), de baisser
> `-w`, ou de lancer par tranches — ce que la CI fait déjà (trois tranches).

Le compte ci-dessus **se remesure, il ne se cite pas** (leçon 261) : la même
passe a rendu 3 491 suites vertes sur 3 500 et 49 953 témoins sur 49 975, les
sept autres rouges étant les binaires absents du tableau ci-dessus.
**ET « `dev` est-elle verte ? » SE LIT PAR UNE COMMANDE, jamais en remontant la
liste des runs** (#21661) :

```bash
node scripts/ci/dev-verte.mjs     # 0 vert · 1 rouge · 3 aucun verdict · 2 lecture impossible
```

Deux pièges que cet outil existe pour éviter. **Une ANNULATION n'est pas un
verdict rouge, c'est l'ABSENCE de verdict** : la cadence de fusion évince la
plupart des runs de `dev` avant qu'ils démarrent — 43 des 50 derniers le
2026-12-05 — et les compter comme des échecs fait paraître la branche rouge
quand elle n'a pas été jugée. **Et un verdict porte sur un SHA, pas sur une
branche** : l'outil dit de combien de commits `dev` a avancé depuis, parce qu'un
vert à neuf commits de la tête ne dit rien des neuf. Un `schedule` de `ci.yml`
rend un verdict complet toutes les deux heures hors du groupe des poussées —
décision, coût et levier dans `infrastructure/verdict-planifie-de-dev.md`.

**ET « QUELS CLIQUETS TRANSVERSES MON DIFF PEUT-IL CASSER ? » SE LIT PAR UNE
COMMANDE, jamais par une liste** (#23775) :

```bash
node scripts/ci/gates-transverses.mjs --liste gateway   # zones : gateway · shared · web
node scripts/ci/gates-transverses.mjs gateway           # les JOUE : 0 vert · 1 rouge · 2 lecture impossible · 3 verdict PARTIEL
node scripts/ci/gates-transverses.mjs --self-test       # la dérivation, prouvée sur un inventaire mesuré, zone par zone
```

La raison d'être est double, et MESURÉE le 2026-12-13 : deux lots du même run ont
rendu `dev` ROUGE sur un cliquet que leurs gates ne contenaient pas —
`gateway-file-size-budget` (#4426, un fichier passé de 999 à 1 005 lignes) et
`tsc-never-loaded-tests-ratchet` (#6160, quatre `TS2741` sur des doubles d'un
port élargi). Le second est le plus instructif : **`tsconfig.json` EXCLUT les
tests**, donc le `tsc --noEmit` joué à chaque lot ne lisait AUCUN des fichiers
fautifs.

> **Un cliquet transverse ne se reconnaît pas à son SUJET, donc un choix de
> gates « par domaine » ne l'atteint jamais** — aucun de leurs noms ne contient
> un mot du domaine d'un lot. Et le premier remède écrit après la première
> régression (« jouer les trois cliquets de budget ») était lui-même une LISTE
> CHOISIE À LA MAIN, donc du même genre que l'erreur qu'il corrigeait : c'est un
> balayage, pas une liste, qui a trouvé la seconde avant la CI.

La liste se DÉRIVE du contenu, comme celle de `voie-parite.mjs` : un cliquet
transverse est un test qui **INVENTORIE** (parcours d'arborescence,
`git ls-files`, lancement d'un compilateur) au lieu d'exercer une unité, et la
dérivation suit les imports d'un cran parce qu'« une loi portée par un helper
devient illisible au balayage qui la garde ». Complémentaire de `voie-parite.mjs`
et non son double : celle-ci relève les tests qui lisent HORS de leur zone,
celui-ci ceux qui INVENTORIENT la leur — et c'est par là que les deux
régressions sont passées.

**Et un verdict TOUJOURS rouge n'apprend pas à regarder, il apprend à ignorer.**
Sept des 225 cliquets dépendent de binaires que la CI installe et qu'un conteneur
de session n'a pas (`heif-convert`, `avifenc`, `jpegtran` — famille `ExifStrip`,
`avif-variants`, `stickerAssetGate`), si bien qu'un verdict rendu sans le dire
serait rouge en permanence hors CI. La commande SONDE donc les binaires et rend
**3, verdict PARTIEL**, en renvoyant à la famille documentée : *ce qui n'y figure
pas est à vous*. La dépendance n'est pas dérivable du contenu — mesuré, des trois
suites qui tombent une seule nomme son binaire — et la sonde ne prétend PAS dire
laquelle est tombée pour cette raison ; elle dit que l'environnement est
incomplet. C'est le symétrique du reproche fait à une suite sautée (#21126) : le
discriminant est l'ENVIRONNEMENT, et il se dit.

**Sa limite est écrite et gardée** : un inventaire n'est pas toujours un
inventaire de FICHIERS (`route-manifest-ratchet` inventorie la table des routes
du serveur ASSEMBLÉ), donc une courte liste DÉCLARE ce qu'aucun signal de contenu
ne peut voir, chaque entrée avec sa raison — et l'auto-test refuse une entrée
qui n'existe plus comme une entrée devenue dérivable.

**TROIS ZONES depuis #23778**, chacune avec son lanceur (`jest`, `vitest run`,
`bun test`) et son inventaire mesuré, le code de sortie restant le contrat :

| zone | cliquets | sur | part |
|---|---|---|---|
| `gateway` | 225 (224 dérivés + 1 déclaré) | 3 546 | 6,3 % |
| `shared` | 45 | 506 | 8,9 % |
| `web` | 72 | 3 228 | 2,2 % |

La dérivation est la MÊME dans les trois, mesuré plutôt que supposé ; les signaux
propres à bun et vite (`Bun.file`, `import.meta.glob`, `new Glob(`) ont été
ajoutés et rendent UN cliquet de plus au web, aucun ailleurs — et ce cliquet est
dans l'inventaire, sans quoi l'ajout serait une décoration.

> **ET IL Y A DEUX FAMILLES DE CLIQUET TRANSVERSE, dont le dépôt a déjà
> l'instrument de l'autre.** Un cliquet l'est parce qu'il INVENTORIE sa zone —
> c'est celui-ci — ou parce qu'il LIT HORS d'elle, et c'est `voie-parite.mjs`
> (#12558), qui le fait mieux : sa regex nomme les racines hors zone, zone par
> zone. Trois cliquets manifestement transverses échappent donc à cette
> commande-ci et pas à l'autre (`redis-server-installed-where-the-gateway-suite-runs`,
> `ios-catalog-parity`, `brand-assets`). Les deux ne se subsument pas, et les
> composer doublerait la voie de parité, qui est déjà le PREMIER job de la CI :
> la commande NOMME l'autre en finissant. **Et pour `shared`, la seconde famille
> n'a AUCUN instrument** — `voie-parite.mjs` ne connaît que `web` et `gateway`,
> ce que la commande dit plutôt que de renvoyer vers une zone qu'elle ignore.

**`bun install` échoue derrière un proxy sortant.** Le postinstall de `grpc-tools`
télécharge un binaire préconstruit via une URL S3 que le proxy réécrit, et
`node-pre-gyp` rend `Could not parse s3 bucket name from virtual host url` — l'install
s'arrête là, laissant des arbres de workspace partiels. `bun install --ignore-scripts`
passe et suffit pour TOUS les gates du gateway : `grpc-tools` n'en sert aucun. Ne pas
lire l'échec comme un dépôt cassé.

Note de layout : bun 1.3 installe en mode ISOLÉ (store `node_modules/.bun` +
arbres de symlinks par workspace). Un `ls node_modules` maigre à la racine est
NORMAL — vérifier plutôt `services/gateway/node_modules` et `node_modules/.bun`.
Keep bun current with `bun upgrade`; bump `BUN_VERSION` in `.github/workflows/{ci,docker}.yml` in lockstep so local and CI never diverge.

## Development Philosophy

### TDD is Non-Negotiable
Every line of production code must be written in response to a failing test. RED-GREEN-REFACTOR in small, known-good increments:
1. **RED**: Write failing test first (NO production code without failing test)
2. **GREEN**: Write MINIMUM code to pass test
3. **REFACTOR**: Assess improvement opportunities (only if adds value)

Each increment leaves the codebase in a working state.

### Testing Principles
- Test **behavior**, not implementation
- Test through public API exclusively
- Use factory functions for test data (no `let`/`beforeEach` mutation)
- 100% coverage through business behavior
- No 1:1 mapping between test files and implementation files
- Use real schemas/types in tests, never redefine them

### TypeScript Guidelines
- **Strict mode always** across all TypeScript services
- No `any` types - ever (use `unknown` if type truly unknown)
- No type assertions without justification
- Prefer `type` over `interface` for data structures
- Reserve `interface` for behavior contracts only
- Define schemas first (Zod), derive types from them at trust boundaries

### Code Style
- **Immutable data only** - no mutation
- Pure functions wherever possible
- No nested if/else - use early returns or composition
- No comments - code should be self-documenting
- Prefer options objects over positional parameters
- Use array methods (`map`, `filter`, `reduce`) over loops
- **Budget de taille : 1000–1200 lignes par fichier (directive 2026-09-02, qui relâche le 800–1100 du 2026-08-28).** Le plafond DUR est 1200 ; 1000 est le seuil au-delà duquel un découpage se justifie sans se discuter. Le relâchement ne dispense de rien d'autre : un fichier déjà hors budget reste interdit d'ajout, et une dette héritée ne se solde pas en montant le plafond. Un fichier qui dépasse se DÉCOUPE — par responsabilité, pas par tranche arbitraire : une extension par surface, un type par fichier, les sous-vues chez elles. Ajouter à un fichier déjà hors budget est interdit : on extrait d'abord, on ajoute ensuite. Le budget vaut pour les sources écrites à la main (Swift, TS, Python) — pas pour le code généré ni les dépendances.
- **Cohésion d'abord (directive porteur 2026-10-19, #10988) : prioritaire sur le budget de lignes ci-dessus** — un type = une responsabilité, une fonction <= 80 lignes, un type <= 1 500 lignes en unité (déclaration + extensions), tenus par `apps/ios/scripts/check_cohesion_budget.sh` ; règles détaillées dans `apps/ios/CLAUDE.md` et `packages/MeeshySDK/CLAUDE.md`.
- **No redundant boolean + timestamp pairs** - a nullable `DateTime?` field is sufficient: `null` = false, non-null = true with timestamp. Never add a separate boolean (e.g. use `deletedAt: DateTime?` NOT `isDeleted: Boolean` + `deletedAt: DateTime?`)

### Preferred Tools
- **Language**: TypeScript strict mode (JS services), Swift (iOS), Python (translator)
- **Testing**: `bun test` + happy-dom (web), Jest/Vitest (gateway, shared), pytest (Python), XCTest (iOS)
- **Validation**: Zod (TypeScript), Pydantic (Python)
- **State**: Zustand (web), SwiftUI @Published (iOS)

### iOS TDD Requirements
- Every NEW service MUST define a protocol BEFORE implementation (name: `{ServiceName}Providing`)
- Protocols live in same file as concrete type, above the class declaration
- All ViewModels accept dependencies via init injection with `.shared` defaults
- Every PR MUST include tests for changed behavior
- Use XCTest for all iOS tests (Swift Testing for SDK pure model tests)
- `./apps/ios/meeshy.sh test` MUST pass before any commit
- Mock pattern: `Mock{ServiceName}` conforming to protocol, with `Result<T, Error>` stubs + call counts
- Test naming: `test_{method}_{condition}_{expectedResult}`

## Instant App Principles (Non-Negotiable)

These principles are mandatory alongside TDD. Reference: `docs/superpowers/specs/2026-03-17-architecture-bible-design.md`

### Cache-First, Network-Second
Every screen MUST display cached data IMMEDIATELY if available.
No spinner when cache has data (even stale). Skeleton/placeholder ONLY on empty cache (cold start).

### Stale-While-Revalidate
Use CacheResult<T> (.fresh/.stale/.expired/.empty) and distinguish each case.
Serve .stale immediately + silent background refresh. NEVER call .value directly — handle each case.

### Optimistic Updates
Every user action gets instant feedback. Network confirms after.
Capture snapshot → apply local → send network → rollback on failure.

### Offline Graceful Degradation
App MUST work offline for reads. Write actions queued (OfflineQueue). FIFO flush on reconnect.

### Zero Unnecessary Re-render
Leaf views: NO @ObservedObject on global singletons. Pass primitive values (isDark: Bool).
Use @Environment(\.colorScheme) for simple dark/light. Equatable + .equatable() on list cell views.

### Single Source of Truth
Each data type has ONE source. No reimplementation.
Language resolution: resolveUserLanguage() from packages/shared/.
Types: packages/shared/types/. iOS models: packages/MeeshySDK/.
Response format: sendSuccess()/sendError() from utils/response.ts.

## Workflow Orchestration

### 1. Plan Mode Default
- Enter plan mode for ANY non-trivial task (3+ steps or architectural decisions)
- If something goes sideways, STOP and re-plan immediately - don't keep pushing
- Use plan mode for verification steps, not just building
- Write detailed specs upfront to reduce ambiguity

### 2. Subagent Strategy
- Use subagents liberally to keep main context window clean
- Offload research, exploration, and parallel analysis to subagents
- For complex problems, throw more compute at it via subagents
- One task per subagent for focused execution

### 3. Self-Improvement Loop
- After ANY correction from the user: write the pattern as a new file `tasks/lessons/<AAAA-MM-JJ>-<slug>.md` (never in `tasks/lessons.md`, which is only the map)
- Write rules for yourself that prevent the same mistake
- Ruthlessly iterate on these lessons until mistake rate drops
- At session start, grep `tasks/lessons/` for your domain (`ls tasks/lessons | grep <mot>`), never read it all

### 4. Verification Before Done
- Never mark a task complete without proving it works
- Diff behavior between main and your changes when relevant
- Ask yourself: "Would a staff engineer approve this?"
- Run tests, check logs, demonstrate correctness

### 5. Demand Elegance (Balanced)
- For non-trivial changes: pause and ask "is there a more elegant way?"
- If a fix feels hacky: "Knowing everything I know now, implement the elegant solution"
- Skip this for simple, obvious fixes - don't over-engineer
- Challenge your own work before presenting it

### 6. Autonomous Bug Fixing
- When given a bug report: just fix it. Don't ask for hand-holding
- Point at logs, errors, failing tests - then resolve them
- Zero context switching required from the user
- Go fix failing CI tests without being told how

## Parallel Worktree Strategy

Pour les larges feature sets, utiliser git worktrees pour le travail agent parallele:

### Setup
```bash
git worktree add ../v2_meeshy-{branch-name} -b {branch-name} main
```

### Regles
0. **Jamais plus de 4 worktrees ouverts à la fois, toutes sessions confondues (directive porteur 2026-10-02).** Un worktree iOS pèse 5 à 11 Go (`Build`, `SourcePackages`, `node_modules`) : au-delà, le disque sature et les sessions s'arrêtent. Le hook `.claude/hooks/worktree-limit.sh` refuse le 5e (création de worktree en shell, `EnterWorktree`, agent isolé en worktree). Avant d'en ouvrir un : rapatrier `dev` dans un worktree inactif, fusionner dans `dev` ce qui doit l'être, puis le retirer (`git worktree remove`) — un worktree fusionné et inactif ne reste jamais ouvert.
1. Chaque worktree possede des fichiers specifiques -- JAMAIS deux worktrees sur le meme fichier
2. project.pbxproj: gere par le DERNIER worktree a merger uniquement
3. Ordre de merge: branches pure-UI d'abord, branches avec fichiers partages en dernier
4. Chaque agent lance `./apps/ios/meeshy.sh build` dans son worktree pour verifier
5. Apres tous les merges, clean build depuis main pour catcher les problemes d'integration

### Convention de nommage
```
feat/{area}-{feature}  ex: feat/settings-legal, feat/settings-account
```

### Worktree Directory
```
../v2_meeshy-{branch-name}  (sibling du repo principal)
```

## Task Management
Le pilotage est sur GitHub (§ « Pilotage du développement ») — aucun `tasks/todo.md` n'est créé ni maintenu.
1. **Plan First**: le plan = un milestone + ses issues (titres sémantiques, critère de fin par issue, dépendances)
2. **Verify Plan**: le porteur valide le milestone avant l'implémentation ; ce qui reste ouvert devient une issue `décision-produit`
3. **Track Progress**: `Status` du projet posé au démarrage (`In Progress`) ; une issue livrée est fermée par son commit (`Closes #n`)
4. **Explain Changes**: résumé de haut niveau à chaque étape, dans un commentaire de l'issue — pas dans un fichier
5. **Document Results**: commentaire de clôture = preuve (commit, gate, mesure) + dimensions mûres / restantes
6. **Capture Lessons**: un fichier `tasks/lessons/<AAAA-MM-JJ>-<slug>.md` après toute correction — seul tracker de fichier maintenu

## Core Principles
- **Simplicity First**: Make every change as simple as possible. Minimal code impact.
- **No Laziness**: Find root causes. No temporary fixes. Senior developer standards.
- **Minimal Impact**: Changes should only touch what's necessary. Avoid introducing bugs.
- **SDK Purity**: Le SDK (`packages/MeeshySDK/`) fournit des **building blocks** (atomes, services low-level, models, rule engines stateless). L'**orchestration UX produit** (View wrappers cascadant cache → downloader → policy, ViewModels, décisions "quand auto-DL", "quelle UI cascade") reste **app-side** (`apps/ios/Meeshy/...`, `apps/web/...`). Test du grain : si le composant appelle des shared singletons nommés Meeshy (CacheCoordinator stores nommés, MediaDownloadPreferencesStore, NetworkConditionMonitor) + encode une règle "quand faire X" → app. S'il prend des paramètres opaques et reste agnostique → SDK. Voir `packages/MeeshySDK/CLAUDE.md` pour la règle détaillée et le tableau de placement.

## Critical Rules

### Clés des services tiers : la passerelle les DISTRIBUE, elle ne les relaie pas (décision porteur 2026-12-08, #22989)
Un service tiers que le CLIENT appelle lui-même (KLIPY pour les GIF et les stickers, et tout service à venir du même genre) voit sa clé servie par **`GET /api/v1/integrations`**. La réponse est `{ <service>: { key } | null }`, pour la plateforme déclarée par `X-Meeshy-Platform`.
- **Aucune clé ne s'embarque dans une livraison** (ni binaire, ni bundle, ni `config.json`). Une clé par plateforme dans le `.env` du serveur (`<SERVICE>_IOS_API_KEY`, `<SERVICE>_WEB_API_KEY`, `<SERVICE>_ANDROID_API_KEY`) : changer une valeur atteint tous les clients livrés, sans nouvelle version. **Il n'existe aucune clé sans plateforme** (pas de `KLIPY_API_KEY`, décision porteur du 2026-12-09) : ni dans le `.env`, ni dans un compose, ni dans le code.
- **Ajouter un service** se fait en UNE ligne dans `CLIENT_INTEGRATIONS` (`services/gateway/src/routes/integrations.ts`), plus son témoin, ses variables dans les composes et le gabarit `.env`, et la régénération du manifeste et des catalogues. Jamais une route par service.
- **La passerelle ne relaie pas le service** quand le fournisseur exige l'appel depuis le client (KLIPY l'exige : un proxy demande son accord écrit). Le relais `/gifs` (#22996) est déprécié et se retire à usage nul (#23011).
- **Côté client** : lire `/integrations` à chaque lancement (pas de cache durable) ; `null` ⇒ fonction ABSENTE, jamais grisée ; respecter les obligations du fournisseur (pour KLIPY : invite « Search KLIPY », `customer_id` non identifiant, signalement des envois, aucun réhébergement). L'adresse IP vue par le fournisseur est dite dans les conditions d'utilisation, jamais par un avertissement dans l'app (décision porteur 2026-12-10, #23190).
- Décision : `services/gateway/decisions/2026-12-08-la-passerelle-distribue-les-cles-des-services-tiers-elle-ne-relaie-pas-22989.md`.

### Event Naming Convention
Socket.IO events use `entity:action-word` format with **hyphens** (NOT underscores):
```
message:send-with-attachments   (client → server)
message:new                     (server → client)
reaction:added                  (server → client)
```
Source of truth: `packages/shared/types/socketio-events.ts`

### Docker Environment Variables
**NEVER quote YAML env var values** in docker-compose files:
```yaml
# CORRECT
NEXT_PUBLIC_API_URL=https://gate.meeshy.me

# WRONG - causes double-quoting syntax errors in JS
NEXT_PUBLIC_API_URL="https://gate.meeshy.me"
```

### Database
- **MongoDB 8** with replica set (NOT PostgreSQL - copilot-instructions.md is outdated)
- **Prisma ORM** - Schema at `packages/shared/prisma/schema.prisma`
- IDs are MongoDB ObjectIds (24-char hex strings)

### Authentication
- **Registered users**: JWT via `Authorization: Bearer {token}`
- **Anonymous users**: Session token via `X-Session-Token` header (NO encryption)
- Roles: BIGBOSS > ADMIN > MODERATOR > AUDIT > ANALYST > USER

### Type Safety
- All shared types in `packages/shared/types/` - single source of truth
- Use `@meeshy/shared` imports across services
- Prisma schema generates DB types; manual types extend them
- NO `any` in shared package - use `unknown` with validation

## Development Environment

### Local Services (tmux "meeshy")
- Window 0: translator (FastAPI, port 8000)
- Window 1: gateway (Fastify, port 3000)
- Window 2: web (`bun run dev` dans `apps/web`, serveur Vite)

### Docker Environments
| Environment | Compose File | SSL | Domains |
|-------------|-------------|-----|---------|
| dev | docker-compose.dev.yml | HTTP | localhost:3100/3000/8000 |
| local | docker-compose.local.yml | mkcert | *.meeshy.local |
| prod | docker-compose.prod.yml | Let's Encrypt | meeshy.me |

### Production
- Server: `root@meeshy.me` at `/opt/meeshy/production/`
- Production docker-compose.yml differs from repo (different container/image names)
- Container names: `meeshy-frontend`, `meeshy-gateway`, `meeshy-translator`
- Healthcheck ~30s before Traefik routes traffic

### API Access & Authentication
**All API routes are prefixed** with `/api/v1/`:
```
Production: https://gate.meeshy.me/api/v1/
Staging:    https://staging.meeshy.me/api/v1/
Local:      http://localhost:3000/api/v1/
```

**Login endpoint**: `POST /api/v1/auth/login`
```bash
curl -X POST https://gate.meeshy.me/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"<user>","password":"<pass>"}'
```
Response: `{ data: { token: "jwt...", user: { ... } } }`

**Authenticated requests**: `Authorization: Bearer {token}`
```bash
curl https://gate.meeshy.me/api/v1/conversations?limit=10 \
  -H 'Authorization: Bearer {token}'
```

**Common API paths**:
| Resource | Endpoint |
|----------|----------|
| Login | `POST /api/v1/auth/login` |
| Register | `POST /api/v1/auth/register` |
| Conversations | `GET /api/v1/conversations` |
| Messages | `GET /api/v1/conversations/:id/messages` |
| User profile | `GET /api/v1/users/:id` |
| Update profile | `PATCH /api/v1/users/profile` |

### iOS Build
Always use `./apps/ios/meeshy.sh`:
```bash
./apps/ios/meeshy.sh build   # Build only (non-blocking)
./apps/ios/meeshy.sh run     # Build+install+launch+logs (BLOCKS)
```

### Test Credentials
Stored out-of-tree in `apps/ios/fastlane/.env` (gitignored). The
fastlane `release` lane reads `DEMO_USER` / `DEMO_PASSWORD` from
there and forwards them to App Review. CI injects the same vars from
GitHub Actions secrets (see `.github/workflows/ios-release.yml`).
Ask the team for the values or pull from the production password
manager — never inline them in this file again.

See `apps/ios/fastlane/SECRETS.md` for the full list of ENV vars
required by the fastlane lanes.

### Redis Rate Limit Reset
```bash
docker exec meeshy-local-redis redis-cli DEL "ratelimit:auth:login:ip:{ip}:{prefix}"
```

### Prisma Schema vs MongoDB Reality
Les champs de preferences de traduction (`translateToSystemLanguage`, `translateToRegionalLanguage`, `useCustomDestination`) sont maintenant modélisés dans le schema Prisma et utilisables dans `select`. Les champs `autoTranslateEnabled` (sur Conversation) et `profileCompletionRate`, `registrationCountry` (sur User) sont aussi modélisés. Plus besoin de casts `(user as any)`.

## Key Patterns

### Conversation Accent Color
Each conversation has a unique, deterministic accent color computed from its metadata:
```
primary = blend(languageColor×0.30, typeColor×0.30, themeColor×0.40)
secondary = hueShift(primary, +30°)
accent = hueShift(primary, −30°)
```
- Source: `packages/MeeshySDK/Sources/MeeshySDK/Theme/ColorGeneration.swift`
- Access: `conversation.accentColor` (hex string), `conversation.colorPalette` (primary/secondary/accent)
- Fallback: `DynamicColorGenerator.colorForName(name)` (hash → 20-color palette)
- Rule: ALL conversation-context components MUST use `accentColor`, never hardcode colors
- Semantic colors (error, success) remain static via `MeeshyColors`

### User Presence (source de vérité + palette)
États dérivés de `isOnline` (backend, autoritatif — garde anti-stale jusqu'à 5 min) + `lastActiveAt` (décroissance 60s/3min/5min) — règle produit 1/3/5 (2026-07-20) :
`online` (isOnline OU actif ≤ 60s) → **vert** `#34D399` (pulse) · `away` (≤ 3min) → **orange** `#FBBF24` · `idle` (≤ 5min) → **gris AFFICHÉ** `#9CA3AF` · `offline` (> 5min OU aucune donnée) → **aucun point**.
- **Offline = pas de pastille sur les avatars** (comme WhatsApp). Le gris `#9CA3AF` reste défini dans les maps centrales (`PRESENCE_HEX.offline` partagé, `PresenceState.offline.dotColor`) pour les affichages LABELLISÉS explicites (en-têtes de section « Hors ligne », badge story-intro, texte « vu il y a X »), mais les dots d'avatar ne le rendent jamais.
- Source de vérité TS : `packages/shared/utils/user-presence.ts` (`getUserPresenceStatus`) ; miroirs : iOS `UserPresence.state(now:)` (PresenceModels.swift), Android `Presence.kt` — toute évolution touche les 3 sites
- Mapping couleur CENTRAL (ne jamais redéclarer localement) : web — aucun miroir, `apps/web` CONSOMME `PRESENCE_HEX` / `presenceTone` de `@meeshy/shared/utils/user-presence` (`apps/web/src/components/avatar.tsx`), iOS `PresenceState.dotColor` (`MeeshyUI/Theme/PresenceStyle.swift`), Android `meeshyPresenceDotColor` (`MeeshyAvatar.kt`, renvoie `null` pour offline = pas de dot)
- **typing:start reçu = preuve d'activité** : les clients forcent localement online (iOS `PresenceManager.noteActivity`, web `lens-row.tsx` : un pair qui écrit est rendu `online` depuis le `typing-store`) — une personne qui écrit est TOUJOURS verte
- **Visibilité de la présence = amis acceptés, soi, ADMIN/BIGBOSS — rien d'autre (directive 2026-08-25).** Hors amitié acceptée, `isOnline` et `lastActiveAt` d'un autre utilisateur ne sont JAMAIS servis : ni par le partage d'une conversation, ni par la co-appartenance à une communauté, ni par un lien de story, ni à MODERATOR/AUDIT/ANALYST (= utilisateur ordinaire), ni à un viewer anonyme. Seule l'ACTIVITÉ (frappe, message envoyé) révèle qu'on est en ligne, et elle voyage par ses propres événements (`typing:start/stop`, `message:new`) — inchangés. Loi UNIQUE : `resolvePresenceVisibility()` (`packages/shared/utils/presence-visibility.ts`), résolue côté gateway par `PresenceVisibilityService.resolveForTarget(viewer, target)` / `resolveForTargets(viewer, ids)`, le viewer venant de `viewerFromRequest()` / `viewerFromAuthContext()` (`routes/users/presence-gate.ts`). Aucun site de service ne réécrit la boucle amitié/rôle ; `resolvePrefsOnly` (aveugle au viewer) a été SUPPRIMÉE et la garde `presence-visibility-viewer-aware-guard.test.ts` interdit son retour. Le broadcast `user:status` a pour audience les rooms `user:<id>` des amis acceptés + ADMIN/BIGBOSS connectés + soi (`socketio/presence-audience.ts`) — plus jamais les rooms de conversation ; `presence:snapshot` est résolu par destinataire. Un AGRÉGAT sans identité (« N en ligne ») n'est pas visé — mais **une SÉLECTION ou un ORDRE qui dépend de la présence révèle autant que le champ** (`?onlineOnly=`, `orderBy isOnline`, suggestions classées par `lastActiveAt`, `?lastActiveAfter=`) : la sélection se restreint d'abord aux ids autorisés puis se re-filtre sur la valeur SERVIE (`OnlineOnlyScope` / `servedOnline` / `mayOrderByRawPresence` / `servedOnlineFirst`, `routes/users/presence-gate.ts`), et **ce qui part À CÔTÉ du champ gardé** (`lastActiveAt` voisin, colonnes de la LIGNE via `include` + `additionalProperties: true`) est gardé aussi. Une entrée absente de la carte ⇒ masquée sauf ADMIN+ (`presenceFor`) ; `serializeConversationParticipant` est fail-closed. Clients : présence absente ⇒ aucun point — ils ne fabriquent rien, et ne GARDENT pas ce que le serveur retire (le web dérive la présence de la charge servie par `getUserPresenceStatus`, `apps/web/src/lib/view/conversation.ts` — aucun état local ne la prolonge). Détail : `services/gateway/decisions.md` § « Visibilité de la présence », `tasks/lessons.md` § 288.
- **L'Ami est BINAIRE, le Proche est détaillé (directive porteur 2026-10-31, #13928).** Parmi les amis acceptés, le niveau effectif décide de ce qui est servi : **Ami (FRIEND) = « en ligne » ou rien** — `isOnline` servi, `lastActiveAt` TOUJOURS nul, donc ni away/idle ni « vu il y a » — ; **Proche (CLOSE) et au-dessus = la présence complète** (règle 1/3/5, sous les préférences de la cible) ; sous Ami = rien ; soi, ADMIN/BIGBOSS, blocage et compte désactivé inchangés. La loi unique reste `resolvePresenceVisibility` (deux interrogations de la loi d'accès : `presence.online` puis `presence.detailed` — aucune autre porte ne les interroge, la garde `presence-visibility-viewer-aware-guard.test.ts` y veille avec l'interdit d'`areConnected`) ; `user:status` scinde son audience en trois sous-ensembles (`presenceStatusEmissions`, `friendLevels`) et `lastActiveAt` est nul dans la charge d'un Ami comme dans tout champ voisin. Clients : un `lastActiveAt` nul rend déjà « en ligne ou rien » (aucun miroir à changer, témoins de non-régression). Décision : `services/gateway/decisions/2026-10-31-la-presence-d-un-ami-est-binaire-celle-d-un-proche-est-detaillee.md`.
- **Entre deux comptes de l'équipe (ANALYST et au-dessus : ANALYST, AUDIT, MODERATOR, ADMIN, BIGBOSS — directive porteur du 2026-11-10), la présence est celle d'un Sang (2026-11-07, #16623).** La loi d'accès reçoit les DEUX rôles (`targetRole`, `isPlatformTeam`) et rend le niveau Sang aux outils de cercle de cette paire seulement : un MODERATOR lit la présence détaillée d'un collègue SOUS ses préférences (raison `level`, pas `role`), et `user:status` d'un sujet de l'équipe part aussi vers les collègues ANALYST, AUDIT et MODERATOR. Face à un utilisateur ordinaire, rien ne change : ces rôles restent des viewers ordinaires, et l'utilisateur ordinaire respecte les cercles. Décision : `services/gateway/decisions/2026-11-07-deux-comptes-de-l-equipe-ont-entre-eux-les-outils-de-cercle-16623.md`.
- **UNE exception, consentie et grossière (2026-09-27, #8285) : « X était sur Meeshy récemment ».** Quand X redevient actif (première socket authentifiée), ses amis acceptés ET les porteurs de son numéro / e-mail dans leur carnet reçoivent la notification `contact_recently_active` — au plus UNE fois toutes les 3 heures par X (`SET NX EX 10800`), sans heure ni identifiant apparié. Rien ne part si X a coupé `privacy.showOnlineStatus` ou `privacy.notifyContactsOnReturn` (« Prévenir mes contacts quand je reviens sur Meeshy », défaut activé) ; caché de la recherche ⇒ ses amis seulement. Le destinataire la coupe par `notification.contactActivityEnabled`. Aucune autre porte de présence ne change. Site unique : `services/gateway/src/services/notifications/contact-recently-active.ts` ; décision : `services/gateway/decisions/2026-09-27-le-retour-d-un-contact-s-annonce-une-fois-toutes-les-3-heures.md`.

### API Response Format (all services)
Le producteur unique est `sendSuccess()`/`sendError()` (`services/gateway/src/utils/response.ts`) ; la forme qu'il émet est déclarée par `packages/shared/types/api-schemas/error.ts` (`errorResponseSchema`) — ne pas la reproduire ici, elle a divergé une fois déjà (#4884). **`error` est une CHAÎNE PLATE, pas un objet** :
```typescript
{ success: boolean, data?: T, error?: string, message?: string, code?: string, pagination?: PaginationMeta }
```

### ZMQ Communication (Gateway ↔ Translator)
- Gateway PUSH → Translator PULL (port 5555)
- Translator PUB → Gateway SUB (port 5558)
- Multipart frames: Frame 1 = JSON metadata, Frames 2+ = binary data
- `binaryFrames[0]` is first binary (NOT index [1])

### Audio Pipeline
- Audio attachments go through REST `POST /messages` (primary) OR the `message:send-with-attachments` socket event (fallback when REST fails)
- The pipeline fires on BOTH paths — `MessageProcessor.handleAttachments` triggers `processAudioAttachments` regardless of source (no `source` gate)
- 3 stages: Transcription (Whisper) → Translation (NLLB) → TTS (Chatterbox)

### Async EventEmitter Hazard
- `emit()` does NOT await Promises
- Always wrap async Socket.IO/EventEmitter listeners in try/catch

## MeeshyComposer — la planche est le document de DESIGN maintenu

**Le document des VUES est `docs/product/MeeshyComposerDesign/MeeshyComposerMobile.dc.html` (+ son `support.js`), et il PRIME sur la planche là où les deux divergent — pour la DISPOSITION, la HIÉRARCHIE, les ÉTATS et les GESTES de chaque écran, et sous réserve de sa DATE.** Le document est arrêté au 2026-08-28 : **une directive porteur postérieure le supplante, et l'issue fermée fait foi.** *Exception en vigueur* — **la géographie du repos** (directive porteur du 2026-10-30, #13839) : la scène prend le plus grand 9:16 de la zone sûre et les contrôles se posent SUR elle — ✕, ↶ ↷, rangée des diapos, colonne de six boutons ronds, ⋯, et « Public · Publier ▾ » en bas ; le reste vit dans ⋯. Sur grand écran, la place libre autour du 9:16 (jamais la classe de taille) accueille deux rails LIBELLÉS — ce qu'on ajoute à gauche, « SÉLECTION » à droite — et Publier passe sous la scène (L6, `ComposerSceneArrangement`). `apps/ios/CLAUDE.md` § « Le composer se pose SUR LA SCÈNE » l'écrit. *(CLOS le 2026-10-30 — #13839, conservé pour l'histoire : « le document montre des contrôles posés SUR la scène ; #4561 et #4633 (fermées le 2026-08-31) ont tranché l'inverse, et `apps/ios/CLAUDE.md` § 1 l'écrit — aucun contrôle ne se pose sur le canvas, les rails vivent dans les couloirs du plateau. Sans cette clause, la règle de préséance ordonne littéralement de reproduire une géographie abandonnée. »)* **Et son SILENCE n'est pas une prescription** (retour porteur 2026-09-02, revert `328dd69026`) : une cible muette sur une dimension ne l'interdit pas. La vue `1b` ne dessine pas les rails du plateau ; elle ne dit pas de les retirer — les lire comme une interdiction a fait perdre une sémantique que le document n'exprimait pas (*à GAUCHE ce qu'on POSE sur la scène, à DROITE ce qui structure la PUBLICATION*). Le document prescrit ce qu'il MONTRE ; sur le reste, il se tait, et **ce qui existe et complète la cible s'agrège, ne se supprime pas.** **La SÉMANTIQUE — les noms et les règles — n'est ni à la planche ni au document des vues : elle est à `docs/product/meeshy-composer-modele.md`**, qui en est l'autorité déclarée (et que la garde `PlancheVocabularyGuardTests` cite comme référence de vocabulaire). **Et la sémantique de la LECTURE est à `docs/product/meeshy-reader-modele.md`** (#4769) — même rang, autre moitié : le premier dit ce qu'on écrit, le second ce qui le restitue. Il tranche notamment que le moteur partagé est le **player** (`MeeshyScenePlayer`) et non « le lecteur », ce dernier mot désignant partout dans le code l'état « en lecture, pas en composition » ; la loi 6 se relit donc « le PLAYER est l'aperçu ». La planche porte les features et leurs lacunes ; ce document porte les **31 écrans mobiles** à implémenter, chacun avec sa doctrine. Les captures de référence vivent dans `cible/<id>.png`, l'index dans `vues.md`, et `capture-cibles.js` régénère les trois d'UNE commande — aucune capture n'est posée à la main, donc aucune ne peut dériver du document en silence. Les trois planches larges (`4a` pipeline, `4d` refus motivés, `4e` budgets) ne sont **pas** des écrans : ce sont des critères de recette. Pilotage : milestone « Les 31 vues mobiles du composer sont implémentées » (#63), une issue par vue (#4071–#4101), vérifiées au simulateur `Meeshy-iOS26`. **Conformité = disposition, hiérarchie, états et gestes** ; polices, couleurs et rayons par le design system Meeshy — l'écart typographique avec le document est assumé. La refonte PRÉSERVE : l'ancien chemin reste routé tant que la matrice des 31 vues n'est pas complète, et le décommissionnement est un lot séparé.
`docs/product/planche-meeshy-composer.html` (ex-`docs/superpowers/specs/2026-08-19-meeshy-composer-views.html`, 100+ révisions) est la **vision de design vivante** du composer : matrice feature × état (`data-task` / `data-kind` / `data-state`), douze lois, inventaire, budgets, risques, et les VUES cibles (anatomie, scène 9:16, outils, timeline, étagère, viewers, 18 styles de texte, iconographie, éditeurs). C'est cette vision, validée, que MeeshyComposer / Scène / Timeline doivent reproduire à la fin.
- La planche porte la VISION ; **l'ÉTAT de chaque tâche est porté par son issue GitHub** (champ « Tâche P0 » = identifiant de ligne ; milestone « MeeshyComposer — livré » pour le fait). Une ligne de la matrice qui bascule (`docs(p0): …`) le fait dans le même commit que le gate, et l'issue correspondante se ferme / passe `In Progress` dans le même mouvement — si les deux divergent, l'issue a raison.
- **La source de vérité de la vision est le FICHIER du dépôt `docs/product/planche-meeshy-composer.html` (et sa version Markdown allégée `docs/product/planche-meeshy-composer.md`, avec captures des vues), jamais une URL d'artifact.** Un artifact peut disparaître à tout moment (compte, partage retiré, purge) ; le fichier tracké, non. Le fichier PEUT être republié en artifact comme rendu de design ÉPHÉMÈRE (autorisé), mais aucune référence de gouvernance ne dépend d'une URL — on ouvre le FICHIER.
- Les rendus des vues (PNG/PDF/captures) vivent dans `docs/product/planche-meeshy-composer/`, alimentent la version Markdown, et sont référencés par les issues du projet « Meeshy — pilotage ».

## Subdirectory CLAUDE.md Files
Each major directory has its own CLAUDE.md with domain-specific conventions:
- `apps/ios/CLAUDE.md` - SwiftUI iOS patterns
- `services/gateway/CLAUDE.md` - Fastify API patterns
- `services/translator/CLAUDE.md` - FastAPI ML patterns
- `packages/shared/CLAUDE.md` - Shared types & schema
- `packages/MeeshySDK/CLAUDE.md` - Swift SDK (core + UI targets)
- `infrastructure/CLAUDE.md` - Docker & deployment

## Architectural Decision Records
Each active development directory has a `decisions.md` file documenting key architectural choices (one file per decision under the sibling `decisions/` folder, #7711 — `decisions.md` keeps the map; `apps/web` still in one file):
- `apps/web/decisions.md` - le registre D-n du web (Vite + Preact + Capacitor) : état, routage, auth, i18n, build, coque Android
- `apps/ios/decisions.md` - MVVM, navigation, singletons, cache, security decisions
- `services/gateway/decisions.md` - Framework, WebSocket, ZMQ, encryption, rate limiting decisions
- `services/translator/decisions.md` - ML models, TTS backends, worker pool, package manager decisions
- `packages/shared/decisions.md` - Type system, validation, events, database, API format decisions
- `packages/MeeshySDK/decisions.md` - Dual-target, networking, sockets, cache, auth decisions

## Quality Gate
Codex will review your output once you are done. Self-evaluate and ensure consistent, coherent code before marking any task as complete.
