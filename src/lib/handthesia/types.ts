/**
 * Adapted from Hand-thesia (https://github.com/V9011N/pygame-piano-animator)
 *
 * MIT License
 *
 * Copyright (c) 2026 V9011N
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

export type HandSide = 'L' | 'R';
export type OneBasedFinger = 1 | 2 | 3 | 4 | 5;

export interface HandthesiaNote {
  /** Stable unique index of this note in the source array */
  index: number;
  /** MIDI pitch (0-127) */
  pitch: number;
  /** Onset time in seconds */
  start: number;
  /** Release time in seconds */
  end: number;
  /** MIDI velocity (0-127) */
  velocity: number;
  /** Optional track/channel identifier */
  track: number;
  /** Optional explicit 1-based finger (1=Thumb .. 5=Pinky) */
  finger?: OneBasedFinger;
}

export interface ChordGroup {
  start: number;
  notes: HandthesiaNote[];
}

export interface FingerSuggestion {
  finger: OneBasedFinger | ReadonlySet<OneBasedFinger>;
  weight: number;
}

export interface FingeringPlanResult {
  /** note.index -> 1-based finger (1..5) */
  fingers: Map<number, OneBasedFinger>;
  /** note.index -> local chord cost (when requested) */
  costs: Map<number, number>;
}
