# 2026-11-30 — Le plafond de mentions : trois affirmations fausses, et le défaut d'à côté (#21033)

**Date** : 2026-11-30 · **Branche** : `claude/exciting-planck-zeemsj` · **Issue** : #21033

Suivi du cycle du 2026-11-29 (#20991 / #21050), dont l'audit adversarial avait
ouvert #21033 en cherchant « la mitigation qu'on supposerait devant une attaque
par volume de mentions ».

## Ce que l'issue affirmait, et ce que l'arbre dit

L'issue portait trois mesures. **Les trois sont fausses**, et c'est en les
refaisant que le vrai défaut est apparu.

| affirmation de #21033 | mesuré sur `dev` à `566cf1fa8` |
|---|---|
| « `validateMentionCount` / `messageValidationHook` — **aucun appelant de production** » | **TROIS appelants** : `messages-send.ts:275`, `messages-advanced-edit.ts:152` et `:647`, en `preHandler` |
| « max 50 per message » annoncé mais non branché | **branché**, et ailleurs : `MAX_MENTIONS_PER_MESSAGE` (`validation/mention-list.ts`) appliqué par TRONCATURE au point de convergence des deux sources (`computeValidatedMentions`), donc sur les deux transports |
| « 5/min per recipient — **introuvable** dans le code, sous aucune forme » | **existe** : `consumeMentionBudget` (`NotificationService.ts`), 5 par minute et par PAIRE, un seul site qui consomme depuis #17073, avec son fichier de témoins dédié |

### La PROVENANCE de la première affirmation, et pourquoi elle ne vient pas d'une inattention

Elle se trace sur trois documents du dépôt, et aucun des deux derniers n'a
remesuré :

| document | date | ce qu'il dit |
|---|---|---|
| `tasks/realtime-sync-audit-2026-08-23-cycle112.md:253` | 2026-08-23 | « `validateMentionCount` n'a **aucun appelant** … Code mort » — **et c'était vrai à cette date** : le lot l'avait mesuré pour décider de ne pas l'inclure |
| `tasks/realtime-sync-audit-2026-11-29-20971-demande-en-attente.md:74` | 2026-11-29 | « n'ont **aucun appelant de production** », sans mesure fraîche citée |
| #21033 | 2026-11-29 | le tableau de l'issue, recopié du précédent |

Le câblage en `preHandler` n'est pas daté par ce dépôt — le clone de session est
SUPERFICIEL (historique à partir du 2026-11-27), donc la seule chose honnête à
dire est qu'il EXISTE aujourd'hui sur trois sites. Ce qui se prouve, en
revanche, c'est la chaîne : une mesure juste de 2026-08-23 a traversé trois mois
et deux documents sans être refaite, et elle est arrivée dans une issue sous la
forme d'un fait.

> C'est la leçon « un suivi hérité est une AFFIRMATION » (cycle 107, trois
> cycles de recopie) appliquée au substrat le plus coûteux : **le corps d'une
> issue**, c'est-à-dire le document qu'on ouvre précisément pour savoir quoi
> faire. Et le mécanisme est le même : la recopie est gratuite, la mesure non.

Rien n'était donc « annoncé et absent ». Ce qui était vrai, c'est qu'une
annonce de deux lignes ne disait ni l'UNITÉ, ni le VERDICT, ni la PORTÉE des
deux plafonds — et c'est exactement par là que le défaut passait.

## Le défaut : deux gardes citent le même plafond et ne gardent pas la même règle

`messageValidationHook` refusait en **400** tout contenu portant plus de
cinquante occurrences de `/@([\w-]+)/`. Confronté à la loi :

| | la loi (`computeValidatedMentions`) | le refus REST |
|---|---|---|
| unité | PERSONNES distinctes, dédoublonnées (#17073) | occurrences de `@mot` |
| qui compte | un membre nommable de la conversation | tout `@mot`, une adresse e-mail comprise |
| verdict | **tronque** à cinquante | **refuse l'envoi ENTIER** |
| transports | REST **et** socket | REST seulement |

Les deux témoins ROUGES du lot nomment **zéro** personne et étaient refusés :

- cinquante-et-une **adresses e-mail** dans un message (`facture0@exemple.com` …)
  ⇒ `400` « Trop de mentions (51/50). Veuillez réduire le nombre de mentions. » ;
- **une** personne nommée cinquante-et-une fois ⇒ même refus, là où la loi
  retient une personne.

Le MÊME contenu passait par le transport socket, qui n'a aucun équivalent — et
qui est le chemin d'envoi primaire. Un utilisateur qui colle une liste de
contacts dans un message se voyait opposer un plafond de mentions.

Et le verdict du refus contredisait une décision ÉCRITE : le doc-comment de
`mention-list.ts` dit que le plafond tronque plutôt que de rejeter, « parce que
les deux sources décrivent la même intention, et un message ne doit pas échouer
pour avoir nommé trop de monde là où l'autre chemin se contente d'en retenir
cinquante ».

## La réparation, et ce qu'elle ne relâche pas

Les deux unités sont **retirées**, avec leurs trois câblages, et la raison vit à
la place qu'elles occupaient (`middleware/rate-limiter.ts`). Ce qui reste borne
toujours, et plus tôt :

| borne | où | avant quoi |
|---|---|---|
| taille du corps | `MAX_CONTENT_BYTES` (100 000) | la persistance |
| cinquante personnes | `computeValidatedMentions` — dédoublonnage **puis** troncature | toute requête Prisma |
| cinq notifications / minute / paire | `consumeMentionBudget` | la création de la notification |

Aucune de ces trois n'était portée par le refus retiré. Ce qui part avec lui est
un refus, pas une protection.

## Le `CLAUDE.md` du gateway dit maintenant ce que le code fait

La ligne de deux lignes devient quatre points qui nomment, pour chaque plafond,
son unité, son verdict, son site unique et sa portée. Et un quatrième point dit
ce qui n'existe PAS — le refus en amont — pour que le prochain lot ne le
réinvente pas en croyant restaurer une garde.

## Dette ouverte en chemin : #21078

`consumeMentionBudget` vit dans une `Map` d'INSTANCE. Le plafond est donc par
processus, pas par grappe : avec N passerelles, une paire obtient 5·N
notifications par minute, un redémarrage remet tous les compteurs à zéro, et
l'éviction de la carte (ordre d'INSERTION, pas d'ancienneté) libère le seau d'un
tiers. Les deux autres budgets du dépôt vivent dans Redis précisément pour cette
raison. Instruit, non corrigé ici : #21078.

## Preuve

| garde | verdict |
|---|---|
| les deux témoins du défaut | **ROUGES** avant (400 sur les deux), verts après |
| suites touchées par le retrait (9 suites de routes de message) | 468 témoins verts |
| `rate-limiter-pure` + tout `src/__tests__/unit/middleware` + `src/routes/__tests__` | 54 suites / 798 témoins verts |
| témoins de la règle qui RESTE (`MentionService`, `messageMentions`, `NotificationService.mentionBudget`, `mention-batch-concurrency`) | verts |
| `tsc --noEmit` passerelle | 0 erreur |
| cliquets `jest-suite-count`, `tsc-never-loaded-tests` | verts |
| voie de parité `gateway` | 119/122 suites vertes — les 3 rouges sont `heif-convert` / `jpegtran` / `avifenc` absents du conteneur (§ « un binaire système absent » du `CLAUDE.md` racine), mesuré par la commande discriminante |

Branche partie de `origin/dev` à `566cf1fa8` et le contenant.
