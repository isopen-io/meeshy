## Une retenue de harnais prouve la CHORÉGRAPHIE, pas l'ordre (cycle 303, #23880)

**Date** : 2026-12-14 · **Lot** : #23880 (cycle 303) · **Domaine** : témoins
d'ORDRE, harnais socket

### Ce qui s'est passé

#23880 corrige une inversion : sur une même socket, `location:live-stop`
s'appliquait avant le `location:live-start` qui le précédait, parce que le
démarrage franchit six lectures asynchrones et l'arrêt trois.

Le correctif enfile les verbes dans une file par socket, et sa propriété
centrale est écrite dans son doc-comment : **on y entre AVANT le premier
`await`**, sans quoi deux verbes entrent dans la file dans l'ordre où leurs clés
se résolvent, et non dans le leur.

Le premier jet du témoin parquait le démarrage sur sa dernière lecture, puis
cédait la main (`setImmediate`) avant d'émettre l'arrêt, puis relâchait. Il était
rouge sur `dev` nu et vert avec le correctif — tout ce qu'on demande d'habitude
à un témoin.

**Il ne gardait pourtant pas la propriété.** Mesuré : sous la mutation qui enfile
le démarrage APRÈS un `await` — exactement ce que le doc-comment déclare
interdit — **les quatre témoins restaient VERTS**.

### Pourquoi

Le `setImmediate` intercalé vide la file de microtasks en entier. Après lui,
« enfilé synchronément » et « enfilé à un tick » rendent le même état : les deux
verbes sont dans la file, dans le bon ordre. La chorégraphie du témoin
RÉTABLISSAIT l'ordre que le code était censé garantir.

> **Quand la propriété tient à un ORDRE, la faire tenir par la chorégraphie du
> témoin revient à prouver la chorégraphie.** Une retenue de harnais place le
> défaut où l'on croit qu'il est — et un témoin qui ouvre la fenêtre lui-même ne
> peut pas dire si le code la refermerait.

### La forme juste était plus SIMPLE

Émettre les deux verbes **dos à dos**, sans un `await` entre eux — c'est ainsi
que Socket.IO livre deux événements reçus à la suite. L'asymétrie du dépôt (six
lectures contre trois, toutes résolues au microtask près) produit alors
l'inversion toute seule, et **elle EST le défaut**. Aucune retenue, aucun
relâchement, aucun `setImmediate`.

Le témoin réécrit tombe sous les DEUX mutations : `dev` nu, et l'enfilage tardif.

### La règle à appliquer

Devant un témoin de COURSE ou d'ORDRE, poser deux questions, pas une :

1. tombe-t-il sous le défaut d'origine ? (c'est celle qu'on pose)
2. **tombe-t-il sous la mutation qui désarme le MÉCANISME du correctif ?**
   (c'est celle qui manque)

Et si le harnais a dû *organiser* la fenêtre — retenir une lecture, céder la
main, relâcher —, demander **ce que cette organisation rétablit**. La plupart du
temps, la disposition la plus fidèle est aussi la plus courte : rejouer ce que le
transport fait réellement, et laisser le code du dépôt produire sa propre course.

### Voisinage

- `tasks/lessons.md` § « un témoin qui ne peut pas tomber n'est pas un témoin » —
  même famille, autre cause : là-bas c'est une COPIE de la production qui rend le
  témoin inerte, ici c'est une ficelle du harnais.
- #21126 (« une suite sautée est VERTE ») — même polarité : le silence a la forme
  d'une autorisation.
