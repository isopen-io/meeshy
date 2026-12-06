## Un nettoyage de démontage ne ferme que les portes DÉJÀ OUVERTES — une fermeture distribuée est une porte qui s'ouvrira plus tard (2026-12-06, #22298)

`useLiveAnnouncer` portait un nettoyage de démontage dont le doc-comment
déclarait exactement la propriété visée :

```ts
/** LE MINUTEUR NE SURVIT PAS AU DÉMONTAGE — sans ce nettoyage, un
 * `setText('')` tardif après démontage appelle un `setState` sur un composant
 * disparu : rétention et avertissement React, exactement ce que
 * « Zero Unnecessary Re-render » interdit. */
useEffect(() => () => { if (timerRef.current !== null) clearTimeout(timerRef.current); }, []);
```

Le nettoyage est juste, il est testé, il est bien placé. Et douze lignes
au-dessus de lui, dans la même fonction, l'entrée d'ANNONCE restait grande
ouverte :

```ts
const announce = useCallback((message, tone, presentation) => {
  if (timerRef.current !== null) clearTimeout(timerRef.current);
  setCurrent({ text: message, tone, quiet: presentation === 'quiet' });   // ligne 90
  timerRef.current = setTimeout(() => setCurrent(SILENT), durationMs);    // et un minuteur NEUF
}, [durationMs]);
```

`announce` n'est pas un détail interne : le hook la REMET à ses sources —
`useSend`, `useMessageMenu`, `use-admin-action`, une quarantaine d'hôtes — qui
la tiennent dans des promesses en vol. Quand l'écran change avant qu'une
promesse se résolve, l'appel arrive **après** le nettoyage. Il appelle
`setCurrent` sur un composant disparu **et arme un minuteur que ce nettoyage,
déjà joué, ne verra jamais**. La rétention interdite par le paragraphe
ci-dessus entrait par la porte voisine.

> **Un `useEffect` de nettoyage agit UNE FOIS, au démontage : il annule ce qui
> est en vol à cet instant. Il ne peut rien contre un appel qui n'a pas encore
> eu lieu.** La question à poser à tout nettoyage n'est donc pas « annule-t-il
> ce qui est armé ? » mais **« qui, après lui, peut encore appeler quelque
> chose ? »** — et la réponse est : tout détenteur d'une fermeture que ce hook
> a distribuée. La parade n'est pas un `clearTimeout` de plus, c'est un
> drapeau de montage qui rend l'ENTRÉE inerte.

### Ce que le défaut a coûté, et pourquoi il était illisible

« Tests · web » sur `dev`, runs 47633678199 et 47659054578 :
`39256 pass, 0 fail, 1 error`, RC=1.

```
ReferenceError: window is not defined
  at resolveUpdatePriority (react-dom-client.development.js:1498)
  at dispatchSetState (react-dom-client.development.js:9512)
  at <anonymous> (apps/web/src/lib/view/use-live-announcer.ts:90:7)
```

Entre deux fichiers de témoins, `releaseHappyDomIfRegistered` retire `window`
du global. Un `setCurrent` qui atteint quand même `dispatchSetState` y lit
`window.event` et lève — **une erreur non attribuée à aucun témoin**, la
combinaison qui rend le défaut illisible (déjà nommée dans l'en-tête du témoin
du hook, pour #5888, sur l'AUTRE porte).

Et le second run a emporté un témoin **innocent d'un autre fichier** :
`components/admin/entity-list.test.tsx` rendait le lien de sa colonne primaire
sans `href`, le rendu abandonné retombant au milieu de ses `act()`. Quatre
heures de `dev` rouge pour un `if` de trois mots.

### La prémisse de l'issue était fausse, et d'une façon utile

#22298 avait lu la trace et écrit : « un minuteur de `use-live-announcer`
(ligne 90) appelle un `setState` après le démontage ; ni le démontage ni le
nettoyage du test ne l'annulent », avec pour critère de fin « le minuteur de
l'annonceur est annulé au démontage ».

**Il l'était déjà.** La ligne 90 est le `setCurrent` du chemin d'ANNONCE.
Exécuter le plan de l'issue n'aurait rien changé — et aurait rendu un vert
fallacieux : le nettoyage demandé existe, on l'aurait « vérifié » présent.

> **Une trace nomme un FICHIER et une LIGNE, jamais un MÉCANISME.** « Ligne 90
> dans un hook qui a un minuteur » se lit spontanément « le minuteur », parce
> que c'est l'explication disponible. Ouvrir la ligne coûte dix secondes et
> c'est le seul geste qui distingue les deux portes. Troisième cycle de suite
> où le premier travail utile a été de vérifier ce que l'issue AFFIRMAIT
> (cycles 240, 241, celui-ci).

### Le témoin qui attrape cette forme

Deux moitiés, parce que le défaut en a deux — ce qui RESTE et ce qui PART :

```ts
act(() => { root.unmount(); });
announce('Lien copié');
expect(pending.size).toBe(0);              // aucun minuteur armé : la rétention

const realWindow = globalThis.window;
delete (globalThis as { window?: unknown }).window;
expect(() => announce('Message copié')).not.toThrow();   // la trace EXACTE de la CI
```

Le second est le seul qui distingue « React abandonne poliment » de « React
n'est jamais appelé » : avec `window` présent, un `setState` sur une racine
démontée ne lève pas, donc le témoin serait VERT avant le correctif. Retirer
`window` reproduit la condition inter-fichiers de la CI, et c'est ce qui a
rendu la cause certaine au lieu de probable.
