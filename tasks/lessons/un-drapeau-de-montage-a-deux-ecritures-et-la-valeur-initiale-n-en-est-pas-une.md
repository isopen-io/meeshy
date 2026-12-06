## Un drapeau de montage a DEUX écritures, et la valeur initiale n'en est pas une — StrictMode le prouve en une ligne (2026-12-06, #22343)

Le correctif de #22298 fermait une porte réelle : rendre `announce()` inerte
après démontage. Écrit ainsi, il en ouvrait une pire.

```ts
const mountedRef = useRef(true);                    // écriture 1 : UNE fois dans la vie du composant
useEffect(() => () => {
  mountedRef.current = false;                       // écriture 2 : à CHAQUE nettoyage
  …
}, []);
```

`apps/web/src/main.tsx:165` monte l'application sous `<StrictMode>`, qui joue
délibérément **MONTAGE → NETTOYAGE → REMONTAGE** sur chaque effet, pour
débusquer les effets non idempotents. Le nettoyage passe donc le drapeau à
`false` **avant la première interaction**, et plus rien ne le relève : le
composant est vivant, le drapeau dit « démonté », pour le reste de la session.

> **`useRef(true)` ne s'initialise qu'UNE fois ; le nettoyage, lui, peut se
> jouer plusieurs fois. La valeur initiale n'est donc pas une
> ré-initialisation.** Un drapeau de montage a deux écritures, et le corps de
> l'effet est le site de la première qui compte. Le test qui l'attrape ne
> mesure ni le montage ni le démontage : il mesure le **REMONTAGE**, et il faut
> monter l'hôte sous `<StrictMode>` pour l'obtenir.

### Ce que ça coûtait, aux deux sites

| site | symptôme | régime |
|---|---|---|
| `use-live-announcer.ts` (le correctif de #22298) | `announce` inerte sur un composant vivant : plus un lecteur d'écran n'entend « Message envoyé », « Message copié » ni un refus — **sur les quarante hôtes à la fois** | développement |
| `use-compose-language.ts` (**préexistant**) | la garde de péremption jetait CHAQUE verdict du détecteur : pastille de langue immobile, verrou de `COMPOSE_LOCK_WORDS` jamais posé, langue détectée jamais adoptée | développement |

Deux symptômes **opposés** — une valeur qui part quand elle ne devrait pas, une
valeur qui ne part plus alors qu'elle devrait — pour un seul mécanisme.

### Pourquoi il a tenu si longtemps au second site

**Le défaut n'existe que dans le régime où personne ne mesure.** En production
`StrictMode` est absent, donc le hook fonctionne ; en développement il est
cassé, mais aucun témoin ne montait son hôte sous `<StrictMode>` — les 16
témoins du fichier montaient `<Harness>` nu, et ils étaient tous verts. La
suite entière du web (39 256 témoins) ne portait, mesuré, **aucun** montage
sous `StrictMode`.

> Un régime de rendu est une dimension de la matrice cas × plateforme
> (CLAUDE.md § 13). `StrictMode` activé / désactivé en est une colonne, et elle
> était vide. Une colonne vide ne rougit jamais.

### Comment il a été trouvé

Pas par un balayage : **en se demandant ce que le correctif de #22298 cassait.**
La question « mon `if` de trois mots a-t-il un régime où il ment ? » a mené à
`grep -rn StrictMode apps/web/src`, qui a rendu `main.tsx:165` en une seconde —
et le `grep` du drapeau a rendu le second site dans la même commande.

> Deuxième fois dans le même cycle que la question utile n'est pas « mon
> correctif marche-t-il ? » mais **« qu'est-ce qu'il casse à côté ? »**. Au
> cycle 125 c'était un fichier qui partait à côté d'un texte gardé ; ici c'est
> un régime de rendu où la garde s'inverse.
