/**
 * 0.22.0 — THE ONE LINK SINK.
 *
 * Both doors that can start an Apropos child (the thread's ◆ and the roster's
 * `Apropos ▸ From this session`) reach the shared `apropos-v1` document through this factory, so the
 * wire shape, the entry-wise rule and the "unreadable ⇒ write nothing" rule live in one place. The
 * sinks are identical by construction rather than by two authors agreeing.
 *
 * The write itself is `writeAproposLink` in `sync/uiSync.ts` — this file only builds the entry from what
 * the caller knows (which session, which profile, what it was called) and hands it a remote.
 */

import type { AproposLinkSink } from './apropos';
import { aproposLinkForChild } from './logic/aproposMarks';
import { log } from './logging';
import { httpRemote, writeAproposLink, type Obj, type Remote } from './sync/uiSync';

export type LinkSinkOptions = {
  /**
   * Called with the document the server now holds after a successful write, so the surface that wrote
   * it adopts its own mark immediately instead of waiting for the next foreground read.
   */
  onWritten?: (document: Obj) => void;
  /** Injected in tests; on device it is `httpRemote(baseUrl, token)`. */
  remote?: Remote;
};

/**
 * Build the sink for one surface. Every failure is a `false`, never a throw: the child has already
 * been created by the time this runs, and a bookkeeping miss must not be reported as a failed create.
 */
export function createAproposLinkSink(baseUrl: string, token: string, options: LinkSinkOptions = {}): AproposLinkSink {
  const remote = options.remote ?? httpRemote(baseUrl, token);
  return {
    async record(input) {
      const entry = aproposLinkForChild(input);
      if (!entry) {
        log.warn('api', 'apropos link not written: the child has no addressable parent');
        return false;
      }
      const result = await writeAproposLink(remote, entry);
      if (!result.written) {
        // Said out loud where the log is kept: the caller's own notice is the user-facing half.
        log.warn('api', `apropos link for ${entry.childId} not written (${result.reason}): ${result.detail}`);
        return false;
      }
      options.onWritten?.(result.document);
      return true;
    },
  };
}
