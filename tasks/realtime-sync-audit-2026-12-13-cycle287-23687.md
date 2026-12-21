# Cycle 287 — ce qui remplace l'atomicité qu'une lecture de grappe retire (#23687)

## D'où vient ce lot

De la famille du cycle 286 (#23700), et c'est le dernier suivi de #23599 qui
soit traitable sans concevoir autre chose. #23687 avait été ouverte **avant** la
livraison de #23599, pour nommer l'obstacle que son issue ne nommait pas : trois
sites tiraient un invariant de la synchronie d'`isHere`, et l'un d'eux l'avait
écrit.

## Ce que le lot a trouvé, et ce n'est pas ce qu'il cherchait

**#23599 avait déjà traité les quatre sites — et n'en avait écrit aucun comme
tel.** Le lot est donc une VÉRIFICATION, pas un correctif : aucun comportement
ne change. Ce qui manquait est précisément ce qui rend un invariant durable —
qu'il soit écrit là où on le cherchera, et gardé par un témoin qui tombe.

| site | verdict | ce qui remplace l'atomicité |
|---|---|---|
| `retract`, MÊME socket | FERMÉ | la file `inOrder`, à ses cinq points d'entrée |
| `retract`, AUTRE socket du compte | FERMÉ à un nœud | `isHereLocally` relu APRÈS l'`await` |
| `retractViewingForDepartedMember` | FERMÉ, mieux que demandé | #23599 a SUPPRIMÉ la lecture : plus d'`await` du tout |
| `start` (`wasHere`) | FERMÉ par décision | reste local et synchrone |

Le second problème de fond que l'issue nommait — « rendre cette lecture
consciente de la grappe lui apprendrait qu'un regard subsiste ailleurs sans lui
donner le moyen de le retirer » — n'a plus d'objet : la lecture a disparu, donc
l'ordre inter-nœuds (`serverSideEmit`) que l'issue réclamait n'a plus rien à
ordonner. Le registre distant meurt avec l'éviction de la room.

> **Un suivi écrit avant la livraison de son aîné décrit un obstacle, pas un
> défaut.** Avant de le traiter, demander ce que l'aîné a FAIT de cet
> obstacle — ici il l'avait levé trois fois sur quatre, et la quatrième par
> décision. Le travail restant n'était pas celui que l'issue demandait.

## Les trois choses que ce lot a apprises

### 1. Trois témoins sur quatre ne tombaient sous AUCUNE de leurs mutations

Écrits avec soin, nommant chacun sa mutation, tous verts — et trois incapables
de distinguer la garde de son absence. Dans une suite dont le sujet EST cette
distinction.

La cause principale est le **harnais**, et elle est générale : le double partagé
rend `fetchSockets` en composant sa réponse **à la résolution**, quand
l'adaptateur rend un **instantané pris à l'appel**. L'écart est sans conséquence
pour tout témoin de VALEUR — rien ne s'exécute entre l'appel et la résolution —
et il efface exactement la propriété d'un témoin d'ENTRELACEMENT : sous ce
double, la lecture de grappe sait déjà ce que seule la carte d'instance peut
savoir, si bien que le témoin de la relecture locale reste vert quand on
supprime la relecture locale.

> **Un double fidèle à la POPULATION peut être infidèle au TEMPS**, et c'est la
> seconde fidélité qu'un témoin d'entrelacement mesure. La question à poser à un
> harnais n'est donc pas seulement « rend-il les bonnes valeurs ? », ni même
> « que rend-il quand il ne les connaît pas ? » (#23599), mais **« à quel
> INSTANT décide-t-il de ce qu'il rend ? »**

Le double partagé GARDE sa forme — elle est juste pour ce qu'il modélise — et
porte désormais cette limite écrite ; le témoin d'entrelacement construit son
`gatedSnapshot` par-dessus.

### 2. Une lecture BORNÉE rend un saut de délai indiscernable d'un blocage

Le témoin « ce chemin ne lit pas la grappe » faisait PENDRE la lecture pour
toujours. `viewingPeerDevices` a une échéance d'une seconde et rend `unproven`,
que le site traite en fail-open : le témoin passait donc dans les deux mondes,
à une seconde près. Le discriminant juste n'est pas une lecture qui PEND mais
une lecture qui **RÉUSSIT** en disant « un autre appareil regarde » — seule la
version mutée en tient compte, et le témoin nomme alors la bonne propriété,
celle de #16654 : l'extinction d'un membre parti n'est pas COOPÉRATIVE.

### 3. Une mutation d'ORDONNANCEMENT se mesure sur un ÉTAT, pas sur un ordre d'émissions

Retirer la file `inOrder` ne changeait pas la séquence des événements : c'est ma
propre libération de la porte qui décidait, avant que le geste concurrent ait
fini de courir. Le discriminant est d'épuiser la boucle d'événements — rien dans
ce chemin ne dépend d'un timer — puis d'ASSERTER que le registre n'a pas bougé.

> Devant un témoin de concurrence, la question n'est pas « ma mutation est-elle
> plausible ? » mais **« qu'est-ce qui, dans mon harnais, pourrait rendre les
> deux mondes identiques ? »** — l'instant d'une lecture, l'échéance d'une borne
> et le moment où je rends la main sont trois réponses, et aucune ne se voit
> dans l'assertion.

## Gates

- `npx tsc --noEmit` : 0.
- Famille du regard : **9 suites / 95 témoins** verts.
- **4 témoins neufs**, et **chaque mutation fait tomber exactement le sien** :
  `stop` hors de la file ⇒ le témoin du même socket ; verdict local capturé
  avant l'`await` ⇒ celui de l'autre socket ; la fin d'appartenance relit la
  grappe ⇒ celui de l'extinction non coopérative ; `wasHere` consulte la grappe
  ⇒ celui de `wasHere` local, plus collatéralement celui de l'autre socket.
- `ConversationViewingHandler.ts` : **996 lignes** (954 avant le lot, 882 avant
  le cycle 286) — sous le seuil de 1 000, mais à quatre lignes de lui. **Le
  prochain lot qui ajoute à ce fichier extrait d'abord** (#4426, règle 3).

## Ce qui reste, nommé

- **La fenêtre à plus d'un nœud reste ouverte, et sa polarité est la sûre.** Un
  appareil DISTANT qui s'inscrit dans la fenêtre échappe aux deux mécanismes —
  à l'instantané parce qu'il lui est postérieur, à la carte locale parce qu'il
  est ailleurs. Aucune lecture ne peut la fermer : une lecture répond pour
  l'instant où elle part. L'arbitrage est celui de #23599 et il est désormais
  écrit sur `retract`.
- **#23699** (la fraîcheur d'un sac sur un nœud bloqué) et **#23701** (le
  `handshake` que l'adaptateur publie) restent ouvertes.
