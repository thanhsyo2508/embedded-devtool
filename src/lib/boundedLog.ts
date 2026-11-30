export function appendBounded<T>(current: T[], additions: T[], limit: number): T[] {
  if (additions.length === 0) return current
  if (additions.length >= limit) return additions.slice(additions.length - limit)

  const overflow = current.length + additions.length - limit
  const start = Math.max(0, overflow)
  const next = current.slice(start)
  next.push(...additions)
  return next
}
