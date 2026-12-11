## Hériter la FORME d'un lot jumeau fait hériter ses MESURES — et c'est le coût du chemin, pas la forme du défaut, qui décide (cycle 246, #23402)

**Mesuré le 2026-12-11, cycle 246 (#23402), par l'audit adversarial du lot.** Le
lot fermait la troisième instance d'une classe bien établie — #21945 pour
l'envoi, #22036 pour les réactions, la même garde, le même `giveBack`, la même
allocation bornée. J'ai repris la forme, et **elle m'a fait reprendre deux choses
qui n'étaient pas des formes :**

### 1. Le discriminant

Les jumeaux décident sur ce que le geste PRODUIT : « la base a-t-elle bougé ? ».
J'ai écrit l'équivalent — `attempts.every(a => a === 'already-noticed')` — et il
est juste pour un geste qui touche UNE ligne. Mon chemin, lui, est une **boucle
sur jusqu'à cinquante messages**, et un message jugé puis écarté `continue` **sans
pousser d'attempt**. Donc une déclaration `[une sentinelle déjà annoncée,
49 sondes jamais lues]` était REMBOURSÉE, et les 49 `judge` qu'elle avait payés —
quatre lectures chacune — devenaient gratuits.

> **Un discriminant écrit sur ce qu'une boucle PRODUIT ne voit pas ce qu'elle a
> DÉPENSÉ sans rien produire.** Le trou n'est pas dans la condition, il est dans
> l'ensemble sur lequel elle porte : `attempts` ne contient que les tours qui
> sont allés au bout. Devant un discriminant de rendu posé après une boucle,
> demander : *quels tours n'ont rien mis dans l'ensemble que je teste, et
> qu'ont-ils coûté ?*

Le plus instructif : **je voulais exactement la bonne propriété et je l'avais
écrite** dans le doc-comment — « une déclaration dont les messages sont
simplement non annonçables ne se rend PAS ». C'est vrai de la déclaration
HOMOGÈNE (aucun attempt ⇒ `length === 0` ⇒ pas de rendu) et faux de la MIXTE. Une
intention juste, une garde qui couvre le cas facile, et le cas utile ouvert.

### 2. La justification du dimensionnement

J'ai écrit que l'allocation (18 = 6 × 3) était sûre parce qu'elle était « bornée,
par compte, et **sous le limiteur global de 300 req/min par IP** », et que c'était
« **la même forme que le 20 → 80 de #21945 et le 30 → 120 de #22036** ». Les deux
phrases sont fausses, et chacune se vérifiait en une commande :

- `registerGlobalRateLimiter` est un plugin **Fastify** : il ne gouverne que les
  routes HTTP. Le transport NOMINAL de ce geste est l'événement socket — le REST
  est le repli — et il n'existe **aucun** throttle global au niveau socket
  (`grep -rn "io.use\|socket.use(\|onAny" src/socketio/` ⇒ rien). **Le filet que
  j'invoquais n'était pas là.**
- « Même forme » était vrai et sans rapport. Ce qui compte est *requêtes ×
  lectures par requête* : ~240 pour l'envoi, ~360 pour la réaction, **~4 800**
  ici — parce que `messageIds` est plafonné à 50, que le plafond d'avis ne borne
  que les écritures, et que le juge coûte quatre lectures par message.

> **Deux lots de la même classe peuvent avoir le même défaut et deux ordres de
> grandeur d'écart dans ce que leur correctif dispense.** La question à poser à
> toute allocation n'est pas « quelle forme ont mes jumeaux ? » mais **« que
> devient gratuit, en lectures, quand je rends ce jeton — et sur ce chemin-ci ? »**.
> Le nombre se calcule : plafond du lot × lectures par requête.

Et ces deux phrases ont passé ma relecture **précisément parce qu'elles sonnaient
comme les lots jumeaux**. Une justification empruntée porte l'autorité du lot
d'origine sans porter sa mesure.

### Le remède qui a marché

Aucun des deux défauts n'a été trouvé par relecture. Les deux l'ont été par un
**audit adversarial lancé sur le diff pendant que la CI tournait**, à qui j'avais
demandé nommément de casser le discriminant et de chiffrer l'amplification — et à
qui j'avais dit de ne pas approuver par politesse. Il a rendu « non bloquant,
aucune régression » **et** « c'est l'ARITHMÉTIQUE et le VOCABULAIRE qui ne
tiennent pas ».

C'est la deuxième fois dans le même cycle qu'un relecteur indépendant attrape ce
qu'une relecture ne pouvait pas attraper (la première : un balayage de la classe
entière, qui a trouvé un second site de débit dans le diff non committé). **Le
point commun n'est pas la compétence du relecteur : c'est qu'il n'hérite pas du
découpage ni des analogies de l'auteur.**

> Corollaire de pilotage : un lot qui ferme la Nᵉ instance d'une classe connue
> mérite **plus** d'adversarité qu'un lot neuf, pas moins. La familiarité de la
> forme est exactement ce qui dispense de remesurer.

(Trois affirmations fausses dans un seul lot, toutes de la famille « une
énumération porte deux affirmations » : une liste de SITES, puis la valeur d'un
TYPE SOMME, puis un PLAFOND invoqué qui n'existe pas. Journal :
`tasks/realtime-sync-audit-2026-12-11-cycle246-23402.md`. Suivis : #23408, #23409.)
