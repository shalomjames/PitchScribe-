import type { Score } from './types'

export function handOf(score: Score, staff: number): 'right' | 'left' | null {
  const part = score.parts.find((p) => p.staves.includes(staff))
  if (!part || part.staves.length !== 2) return null
  return staff === part.staves[0] ? 'right' : 'left'
}
