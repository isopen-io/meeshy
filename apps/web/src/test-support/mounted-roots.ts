import { createRequire } from 'node:module';
import { act } from 'react';

/**
 * UN ÉCRAN OUBLIÉ NE SURVIT PAS À SA PAGE (#22047).
 *
 * Un témoin qui ne démonte pas son écran le laisse abonné aux magasins de
 * module. La page retirée, le fichier suivant qui écrit dans le magasin le
 * réveille, et React lit `window.event` sur un `window` absent : des témoins
 * innocents rougissent, au hasard de l'ordre des fichiers.
 *
 * Chaque racine créée est retenue jusqu'à son démontage ;
 * `releaseHappyDomIfRegistered` démonte celles qui restent AVANT de retirer la
 * page. `createRoot` est remplacé sur l'objet de module, donc avant tout import
 * de `react-dom/client` : c'est pourquoi `bunfig.toml` précharge ce fichier.
 */

type MountedRoot = { unmount: () => void };
type RootFactory = (...args: readonly unknown[]) => MountedRoot;
type RootClient = { createRoot: RootFactory; hydrateRoot: RootFactory };

const isRootClient = (value: unknown): value is RootClient =>
  typeof value === 'object' &&
  value !== null &&
  'createRoot' in value &&
  typeof value.createRoot === 'function' &&
  'hydrateRoot' in value &&
  typeof value.hydrateRoot === 'function';

const client: unknown = createRequire(import.meta.url)('react-dom/client');
if (!isRootClient(client)) throw new Error('mounted-roots : `react-dom/client` n’expose pas `createRoot`, la garde ne peut pas se poser.');

const mounted = new Set<MountedRoot>();

const held =
  (create: RootFactory): RootFactory =>
  (...args) => {
    const root = create(...args);
    const unmount = root.unmount.bind(root);
    mounted.add(root);
    root.unmount = () => {
      mounted.delete(root);
      unmount();
    };
    return root;
  };

client.createRoot = held(client.createRoot);
client.hydrateRoot = held(client.hydrateRoot);

export const unmountForgottenRoots = (): number => {
  const forgotten = [...mounted];
  const underAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT === true;
  forgotten.forEach((root) => (underAct ? act(() => root.unmount()) : root.unmount()));
  return forgotten.length;
};
