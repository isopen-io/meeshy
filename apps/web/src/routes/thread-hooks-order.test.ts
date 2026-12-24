import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

/**
 * LES RULES OF HOOKS DE `ThreadScreen` (revue-correction #6175, défaut
 * BLOQUANT 1) — LE DÉFAUT RÉELLEMENT LIVRÉ : trois hooks (`useMemo` pour
 * `replyTo`, deux `useCallback` pour `handleComposerSend`/
 * `handleCancelReply`) avaient été posés APRÈS les trois retours anticipés
 * (`ThreadRefused`/`ThreadError`/`ThreadSkeleton`) qui narrowent
 * `conversation`. React lève « Rendered more hooks than during the previous
 * render. » exactement à la transition `pending → données` : le premier
 * rendu (squelette) exécute N hooks, le second (fil réel) en exécute N+3.
 *
 * POURQUOI UN TÉMOIN DE SOURCE ICI, plutôt qu'un rendu complet de
 * `ThreadScreen` : aucun écran de ce dépôt (`conversations.tsx` compris) n'a
 * de témoin de rendu intégral — `useParams`/`useRoute` n'exposent aucun
 * contexte de test (`Context` n'est pas exporté par `lib/router.tsx`), et le
 * graphe de dépendances de cet écran (TanStack Query, le virtualiseur, les
 * magasins zustand, le socket de frappe…) en ferait un harnais disproportionné
 * pour CE défaut précis, qui est un défaut d'ORDRE TEXTUEL, pas de valeur
 * rendue. Un témoin de source, comme `safe-area.test.ts` déjà dans ce
 * répertoire, PROUVE la même chose que le motif de review qui a trouvé le
 * défaut (`grep -nE 'return <Thread(Refused|Error|Skeleton)|useMemo\(|useCallback\('`),
 * rejoué automatiquement à chaque lot.
 *
 * La stratégie : retirer commentaires et JSX (où `use[A-Z]…(` ne désigne
 * jamais un appel de hook — un nom de composant `<UseSomething>` n'existe
 * pas dans ce fichier, mais la prudence coûte peu), puis vérifier qu'AUCUN
 * appel de hook ne suit, dans le texte, le premier des trois retours
 * anticipés de `ThreadScreen`.
 */

const FILE = join(dirname(fileURLToPath(import.meta.url)), 'thread.tsx');
const source = readFileSync(FILE, 'utf8');

/** Retire les commentaires (bloc ET ligne) pour ne garder que du CODE — un
 * doc-comment qui CITE `useRef(new Date())` en prose ne doit pas compter. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length)).replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

const code = stripComments(source);

// Les NOMS DE HOOKS RÉACT/hooks maison de ce fichier — pas une regex
// générique `use[A-Z]` qui matcherait aussi un futur composant nommé
// `<UseCase>` : la liste est FERMÉE et se relit d'un coup d'œil.
const HOOK_NAMES = [
  'useState',
  'useMemo',
  'useCallback',
  'useEffect',
  'useLayoutEffect',
  'useRef',
  'useReducer',
  'useContext',
  'useSyncExternalStore',
  'useQueryClient',
  'useStore',
  'useOptionalRoute',
  'useOnline',
  'useColorScheme',
  'useConversationsSnapshot',
  'useReaderLanguages',
  'useLiveAnnouncer',
  'useSend',
  'useHeaderMemory',
  'useThreadData',
  'useSealedThread',
  'useVirtualizer',
  'useThreadScene',
  'useThreadSend',
  'useThreadInsets',
  'useThreadChromeSignals',
  'useThreadTyping',
  'useThreadPresence',
  'useHereIn',
  'useActiveIn',
  'useFocusedIn',
  'useConversationActivity',
  'useMessageMenu',
  'useAuthorStoryRings',
  'useAuthorMoods',
  'useEphemeralDestruction',
  'useLivingMessages',
  'useOlderMessages',
  'useHeadAnchor',
  'useNewerMessages',
  'useReadTracking',
  'useAfterReadConsumption',
  'useViewOnceQueue',
  'useEngagementRevalidation',
  'useThreadOpenScroll',
  'useUnreadBoundary',
  // #7429 — les trois hooks nés du découpage de cet écran ; ceux qu'ils ont
  // emportés (`usePersistedReadingMode`, `useThreadDraft`, `useReplyToPreview`)
  // ont quitté la liste avec lui : elle dit ce que l'hôte APPELLE.
  'useThreadReadingMode',
  'useThreadCompose',
  'useThreadStickerDuos',
  'useThreadJump',
  // #9898, #9899 — la traduction de l'appareil, la lecture de ce que les autres
  // membres ont traduit, et la photo d'un frappeur (sortie de l'hôte pour le
  // garder sous son budget) : trois hooks que l'hôte appelle AVANT ses retours
  // anticipés, donc sous la garde de ce témoin.
  'useDeviceTranslation',
  'useSharedTranslations',
  'useTypistAvatar',
  // #10003 — ce que le composeur offre : droits du lecteur et familles de l'invité.
  'useComposerAccess',
  // #10624 — le fil prête à ses pièces le nom et l'avatar de la conversation.
  'useThreadMediaValue',
  // #24483 — le lecteur et sa conversation, rôle servi et régime appris compris (`useServedGlobalRole` y vit).
  'useActionScope',
  // #26314 — ce que le fil montre sans geste, et ce que « Voir en français » y fait.
  'useThreadDisplayLanguages',
  'useThreadTranslation',
] as const;

const EARLY_RETURN_MARKERS = [
  "return <ThreadRefused preview={inPreview} />",
  "return <ThreadError onRetry={threadData.refetch} isPending={threadData.refetching} preview={inPreview} />",
  "return <ThreadSkeleton preview={inPreview} />",
] as const;

describe('ThreadScreen — Rules of Hooks : aucun hook après un retour anticipé (#6175, défaut bloquant 1)', () => {
  test('les trois retours anticipés existent bien (le témoin mesure le bon fichier)', () => {
    for (const marker of EARLY_RETURN_MARKERS) expect(code).toContain(marker);
  });

  test('AUCUN appel de hook ne suit, dans le texte, le premier retour anticipé', () => {
    const returnIndexes = EARLY_RETURN_MARKERS.map((marker) => code.indexOf(marker));
    const firstReturnIndex = Math.min(...returnIndexes);
    expect(firstReturnIndex).toBeGreaterThan(-1);

    const offenders: string[] = [];
    for (const name of HOOK_NAMES) {
      const callPattern = new RegExp(`\\b${name}\\(`, 'g');
      for (const match of code.matchAll(callPattern)) {
        if ((match.index ?? -1) > firstReturnIndex) offenders.push(`${name}() à l'offset ${match.index}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  /**
   * LA CONTRE-ÉPREUVE D'INVENTAIRE (#7429, découpage de `thread.tsx`) — la
   * liste `HOOK_NAMES` ci-dessus est tenue À LA MAIN, et une liste tenue à la
   * main DIVERGE (leçon 640) : elle avait déjà six absents avant ce lot
   * (`useAuthorStoryRings`, `useEphemeralDestruction`, `useOlderMessages`,
   * `useReadTracking`, `useThreadOpenScroll`, `useUnreadBoundary`), rendant le
   * témoin ci-dessus vert PAR OMISSION — un hook de plus posé après un retour
   * anticipé, parmi ces six, serait passé inaperçu. Ce test DÉRIVE
   * l'inventaire du CODE plutôt que l'inverse : tout appel `use[A-Z]…(` doit
   * figurer dans `HOOK_NAMES`, faute de quoi il grossit la liste au lieu
   * d'échapper à la vérification.
   */
  test('tout appel de hook du CODE de ThreadScreen figure dans HOOK_NAMES — aucune liste tenue à la main ne diverge de ce qu’elle énumère', () => {
    const callPattern = /\buse[A-Z]\w*(?=\()/g;
    const found = new Set(code.match(callPattern) ?? []);
    const knownNames: readonly string[] = HOOK_NAMES;
    const missing = [...found].filter((name) => !knownNames.includes(name)).sort();
    expect(missing).toEqual([]);
  });
});
