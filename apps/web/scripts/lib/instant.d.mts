import type { BrowserContext, Page } from 'playwright';

export const INSTANT: Date;
export function pageAtFrozenInstant(context: BrowserContext): Promise<Page>;
