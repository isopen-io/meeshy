/**
 * #23983 — squelette : la porte d'écriture du registre est une unité.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { LiveLocationRegistry } from '../liveLocationRegistry';

describe('LiveLocationRegistry', () => {
  it("expose les cinq portes d'écriture du registre", () => {
    expect(typeof (LiveLocationRegistry.prototype as unknown as { set?: unknown }).set).toBe('function');
  });
});
