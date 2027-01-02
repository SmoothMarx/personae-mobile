/**
 * Local Expo module (iOS only): the native half of the composer's hardware ctrl+Return.
 * The JS actually used by the app is `src/logic/keyCommands.ts`, which loads this module
 * optionally so Expo Go / the Node test runner degrade to a no-op.
 */
export * from '../../src/logic/keyCommands';
