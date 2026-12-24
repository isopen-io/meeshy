/**
 * Ne tenir que la DATE (`jest.useFakeTimers({ now, doNotFake: [...] })`) : une
 * échéance se juge à la seconde, et les minuteurs restent vrais.
 */
export const EVERYTHING_BUT_THE_DATE = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
] as const;
