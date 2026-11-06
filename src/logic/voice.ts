/**
 * Voice notes (0.9.0 Phase H) — hold to record, slide to cancel, release to send; and play what
 * arrives.
 *
 * ── SEND ────────────────────────────────────────────────────────────────────────────────────────
 *
 * The one new native dependency of this release is `expo-audio` (installed with `npx expo install`,
 * so the version came from the SDK and was never hand-pinned — noted out loud in `PROGRESS.md`, as
 * the goal's §1.6 requires). The alternative, `expo-av`, is published for the pre-57 line and is the
 * wrong package for this SDK.
 *
 * HOW A VOICE NOTE LEAVES THE PHONE. There is no audio-attach RPC on the dashboard's `/api/ws`
 * (measured 2026-10-12: `image.attach_bytes`, `file.attach`, `pdf.attach` exist; `audio.attach` does
 * not), so the recording rides **`file.attach`**, whose docstring is explicit that it takes *"any
 * media type (unlike the image-specific decoder)"* and stages the bytes into the session workspace,
 * returning an `@file:<ref>`. That is the same convention the TUI's `/image <path>` uses, so the
 * agent on the box has a real file to read — and the phone is not a special client.
 *
 * ── RECEIVE ─────────────────────────────────────────────────────────────────────────────────────
 *
 * The goal notes that "receive" has two plausible meanings — the agent SENDING a voice note, and the
 * phone PLAYING one it received — and asks for both. This module treats them as one case: an inbound
 * message whose attachment is an audio file (by extension) is a voice note, and the bubble offers
 * playback. The bytes are reached over the media route the desktop already uses as its player source
 * (`GET /api/files/stream`, inline disposition, HTTP Range — `files.py:613-621`), so playback needs
 * no new route either. The ONE thing that cannot be settled without a device is whether the Android
 * media pipeline accepts the URL with the app's bearer header, and that is written down in
 * `PROGRESS.md` rather than claimed.
 */

export type VoicePhase = 'idle' | 'recording' | 'cancelling';

/**
 * 0.19.1 — EVERY failure on the voice send path names its STAGE.
 *
 * This list is the contract, in order along the path. It is exported as a value (not just a type) so a
 * test can pin the set: adding a step without a stage is how a failure becomes anonymous again. The
 * screen attributes each throw to one of these, and the note/log carry the stage plus the underlying
 * text — never a generic "record failed" that hides whether the microphone, the recorder, the file
 * read, the attach or the submit was the one that broke.
 */
export const VOICE_STAGES = [
  'permission',
  'prepare',
  'record',
  'stop',
  'uri',
  'read',
  'attach',
  'submit',
] as const;

export type VoiceStage = (typeof VOICE_STAGES)[number];

/** An Error that knows where it came from. `detail` is the underlying text, unprefixed. */
export type VoiceStageFailure = Error & {
  name: 'VoiceStageFailure';
  stage: VoiceStage;
  detail: string;
};

/** The underlying text of anything thrown. Never returns an empty string, so a log line stays legible. */
export function voiceFailureDetail(value: unknown): string {
  if (value instanceof Error) {
    const technical = (value as { technical?: unknown }).technical;
    const base = value.message || value.name || String(value);
    if (typeof technical === 'string' && technical.trim() && !base.includes(technical.trim())) {
      return `${base} (${technical.trim()})`;
    }
    return base;
  }
  const text = String(value ?? '').trim();
  return text || 'unknown error';
}

/** Wrap any throw with its stage, preserving an already-attributed error's underlying detail. */
export function voiceStageFailure(stage: VoiceStage, error: unknown): VoiceStageFailure {
  const existing = voiceStageOf(error);
  const detail = existing ? (error as VoiceStageFailure).detail : voiceFailureDetail(error);
  const failure = new Error(detail) as VoiceStageFailure;
  failure.name = 'VoiceStageFailure';
  failure.stage = stage;
  failure.detail = detail;
  return failure;
}

/** The stage an error was attributed to, or `null` for a plain error (callers use a fallback stage). */
export function voiceStageOf(value: unknown): VoiceStage | null {
  if (!(value instanceof Error)) return null;
  const stage = (value as { stage?: unknown }).stage;
  return typeof stage === 'string' && (VOICE_STAGES as readonly string[]).includes(stage)
    ? (stage as VoiceStage)
    : null;
}

/** Run one step and attribute anything it throws to `stage`. */
export async function runVoiceStage<T>(stage: VoiceStage, run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw voiceStageFailure(stage, error);
  }
}

/** The ONE log line for a voice failure: stage + underlying text. */
export function voiceFailureLine(stage: VoiceStage, error: unknown): string {
  const detail = voiceStageOf(error) ? (error as VoiceStageFailure).detail : voiceFailureDetail(error);
  return `[voice] ${stage} failed: ${detail}`;
}

export type VoiceRecording = {
  phase: VoicePhase;
  /** When recording began, in epoch ms. `0` while idle. */
  startedAt: number;
  /** The hand's horizontal travel, so "slide to cancel" is a number and not a hope. */
  slideDx: number;
};

export const IDLE_RECORDING: VoiceRecording = { phase: 'idle', startedAt: 0, slideDx: 0 };

/** Slide LEFT past this to arm the cancel — WhatsApp's own gesture, made measurable. */
export const CANCEL_DX = -80;

/** Shorter than this and the note is not sent: a stray tap is not a message. */
export const MIN_DURATION_MS = 1000;

/** The maximum a single note may run, so one held thumb cannot fill the workspace. */
export const MAX_DURATION_MS = 5 * 60 * 1000;

export const VOICE_EXTENSION = '.m4a';
export const VOICE_MIME = 'audio/mp4';
const AUDIO_EXTENSIONS = ['.m4a', '.mp4', '.ogg', '.opus', '.wav', '.mp3', '.flac', '.aac', '.3gp', '.webm', '.weba'];

/** Holding the mic begins a recording. A second hold while recording is ignored. */
export function beginRecording(state: VoiceRecording, now: number): VoiceRecording {
  if (state.phase === 'recording' || state.phase === 'cancelling') return state;
  return { phase: 'recording', startedAt: now, slideDx: 0 };
}

/**
 * The thumb's travel. Past `CANCEL_DX` the gesture is in the CANCELLING phase, which is what the bar
 * says out loud (a label that flips is the whole affordance — there is no undo for a sent note).
 */
export function updateSlide(state: VoiceRecording, dx: number): VoiceRecording {
  if (state.phase === 'idle') return state;
  const travel = Number.isFinite(dx) ? dx : 0;
  return { ...state, slideDx: travel, phase: travel <= CANCEL_DX ? 'cancelling' : 'recording' };
}

export function elapsedMs(state: VoiceRecording, now: number): number {
  if (state.phase === 'idle') return 0;
  return Math.max(0, Math.min(MAX_DURATION_MS, now - state.startedAt));
}

/**
 * 0.19.2 — the watchman's DECISION, as a pure number.
 *
 * `null` while idle (there is nothing to end); otherwise the ms until `MAX_DURATION_MS`, with `0`
 * meaning the maximum is already reached. The screen arms one timer from this value, so a held thumb
 * — or a release that never arrives — cannot keep the recorder alive past the maximum.
 */
export function voiceWatchdogDelayMs(state: VoiceRecording, now: number): number | null {
  if (state.phase === 'idle') return null;
  const startedAt = Number.isFinite(state.startedAt) ? state.startedAt : now;
  const at = Number.isFinite(now) ? now : startedAt;
  return MAX_DURATION_MS - elapsedMs({ ...state, startedAt }, at);
}

/** At or past the maximum, the recording must end now. Idle is never "due". */
export function shouldEndVoiceAtMax(state: VoiceRecording, now: number): boolean {
  const remaining = voiceWatchdogDelayMs(state, now);
  return remaining !== null && remaining <= 0;
}

/**
 * A phase that is not idle when a NEW hold arrives is a previous recording that no release ended —
 * not a second note. The screen uses this to stop/release it and start the new one, instead of
 * dropping the press on the floor.
 */
export function shouldResetStuckVoice(state: VoiceRecording): boolean {
  return state.phase !== 'idle';
}

/** "0:07", "1:42" — never a raw millisecond count in a bubble. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export type ReleaseOutcome =
  | { kind: 'cancel'; reason: 'slid' | 'too-short' }
  | { kind: 'send'; durationMs: number };

/**
 * Releasing the mic. Two ways to end with nothing sent, and BOTH are named: the slide the user
 * performed, and a hold too short to be a message.
 */
export function releaseRecording(state: VoiceRecording, now: number): ReleaseOutcome {
  if (state.phase === 'idle') return { kind: 'cancel', reason: 'too-short' };
  const duration = elapsedMs(state, now);
  if (state.phase === 'cancelling') return { kind: 'cancel', reason: 'slid' };
  if (duration < MIN_DURATION_MS) return { kind: 'cancel', reason: 'too-short' };
  return { kind: 'send', durationMs: duration };
}

/** Does the bar read "recording" or "release to cancel"? The label is the affordance. */
export function slideLabel(state: VoiceRecording): 'recording' | 'cancelling' {
  return state.phase === 'cancelling' ? 'cancelling' : 'recording';
}

// ─────────────────────────────────────────────────────── receiving ──

/** Is this an audio file, by extension? The only signal a message carries for a voice note. */
export function isVoiceNote(name: string): boolean {
  const lower = String(name ?? '').toLowerCase();
  return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export type VoiceNoteView = {
  /** What to hand the player: an absolute path on the box, or an inline data URL. */
  source: string;
  name: string;
  durationMs: number | null;
};

/**
 * A voice note out of a message's parsed attachments, or `null` when there is none.
 *
 * `durationMs` is `null` when the wire does not carry one — the phone cannot decode a duration it
 * was not told, and a fabricated one would be worse than an absent one.
 */
export function voiceNoteOf(
  attachments: readonly { kind: string; source: string; name: string }[],
): VoiceNoteView | null {
  const hit = attachments.find(
    (attachment) =>
      (attachment.kind === 'file' || attachment.kind === 'image') &&
      (isVoiceNote(attachment.name) || isVoiceNote(attachment.source)),
  );
  if (!hit) return null;
  return { source: hit.source, name: hit.name, durationMs: null };
}

/** The playback label: the duration when it is known, and a neutral word when it is not. */
export function voiceLabel(view: VoiceNoteView): string {
  return view.durationMs === null ? 'Voice note' : formatDuration(view.durationMs);
}

/** What the recorder hands the staging strip, once the file has been read back as base64. */
export function voiceAttachment(durationMs: number, base64: string, name?: string): {
  name: string;
  dataUrl: string;
  mime: string;
  durationMs: number;
} {
  return {
    name: name ?? `voice-${Date.now()}${VOICE_EXTENSION}`,
    dataUrl: `data:${VOICE_MIME};base64,${base64}`,
    mime: VOICE_MIME,
    durationMs,
  };
}
