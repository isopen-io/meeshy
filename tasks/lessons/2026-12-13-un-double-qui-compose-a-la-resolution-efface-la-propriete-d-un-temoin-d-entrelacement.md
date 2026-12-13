## 2026-12-13 — Un double qui compose sa réponse à la RÉSOLUTION efface la propriété d'un témoin d'entrelacement

Statuer les fenêtres d'entrelacement que #23599 a ouvertes (#23687). J'ai écrit
quatre témoins, chacun nommant une mutation qui devait le faire tomber. Les
quatre étaient verts. **Trois ne tombaient sous AUCUNE de leurs mutations** —
donc trois décorations, écrites avec soin, dans une suite dont le sujet EST la
distinction entre une garde et son absence.

### Pourquoi

Le double partagé de la grappe rend `fetchSockets: async () => [...sockets.values()].filter(…)`.
Il compose sa réponse **à la résolution**, donc il voit tout ce qui s'est passé
depuis l'appel. La réponse de l'adaptateur Redis est au contraire un
**INSTANTANÉ pris à l'appel**.

L'écart est sans conséquence pour tout témoin de VALEUR — rien ne s'exécute
entre l'appel et la résolution — et il efface exactement la propriété d'un
témoin d'ENTRELACEMENT : sous ce double, la lecture de grappe sait déjà ce que
seule la carte d'instance peut savoir, si bien que le témoin de la relecture
locale reste VERT quand on supprime la relecture locale.

> **Un double fidèle à la POPULATION peut être infidèle au TEMPS, et c'est la
> seconde fidélité qu'un témoin d'entrelacement mesure.** La question à poser à
> un harnais n'est donc pas seulement « rend-il les bonnes valeurs ? » ni même
> « que rend-il quand il ne les connaît pas ? » (#23599), mais **« à quel
> INSTANT décide-t-il de ce qu'il rend ? »**.

### Les deux autres façons dont une mutation a échoué à discriminer

Elles n'ont rien à voir avec le double, et chacune valait d'être vue :

- **une lecture BORNÉE rend un saut de délai indiscernable d'un blocage.** Mon
  témoin « ce chemin ne lit pas la grappe » faisait PENDRE la lecture pour
  toujours ; `viewingPeerDevices` a une échéance d'une seconde et rend
  `unproven`, que le site traite en fail-open. Le témoin passait donc dans les
  deux mondes. Le discriminant juste n'est pas une lecture qui PEND mais une
  lecture qui RÉUSSIT en disant « un autre appareil regarde » : seule la version
  mutée en tient compte.
- **une mutation d'ORDONNANCEMENT se mesure sur un état, pas sur un ordre
  d'émissions.** Retirer la file `inOrder` ne changeait pas la séquence des
  événements, parce que ma propre libération de la porte survenait avant que le
  geste concurrent ait fini de courir : c'est mon `await` qui décidait, pas la
  file. Le discriminant est d'épuiser la boucle (`setTimeout(0)` en boucle, rien
  dans le chemin ne dépendant d'un timer) puis d'ASSERTER que le registre n'a
  pas bougé.

### La règle que j'en tire

Devant un témoin de concurrence, ne pas se demander « ma mutation est-elle
plausible ? » mais **« qu'est-ce qui, dans mon harnais, pourrait rendre les deux
mondes identiques ? »** — l'instant d'une lecture, l'échéance d'une borne, et le
moment où je rends la main sont trois réponses, et aucune ne se voit dans
l'assertion.
