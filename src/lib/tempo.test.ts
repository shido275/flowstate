import { describe, expect, it } from 'vitest'
import { BPM_MAX, BPM_MIN, clampBpm, liveBpm, settleBpm } from './tempo'

describe('the tempo a field applies', () => {
  it('never reads a half-typed tempo as the real one', () => {
    expect(['1', '14'].map(liveBpm)).toEqual([null, null])
    expect(liveBpm('143')).toBe(143)
  })

  it('takes the digits as soon as they spell a tempo', () => {
    const typed = ['1', '14', '143']
    expect(typed.map(liveBpm)).toEqual([null, null, 143])
    expect(['4', '40', '220'].map(liveBpm)).toEqual([null, 40, 220])
  })

  it('ignores an empty field and anything that is not a tempo', () => {
    expect(liveBpm('')).toBeNull()
    expect(liveBpm('   ')).toBeNull()
    expect(liveBpm('abc')).toBeNull()
    expect(liveBpm('40bpm')).toBeNull()
    expect(liveBpm('221')).toBeNull()
    expect(liveBpm('400')).toBeNull()
  })

  it('rounds and holds a written tempo inside the range when the field is left', () => {
    expect(settleBpm('143', 120)).toBe(143)
    expect(settleBpm('39', 120)).toBe(BPM_MIN)
    expect(settleBpm('400', 120)).toBe(BPM_MAX)
    expect(settleBpm('143.6', 120)).toBe(144)
  })

  it('keeps the tempo that was there when the draft is empty or unusable', () => {
    expect(settleBpm('', 120)).toBe(120)
    expect(settleBpm('  ', 120)).toBe(120)
    expect(settleBpm('abc', 120)).toBe(120)
    expect(settleBpm('0', 120)).toBe(120)
  })

  it('clamps a number for the arrow keys and the tap tempo', () => {
    expect(clampBpm(39)).toBe(40)
    expect(clampBpm(220)).toBe(220)
    expect(clampBpm(221)).toBe(220)
    expect(clampBpm(87.4)).toBe(87)
  })
})
