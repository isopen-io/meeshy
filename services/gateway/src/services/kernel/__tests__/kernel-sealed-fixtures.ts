import { createHash } from 'node:crypto';

/** Une clé de 32 octets scellée comme le font les clients : 60 octets, donc 80 caractères base64url. Le même nom rend la même clé. */
export const sealedKey = (label: string): string => createHash('sha512').update(label).digest().subarray(0, 60).toString('base64url');
