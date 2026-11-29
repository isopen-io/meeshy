## Un harnais non aplati certifie l'INVERSE de ce qu'il garde (#20857)

### Le fait, mesuré

Un harnais modélisait `io.to()` comme prenant une CHAÎNE :

```ts
const chain = (rooms: string[], excepts: string[]) => ({
  to: (room: string) => chain([...rooms, room], excepts),
  …
});
ioState.to.mockImplementation((room: string) => chain([room], []));
```

Quand la production est passée à une adresse en TABLEAU, le tableau y est entré
comme **un seul élément**. `rooms.includes(…)` rend alors faux pour toute room,
et le prédicat `reaches()` ne voit plus **aucune** émission.

**Mesure faite en remettant l'ancien harnais ET en retirant la garde** :

| témoin | verdict |
|---|---|
| « le lecteur tardif ne la reçoit PAS » ×2 | **VERT** — alors que l'exclusion est retirée |
| « le lecteur autorisé la reçoit toujours » ×2 | rouge |

### Pourquoi c'est pire qu'un faux négatif ordinaire

Les témoins NÉGATIFS — ceux qui gardent la confidentialité — passent au vert
**parce qu'ils ne voient rien**. « Personne ne reçoit » satisfait « le lecteur
tardif ne reçoit pas ». Ils certifient donc exactement la propriété qui vient
d'être cassée.

Et la lecture qui se présente d'abord est la mauvaise :

> Deux rouges qui pointent l'élargissement, deux verts qui rassurent sur la
> garde. **On revert le correctif et on garde le trou.**

### La règle

C'est la leçon de #20824 (« nommer une room n'est plus l'atteindre dès qu'une
émission en adresse plusieurs ») vue par le harnais, et sa forme générale :

> **Le mensonge d'un double n'est pas dans ce qu'il RÉPOND mais dans ce qu'il
> ACCEPTE.** Un double qui accepte une forme d'argument qu'il ne modélise pas la
> range sous une clé innommable, et tous les prédicats qui en dépendent
> deviennent muets — vert pour ceux qui attendent le vide, rouge pour les
> autres.

Un double de `to()` / `except()` APLATIT donc toute adresse, des deux côtés. Et
devant un témoin de couverture qui rougit après un élargissement d'adresse, la
première question n'est pas « ai-je cassé la feature ? » mais **« mon harnais
sait-il lire la nouvelle forme d'adresse ? »**.
