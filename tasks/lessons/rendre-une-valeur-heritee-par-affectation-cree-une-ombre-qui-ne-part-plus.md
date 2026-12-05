## Rendre une valeur HÉRITÉE par affectation crée une OMBRE qui ne part plus — et c'est la cause de 198 rouges de CI (2026-12-05, #21658)

Deux fuites de prototype, trouvées par bissection de l'ordre du run de CI
(méthode : `tasks/lessons/un-rouge-de-ci-irreproductible-se-reproduit-en-rejouant-la-fenetre-dans-l-ordre-du-run.md`),
expliquent **198 des 200** rouges que `Tests · web` rendait sur `dev` sans
qu'aucune mesure locale ne les reproduise.

### 1. L'OMBRE : 3 rouges, et la forme la plus traître des deux

```ts
const proto = HTMLElement.prototype;
const originalAnimate = proto.animate;     // ← LECTURE PAR HÉRITAGE
proto.animate = monEspion;
// …
proto.animate = originalAnimate;           // ← ÉCRITURE D'UNE PROPRIÉTÉ PROPRE
```

`animate` vit sur `Element.prototype`. La première ligne le lit par héritage ;
la dernière crée une propriété **PROPRE** sur `HTMLElement.prototype` qui porte
la fonction héritée. Le code « restaure » donc une valeur juste **à la mauvaise
place**, et cette place MASQUE définitivement `Element.prototype.animate` pour
tout le reste du processus.

Conséquence : tout fichier suivant qui espionne `Element.prototype.animate` voit
son espion **jamais appelé**, et lit `animateCalls.length === 0`. Le code semble
irréprochable, les témoins de la victime parlent d'animation, et rien ne relie
les deux.

> **Un `x.p = original` ne rend un état que si `original` venait d'une propriété
> PROPRE de `x`.** Sinon il en fabrique une. La restauration d'un prototype se
> fait par DESCRIPTEUR, et la branche « il n'y en avait pas » est un `delete`,
> jamais une affectation :
> ```ts
> const own = Object.getOwnPropertyDescriptor(proto, 'animate');
> // …
> if (own === undefined) Reflect.deleteProperty(proto, 'animate');
> else Object.defineProperty(proto, 'animate', own);
> ```
> `lens-row-exit.test.tsx` l'écrivait déjà ainsi ; `exit-presence.test.tsx` non.

### 2. L'ACCESSEUR SANS MUTATEUR, jamais rendu : 195 rouges

```ts
Object.defineProperty(HTMLDivElement.prototype, 'scrollTop', {
  configurable: true,
  get() { return scrollTopValue; },      // ← aucun `set`
});                                       // ← et rien ne le rend
```

Après ce fichier, tout `<div>` du processus porte un `scrollTop` en LECTURE
SEULE. Les modules étant en mode strict, `el.scrollTop = x` y **LÈVE** au lieu
d'être ignoré — ce qui casse le rendu des fichiers suivants, pas seulement leurs
assertions de défilement. Mesuré : **ce fichier, suivi des 232 derniers du run,
rend 195 rouges**, dans les familles `kit`, `admin` et `game`.

> **Un accesseur de test posé sur un prototype a DEUX dettes** : le rendre, et
> porter un mutateur. La seconde se paie même pendant le fichier qui le pose —
> une affectation y lèverait aussi.

### Pourquoi la suite ENTIÈRE n'en montrait rien, en local

Les deux fuites sont effacées par une RE-CRÉATION de la fenêtre happy-dom : un
fichier qui relâche puis re-enregistre happy-dom fabrique de nouvelles classes
`Element` / `HTMLDivElement`, et la pollution part avec les anciennes. Entre le
coupable et ses victimes, la suite complète contient assez de fichiers pour que
cela arrive — sur CETTE machine. Sur l'agent de CI, non.

> **Une contamination effacée par hasard n'est pas une contamination absente.**
> « Vert en local, rouge en CI » décrivait ici deux ordonnancements du même
> défaut, pas une différence d'environnement — et la fenêtre, qui retire les
> réparations fortuites, est ce qui les distingue.
