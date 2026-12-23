const segment = (marker: number, body: readonly number[]): Buffer => Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body]);

const SIDE = 4000;
const COMPONENTS = [1, 2, 3] as const;

/**
 * Un JPEG progressif valide de 4000 × 4000 et de 2 647 passes presque vides :
 * chaque coefficient de chaque composante est raffiné bit à bit, et chaque passe
 * ne dit que « rien, jusqu'au bout » (EOB14, le seul symbole de sa table).
 */
export function manyScansJpeg(): Buffer {
  const single = (tableClass: number, symbol: number) => segment(0xc4, [tableClass << 4, 1, ...Array<number>(15).fill(0), symbol]);
  /* Un code de 15 bits passe 16 384 blocs : 16 codes couvrent les 250 000 blocs d'une composante. */
  const eobRun = Buffer.alloc(30);
  const pass = (component: number, coefficient: number, high: number, low: number) => Buffer.concat([segment(0xda, [1, component, 0, coefficient, coefficient, (high << 4) | low]), eobRun]);
  const passes = COMPONENTS.flatMap((component) =>
    Array.from({ length: 63 }, (_, index) => index + 1).flatMap((coefficient) => [
      pass(component, coefficient, 0, 13),
      ...Array.from({ length: 13 }, (_, step) => pass(component, coefficient, 13 - step, 12 - step)),
    ]),
  );
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xdb, [0, ...Array<number>(64).fill(1)]),
    segment(0xc2, [8, SIDE >> 8, SIDE & 0xff, SIDE >> 8, SIDE & 0xff, COMPONENTS.length, ...COMPONENTS.flatMap((id) => [id, 0x11, 0])]),
    single(0, 0),
    single(1, 0xe0),
    segment(0xda, [COMPONENTS.length, ...COMPONENTS.flatMap((id) => [id, 0]), 0, 0, 0]),
    Buffer.alloc((SIDE / 8) ** 2 * COMPONENTS.length >> 3),
    ...passes,
    Buffer.from([0xff, 0xd9]),
  ]);
}
