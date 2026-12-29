const ids = new WeakMap<File, string>();
let named = 0;

/** L'identité locale d'un fichier partagé, la même pour sa tuile et pour son téléversement. */
export function sharedPieceId(file: File): string {
  const known = ids.get(file);
  if (known !== undefined) return known;
  named += 1;
  const fresh = `shared-${named}`;
  ids.set(file, fresh);
  return fresh;
}
