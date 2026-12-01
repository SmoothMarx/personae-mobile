/**
 * Local Expo module: the Android half of the dashboard's native sign-in.
 *
 * The JS side actually used by the app is `src/auth/loopback.ts`, which loads it optionally
 * (`requireOptionalNativeModule('LoopbackAuth')`) so Expo Go, iOS and the Node test runner degrade
 * to a plain "not available in this build" message. This file only makes it a well-formed module.
 */
export * from '../../src/auth/loopback';
