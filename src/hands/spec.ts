/**
 * Anatomical hand-size presets used by the 3D piano hands overlay.
 *
 * The bundled rigged hand GLBs are authored for a medium adult hand (~18.5 cm).
 * Small / large presets uniformly scale the rig around the wrist anchor so the
 * same fingering plan can be inspected at different pianist hand spans.
 */
export type HandSize = 'small' | 'medium' | 'large';

export interface HandSpec {
  size: HandSize;
  label: string;
  /** Uniform visual scale applied to the rig root (medium = 1). */
  scale: number;
  /** Approximate wrist-to-fingertip length in millimetres. */
  handLengthMm: number;
  /** Approximate comfortable white-key span in millimetres (8th = octave). */
  spanMm: number;
}

export const HAND_SPECS: Record<HandSize, HandSpec> = {
  small: {
    size: 'small',
    label: 'Small',
    scale: 0.93,
    handLengthMm: 171,
    spanMm: 186,
  },
  medium: {
    size: 'medium',
    label: 'Medium',
    scale: 1.0,
    handLengthMm: 185,
    spanMm: 205,
  },
  large: {
    size: 'large',
    label: 'Large',
    scale: 1.07,
    handLengthMm: 200,
    spanMm: 224,
  },
};
