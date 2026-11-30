import { describe, expect, it } from 'vitest'
import {
  findQuickCommandPlaceholders,
  isValidQuickCommandJson,
  isValidQuickCommandJsonTemplate,
  substituteQuickCommandParameters,
} from './quickCommandTemplate'

describe('quick command template substitution', () => {
  it('recognizes arbitrary text between double braces as input keys', () => {
    expect(findQuickCommandPlaceholders('SET {{kp}} {{ ki }} {{device id}} {{kp}}')).toEqual([
      'kp',
      'ki',
      'device id',
    ])
  })

  it('substitutes placeholders in plain text without requiring JSON', () => {
    expect(
      substituteQuickCommandParameters('SET {{kp}}; MODE={{mode}}', { kp: '1.2', mode: 'fast' }),
    ).toBe('SET 1.2; MODE=fast')
  })

  it('supports arbitrary placeholder keys during substitution', () => {
    expect(
      substituteQuickCommandParameters('value={{device id}}', { 'device id': 'board A' }),
    ).toBe('value=board A')
  })
})

describe('quick command JSON substitution', () => {
  it('accepts numeric placeholders in the example tuning object', () => {
    const template = '{"kp":{{kp}},"ki":{{ki}},"kd":{{kd}}}'
    const values = { kp: '1.25', ki: '0.04', kd: '0.8' }
    expect(isValidQuickCommandJson(template, values)).toBe(true)
  })

  it('rejects invalid JSON produced by a parameter value', () => {
    const template = '{"kp":{{kp}},"ki":{{ki}},"kd":{{kd}}}'
    expect(isValidQuickCommandJson(template, { kp: 'abc', ki: '0.04', kd: '0.8' })).toBe(false)
  })

  it('accepts a stored JSON template with unresolved placeholders', () => {
    const template = '{"kp":{{kp}},"ki":{{ki}},"kd":{{kd}}}'
    expect(isValidQuickCommandJsonTemplate(template)).toBe(true)
  })
})
