/**
 * How the whiteboard fills its space, the way a teacher uses a real board: writing goes top to bottom in a column,
 * then on to the next column, and only when every column is full does the board turn to a fresh one.
 *
 * Heights are measured in the browser at the real column width, so "full" means the writing really doesn't fit,
 * not a guess. Once a step has a place it keeps it: later steps never push earlier writing around.
 */

export interface Slot {
  sheet: number;
  col: number;
}

export interface Block {
  key: string;
  /** Measured height in px, spacing below it included. */
  height: number;
  /** The step opens a new part of the lesson (its title is written first). */
  startsSection: boolean;
}

/** Columns a board of this width can hold at a comfortable line length. */
export function columnsFor(boardWidth: number): number {
  if (boardWidth < 960) return 1;
  return boardWidth < 1700 ? 2 : 3;
}

/** A new part only starts low in a column when at least this share of the column is still free. */
export const SECTION_ROOM = 0.32;

/**
 * Gives every block without a place one, after the blocks already placed.
 *
 * - A block goes under the last one if it fits; otherwise to the top of the next column; after the last column, to
 *   the first column of a new board.
 * - A new part of the lesson moves on to the next column when little room is left, so its title isn't squeezed in
 *   at the bottom with nothing under it.
 * - A block taller than a whole column still gets a column of its own (that column scrolls).
 *
 * Returns a new map: the placed blocks keep their slots and the new ones are added.
 */
export function placeBlocks(blocks: Block[], placed: ReadonlyMap<string, Slot>, cols: number, colHeight: number): Map<string, Slot> {
  const out = new Map(placed);
  const used = new Map<string, number>();
  const id = (s: Slot) => `${s.sheet}:${s.col}`;
  let cursor: Slot = { sheet: 0, col: 0 };
  let any = false;
  for (const b of blocks) {
    const slot = out.get(b.key);
    if (!slot) continue;
    used.set(id(slot), (used.get(id(slot)) ?? 0) + b.height);
    if (!any || slot.sheet > cursor.sheet || (slot.sheet === cursor.sheet && slot.col >= cursor.col)) cursor = slot;
    any = true;
  }
  const next = (s: Slot): Slot => (s.col + 1 < cols ? { sheet: s.sheet, col: s.col + 1 } : { sheet: s.sheet + 1, col: 0 });
  for (const b of blocks) {
    if (out.has(b.key)) continue;
    const fill = used.get(id(cursor)) ?? 0;
    const room = colHeight - fill;
    const tooBig = b.height > room;
    const lowForSection = b.startsSection && room < colHeight * SECTION_ROOM;
    if (fill > 0 && (tooBig || lowForSection)) cursor = next(cursor);
    out.set(b.key, cursor);
    used.set(id(cursor), (used.get(id(cursor)) ?? 0) + b.height);
  }
  return out;
}

/** Where a block without a place is drawn until it is measured: after the last placed block. */
export function lastSlot(keys: string[], placed: ReadonlyMap<string, Slot>): Slot {
  let cursor: Slot = { sheet: 0, col: 0 };
  for (const k of keys) {
    const s = placed.get(k);
    if (s && (s.sheet > cursor.sheet || (s.sheet === cursor.sheet && s.col >= cursor.col))) cursor = s;
  }
  return cursor;
}
