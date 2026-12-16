import { placeArm } from './arm'
import type { HandRig } from './rig'

/** Where a hand is: its wrist joint in keyboard millimetres and its orientation (radians). */
export interface WristPose {
  x: number
  y: number
  z: number
  /** Turn about the vertical: positive turns the fingers towards higher keys. */
  yaw: number
  /** Positive tips the fingers down. */
  pitch: number
  /** Positive lifts the thumb side. */
  roll: number
}

/** Places a hand rig and its forearm so its wrist joint sits at the pose, scaled from model units to millimetres. */
export function placeHand(rig: HandRig, pose: WristPose, scale: number): void {
  placeArm(rig, pose, scale)
}
