/**
 * When the board takes up a new height while the student types in a lab. No React or DOM in here, so it can be
 * tested in node; useSteadyHeight (WhiteboardPlayer) feeds it the measured size, focus and the visual viewport.
 *
 * A phone keyboard can shrink the screen (Android with resizes-content, most in-app browsers); laying the board out
 * again then would draw the field being typed in anew, which closes the keyboard and loses the place. So the height
 * is held while a text field has the focus, and taken up again:
 * - a moment after the field loses the focus;
 * - when the keyboard is seen to go while the field still has the focus (Android's Back closes the keyboard but
 *   leaves the field focused): the visible height is back to what it was before the keyboard came up;
 * - at once when the width changes (the phone was turned), even mid-typing.
 */

/** A drop this big in the visible height while typing is the on-screen keyboard. */
export const KEYBOARD_PX = 150;
/** Back within this of the height before typing: the keyboard has gone. */
export const KEYBOARD_GONE_PX = 80;
/** After the field loses the focus, the hold ends this much later (unless another field took the focus). */
export const BLUR_MS = 700;

export interface HeightHoldDeps {
  /** The height the board should lay out to now. */
  take: (height: number) => void;
  /** The screen's visible height (visual viewport) and the window's inner height, now. */
  viewport: () => { visible: number; inner: number };
  setTimer?: (f: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export class HeightHold {
  private typing = false;
  private latest = 0;
  private width = -1;
  private timer: unknown = null;
  /** While held: the visible height before the keyboard came up, and whether it has been seen up. */
  private keyboard: { base: number; seenUp: boolean } | null = null;
  private readonly setTimer: (f: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  constructor(private deps: HeightHoldDeps) {
    this.setTimer = deps.setTimer ?? ((f, ms) => setTimeout(f, ms));
    this.clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  get held() {
    return this.typing;
  }

  /** The board was measured. */
  measured(height: number, width: number) {
    this.latest = height;
    const turned = this.width >= 0 && width !== this.width;
    this.width = width;
    if (turned && this.keyboard) this.keyboard = { base: this.deps.viewport().visible, seenUp: false };
    if (!this.typing || turned) this.deps.take(height);
  }

  /** A text field got the focus, or a focused one was tapped (its keyboard comes up again with no focus event). */
  hold() {
    this.stopTimer();
    if (!this.typing) this.keyboard = { base: this.deps.viewport().visible, seenUp: false };
    this.typing = true;
  }

  /** The focus left a field; `stillTyping` says, a moment later, whether another text field has it now. */
  focusOut(stillTyping: () => boolean) {
    this.stopTimer();
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (!stillTyping()) this.release();
    }, BLUR_MS);
  }

  /** The visible height changed (a keyboard coming or going, or the address bar). */
  viewportChanged() {
    const k = this.keyboard;
    if (!this.typing || !k) return;
    const { visible, inner } = this.deps.viewport();
    if (visible < k.base - KEYBOARD_PX || visible < inner - KEYBOARD_PX) {
      k.seenUp = true;
      return;
    }
    if (k.seenUp && visible >= k.base - KEYBOARD_GONE_PX && visible >= inner - KEYBOARD_GONE_PX) this.release();
  }

  dispose() {
    this.stopTimer();
  }

  private release() {
    this.stopTimer();
    this.typing = false;
    this.keyboard = null;
    this.deps.take(this.latest);
  }

  private stopTimer() {
    if (this.timer != null) this.clearTimer(this.timer);
    this.timer = null;
  }
}
