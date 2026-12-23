/**
 * Les octets 0x80 à 0x9f de windows-1252, écrits ici plutôt que lus par
 * `TextDecoder('windows-1252')` : selon la version de Node, celui-ci les rend
 * comme latin-1, et l'apostrophe d'un titre devient un caractère de contrôle.
 * Les cinq places vides gardent leur code, comme dans la norme.
 */
const HIGH =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

export const windows1252Text = (latin1: string): string =>
  latin1.replace(/[\u0080-\u009f]/g, (character) => HIGH[character.charCodeAt(0) - 0x80] ?? character);
