/** The floating dock's measured height, and where it stood (beside the board on a phone held sideways, or under it). */
export interface DockMeasure {
  h: number;
  side: boolean;
}

/**
 * The room the dock takes under the writing. A side dock takes none. Right after the phone turns back upright the
 * last measure is still the side dock's (nearly the screen's height): it is not used until the dock has been
 * measured under the board, or the board would keep that much room empty for the rest of the lesson.
 */
export function dockInsetFor(m: DockMeasure, sideDock: boolean): number {
  return !sideDock && !m.side ? m.h : 0;
}
