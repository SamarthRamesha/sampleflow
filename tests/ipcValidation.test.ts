import { describe, expect, it } from 'vitest'
import {
  isAssetId,
  requireAssetId,
  requirePositiveId,
  requireReviewStatus,
  requireRootId,
  requireTag,
  sanitizeAssetQuery,
  validateAssetIdList,
  validateCollectionInput,
  validateDragRequest,
  validateSettingsPatch,
  validateSlices
} from '../src/main/ipcValidation'

const VALID_ID = 'a'.repeat(40)

describe('identifier validation', () => {
  it('accepts only 40-char lowercase hex asset ids', () => {
    expect(isAssetId(VALID_ID)).toBe(true)
    expect(isAssetId('../../etc/passwd')).toBe(false)
    expect(isAssetId('A'.repeat(40))).toBe(false)
    expect(isAssetId('a'.repeat(39))).toBe(false)
    expect(isAssetId(123)).toBe(false)
    expect(() => requireAssetId('bad')).toThrow('Invalid asset id')
  })

  it('validates numeric ids', () => {
    expect(requireRootId(4)).toBe(4)
    expect(() => requireRootId(0)).toThrow()
    expect(() => requireRootId(-2)).toThrow()
    expect(() => requireRootId(1.5)).toThrow()
    expect(() => requireRootId('4')).toThrow()
    expect(requirePositiveId(12, 'group')).toBe(12)
  })

  it('validates review status and tags', () => {
    expect(requireReviewStatus('confirmed')).toBe('confirmed')
    expect(() => requireReviewStatus('maybe')).toThrow()
    expect(requireTag('  Warm  ')).toBe('Warm')
    expect(() => requireTag('')).toThrow()
    expect(() => requireTag('x'.repeat(60))).toThrow()
  })
})

describe('asset query sanitising', () => {
  it('keeps known fields and drops unknown ones', () => {
    const query = sanitizeAssetQuery({
      text: 'warm pad',
      pack: 'Pack A',
      format: 'wav',
      bpmMin: 80,
      bpmMax: 2000,
      view: 'favourites',
      sort: 'bpm',
      direction: 'asc',
      limit: 9999,
      offset: -5,
      evil: 'DROP TABLE assets'
    })
    expect(query.text).toBe('warm pad')
    expect(query.pack).toBe('Pack A')
    expect(query.bpmMin).toBe(80)
    expect(query.bpmMax).toBe(400)
    expect(query.view).toBe('favourites')
    expect(query.sort).toBe('bpm')
    expect(query.direction).toBe('asc')
    expect(query.limit).toBe(500)
    expect(query.offset).toBe(0)
    expect('evil' in query).toBe(false)
  })

  it('rejects wrong types', () => {
    expect(() => sanitizeAssetQuery('text')).toThrow()
    expect(() => sanitizeAssetQuery({ hasStems: 'yes' })).toThrow()
    expect(() => sanitizeAssetQuery({ bpmMin: 'fast' })).toThrow()
  })

  it('ignores unknown view and sort values', () => {
    const query = sanitizeAssetQuery({ view: 'hacked', sort: 'secret' })
    expect(query.view).toBeUndefined()
    expect(query.sort).toBeUndefined()
  })
})

describe('drag request validation', () => {
  it('accepts valid ids with a png icon', () => {
    const request = validateDragRequest({ ids: [VALID_ID], iconDataUrl: 'data:image/png;base64,AAAA' })
    expect(request.ids).toEqual([VALID_ID])
  })

  it('rejects empty, oversized, malformed and non-png requests', () => {
    expect(() => validateDragRequest({ ids: [], iconDataUrl: '' })).toThrow()
    expect(() => validateDragRequest({ ids: ['nope'], iconDataUrl: '' })).toThrow()
    expect(() => validateDragRequest({ ids: Array(101).fill(VALID_ID), iconDataUrl: '' })).toThrow()
    expect(() => validateDragRequest({ ids: [VALID_ID], iconDataUrl: 'data:text/html;base64,AAAA' })).toThrow()
    expect(() => validateDragRequest(null)).toThrow()
  })

  it('validates asset id lists', () => {
    expect(validateAssetIdList([VALID_ID])).toEqual([VALID_ID])
    expect(() => validateAssetIdList('nope')).toThrow()
    expect(() => validateAssetIdList([VALID_ID, 'bad'])).toThrow()
  })
})

describe('collections, settings and slices', () => {
  it('validates collection input and rules', () => {
    const input = validateCollectionInput({
      name: '  Dark Kicks  ',
      isSmart: true,
      rules: { category: 'kick', bpmMin: 60, bpmMax: 500, hasStems: false, favouriteOnly: true, injected: 'x' }
    })
    expect(input.name).toBe('Dark Kicks')
    expect(input.isSmart).toBe(true)
    expect(input.rules).toMatchObject({ category: 'kick', bpmMin: 60, bpmMax: 400, hasStems: false, favouriteOnly: true })
    expect('injected' in (input.rules ?? {})).toBe(false)
    expect(() => validateCollectionInput({ name: '' })).toThrow()
  })

  it('validates settings patches', () => {
    const patch = validateSettingsPatch({ defaultVolume: 5, loopAudition: true, waveformPoints: 999, bogus: 1 })
    expect(patch).toEqual({ defaultVolume: 1, loopAudition: true, waveformPoints: 600 })
    expect(() => validateSettingsPatch({ autoResumeIndexing: 'yes' })).toThrow()
    expect(() => validateSettingsPatch(null)).toThrow()
  })

  it('validates slice boundaries', () => {
    const slices = validateSlices([{ index: 0, startSec: 0, endSec: 0.5, confidence: 0.8 }])
    expect(slices).toHaveLength(1)
    expect(() => validateSlices([])).toThrow()
    expect(() => validateSlices([{ startSec: 1, endSec: 0.5 }])).toThrow()
    expect(() => validateSlices([{ startSec: -1, endSec: 1 }])).toThrow()
    expect(() => validateSlices([{ startSec: 0, endSec: 9999 }])).toThrow()
    expect(() => validateSlices('nope')).toThrow()
  })
})
