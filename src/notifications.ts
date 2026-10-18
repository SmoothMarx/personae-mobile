/**
 * The ONE module that talks to `expo-notifications` (0.8.0 H).
 *
 * These are DEVICE-SIDE LOCAL notifications. Nothing here contacts a server: the app's own poll (see
 * `src/logic/checkpoints.ts` and `src/logic/watcher.ts`) decides a checkpoint happened, and this
 * module turns that decision into a notification on this phone. Delivering one with the app closed
 * would need an FCM project, credentials and a sender on the gateway — 0.9.0's business.
 *
 * Everything testable lives in the pure modules; this file is deliberately thin, and the API shapes
 * below are read off the INSTALLED module's own types (expo-notifications 57.0.22), where SDK 57
 * replaced the single "show the alert" flag with `shouldShowBanner` + `shouldShowList`.
 */

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { t } from './i18n';
import { notificationFor, type CheckpointEvent, type PermissionState } from './logic/checkpoints';
import { progressPlan, progressId, type RunProgress } from './logic/notificationProgress';

/** The Android channel every checkpoint notification lands in. */
export const CHANNEL_ID = 'checkpoints';

/**
 * 0.16.0 W5 — the run-progress category and its ONE action.
 *
 * The action is "Stop" and it rides the notification the app already owns; there is deliberately NO
 * inline Approve/Deny. An approval fired from a background app is a state path nobody has device-
 * tested, so the approval notification says "needs approval" and opens the card instead.
 */
export const PROGRESS_CATEGORY = 'personae.run';
export const STOP_ACTION = 'personae.run.stop';

/** Behaviour WHILE THE APP IS OPEN: show it, do not make a sound about it. */
export function installHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async (): Promise<Notifications.NotificationBehavior> => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/**
 * The Android channel. High importance so the notification appears as a heads-up rather than
 * silently in the drawer — the operator asked to be WARNED. Created once, on first use.
 */
export async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: t.notify.channelName,
      description: t.notify.channelHelp,
      importance: Notifications.AndroidImportance.HIGH,
    });
  } catch {
    /* a missing channel must never break the roster: the notification just loses its grouping */
  }
}

/** The permission as it stands right now — never asks. */
export async function readPermission(): Promise<PermissionState> {
  try {
    return permissionOf(await Notifications.getPermissionsAsync());
  } catch {
    return 'not-asked';
  }
}

/**
 * Ask. Called ONLY from the moment the user turns the master switch on — never at cold start, which
 * is the whole point of the switch being off by default.
 */
export async function askPermission(): Promise<PermissionState> {
  try {
    return permissionOf(await Notifications.requestPermissionsAsync());
  } catch {
    return 'not-asked';
  }
}

function permissionOf(status: Notifications.NotificationPermissionsStatus): PermissionState {
  if (status.granted) return 'granted';
  const canAsk = (status as { canAskAgain?: boolean }).canAskAgain;
  if (canAsk === false) return 'denied';
  return 'not-asked';
}

/** Show one notification per checkpoint. Returns how many actually went out. */
export async function present(events: CheckpointEvent[]): Promise<number> {
  let shown = 0;
  for (const event of events) {
    const content = notificationFor(event);
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: content.title,
          body: content.body,
          data: { ...content.data, url: `/thread/${event.sessionId}` },
        },
        // `null` = show it now. A trigger with a date would schedule it for later, which is not what
        // "the session just stopped" means.
        trigger: null,
      });
      shown += 1;
    } catch {
      /* one failed notification must not abort the others */
    }
  }
  return shown;
}

/**
 * Tapping a notification opens that session. `router.push('/thread/<id>')` — the response carries the
 * session id and the profile we put in `data`.
 */
export function onResponse(open: (sessionId: string, profile: string) => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response?.notification?.request?.content?.data ?? {};
    const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
    const profile = typeof data.profile === 'string' ? data.profile : '';
    if (sessionId) open(sessionId, profile);
  });
  return () => {
    try {
      subscription.remove();
    } catch {
      /* already gone */
    }
  };
}

// ──────────────────────────────────────── 0.16.0 W5: run progress ──

/**
 * Register the category that carries the Stop action. Idempotent and cheap; called with the channel.
 *
 * `opensAppToForeground: false` on Stop is deliberate: stopping a run is the whole action, and yanking
 * the user into the app would contradict the gesture.
 */
export async function ensureProgressCategory(): Promise<void> {
  try {
    await Notifications.setNotificationCategoryAsync(PROGRESS_CATEGORY, [
      {
        identifier: STOP_ACTION,
        buttonTitle: t.notify.stop,
        options: { opensAppToForeground: false, isDestructive: true },
      },
    ]);
  } catch {
    /* a missing category only costs the action button */
  }
}

/**
 * Show, update or DISMISS the run's notification.
 *
 * The identifier is the session's (`progressId`), so an update replaces the same row instead of
 * stacking one per tool call — and a settled turn is DISMISSED rather than rewritten into a stale
 * "running" line (`progressPlan` owns that rule and its check).
 */
export async function presentProgress(progress: RunProgress): Promise<void> {
  const plan = progressPlan(progress);
  try {
    if (plan.kind === 'dismiss') {
      await Notifications.dismissNotificationAsync(plan.id);
      return;
    }
    await Notifications.scheduleNotificationAsync({
      identifier: plan.id,
      content: {
        title: plan.title,
        body: plan.body,
        data: plan.data,
        // The Stop action exists ONLY while the run is live: `progressPlan` never emits a present for
        // a settled turn, so a finished notification cannot offer Stop.
        categoryIdentifier: PROGRESS_CATEGORY,
      },
      trigger: null,
    });
  } catch {
    /* a notification is a courtesy; a failure here must never break a turn */
  }
}

/** Dismiss a session's progress notification (a settled turn, or the thread closing it). */
export async function dismissProgress(sessionId: string): Promise<void> {
  try {
    await Notifications.dismissNotificationAsync(progressId(sessionId));
  } catch {
    /* nothing was showing */
  }
}

/**
 * The Stop action. A response whose action is `STOP_ACTION` calls `onStop` with the session id and
 * does NOT open the thread — the same rule the category declares.
 */
export function onProgressAction(onStop: (sessionId: string) => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const action = String(response?.actionIdentifier ?? '');
    if (action !== STOP_ACTION) return;
    const data = response?.notification?.request?.content?.data ?? {};
    const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
    if (sessionId) onStop(sessionId);
  });
  return () => {
    try {
      subscription.remove();
    } catch {
      /* already gone */
    }
  };
}
