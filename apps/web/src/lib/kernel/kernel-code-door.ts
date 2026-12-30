import { sameBytes, wipe, type Bytes } from './bytes';
import { kek, ownCategoryWrappingKey, unwrapCategoryKey, unwrapMasterKey, VAULT, wrapCategoryKey, wrapMasterKey } from './kernel-crypto';
import { KernelCodeNotProven } from './kernel-laws';
import type { KernelOpaque } from './kernel-opaque';
import type { KernelCategory, KernelCategoryMode, KernelCodeFolder, KernelCodeProof, KernelCodeTrial, KernelTarget } from './kernel-wire';

/** Efface ces clés, quoi qu'il arrive à l'usage. */
export async function withKey<T>(key: Bytes, use: (key: Bytes) => Promise<T>): Promise<T> {
  try {
    return await use(key);
  } finally {
    wipe(key);
  }
}

/** Ce qu'un code protège : la clé maîtresse du coffre, ou celle d'un dossier à code propre. */
export type KernelCodeDoor = { readonly category: KernelCodeFolder | null; readonly key: Bytes; readonly masterKey: Bytes };

export const doorTarget = ({ category }: KernelCodeDoor): KernelTarget => category ?? VAULT;
export const doorMode = ({ category }: KernelCodeDoor): KernelCategoryMode => (category === null ? 'INHERITED' : 'OWN_CODE');

const wrappingOf = ({ category, masterKey }: KernelCodeDoor, exportKey: Bytes): Promise<Bytes> =>
  category === null ? kek(exportKey, VAULT) : ownCategoryWrappingKey(masterKey, exportKey, category);

export const wrapDoor = async (door: KernelCodeDoor, exportKey: Bytes): Promise<string> =>
  withKey(await wrappingOf(door, exportKey), (wrapping) => (door.category === null ? wrapMasterKey(door.key, wrapping) : wrapCategoryKey(door.key, wrapping, door.category)));

const opensTo = async (opening: Promise<Bytes>, expected: Bytes): Promise<boolean> => {
  const opened = await opening.catch(() => null);
  return opened !== null && withKey(opened, async (key) => sameBytes(key, expected));
};

/** Rejoue l'ouverture avec le code proposé, sur la clé que la passerelle a REÇUE. */
export async function proveDoor(params: { readonly door: KernelCodeDoor; readonly trial: KernelCodeTrial; readonly code: string; readonly state: string; readonly opaque: KernelOpaque }): Promise<KernelCodeProof> {
  const { door, trial, code, state, opaque } = params;
  const done = await opaque.finishLogin(code, state, trial.loginResponse);
  if (done === null) throw new KernelCodeNotProven();
  const opens = await withKey(done.exportKey, async (exportKey) =>
    withKey(await wrappingOf(door, exportKey), (wrapping) =>
      opensTo(door.category === null ? unwrapMasterKey(trial.wrappedKey, wrapping) : unwrapCategoryKey(trial.wrappedKey, wrapping, door.category), door.key),
    ),
  );
  if (!opens) throw new KernelCodeNotProven();
  return { trialToken: trial.trialToken, finishLoginRequest: done.finishRequest };
}

/** Une création ne finit que si CHAQUE clé de dossier reçue s'ouvre avec la clé maîtresse (#26438). */
export async function proveFolders(trial: KernelCodeTrial, keys: ReadonlyMap<KernelCategory, Bytes>, masterKey: Bytes): Promise<void> {
  const received = new Map(trial.categories.map(({ category, wrappedKey }) => [category, wrappedKey]));
  const opened = await Promise.all([...keys].map(([category, key]) => opensTo(unwrapCategoryKey(received.get(category) ?? '', masterKey, category), key)));
  if (!opened.every(Boolean)) throw new KernelCodeNotProven();
}

/** Un dossier rend son code propre : sa clé reçue doit s'ouvrir avec la clé maîtresse seule (#26438). */
export async function proveReturned(trial: KernelCodeTrial, category: KernelCodeFolder, key: Bytes, masterKey: Bytes): Promise<KernelCodeProof> {
  if (!(await opensTo(unwrapCategoryKey(trial.wrappedKey, masterKey, category), key))) throw new KernelCodeNotProven();
  return { trialToken: trial.trialToken, finishLoginRequest: '' };
}
