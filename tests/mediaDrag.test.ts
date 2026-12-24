import { describe, expect, it } from 'vitest'
import { dragErrorMessage, parseMediaRequest, resolveDragPaths, type DragLookupRecord } from '../src/main/mediaAndDrag'

const ID_A = 'a'.repeat(40)
const ID_B = 'b'.repeat(40)
const ID_C = 'c'.repeat(40)

describe('sf-media request parsing', () => {
  it('accepts a valid asset URL', () => {
    expect(parseMediaRequest(`sf-media://asset/${ID_A}`)).toEqual({ ok: true, assetId: ID_A })
  })

  it('rejects wrong host, scheme, ids and traversal attempts', () => {
    expect(parseMediaRequest(`sf-media://other/${ID_A}`)).toMatchObject({ ok: false, status: 404 })
    expect(parseMediaRequest(`https://asset/${ID_A}`)).toMatchObject({ ok: false, status: 400 })
    expect(parseMediaRequest('sf-media://asset/short')).toMatchObject({ ok: false, status: 400 })
    expect(parseMediaRequest(`sf-media://asset/${'A'.repeat(40)}`)).toMatchObject({ ok: false, status: 400 })
    expect(parseMediaRequest(`sf-media://asset/..%2F..%2Fetc%2Fpasswd`)).toMatchObject({ ok: false, status: 400 })
    expect(parseMediaRequest(`sf-media://asset/${ID_A}/extra`)).toMatchObject({ ok: false, status: 400 })
    expect(parseMediaRequest('not a url')).toMatchObject({ ok: false, status: 400 })
  })
})

describe('native drag path resolution', () => {
  const records: Record<string, DragLookupRecord> = {
    [ID_A]: { id: ID_A, absolutePath: '/Library/Pack/My Kick (808) #1.wav' },
    [ID_B]: { id: ID_B, absolutePath: '/Library/päck/Été — stem [C min] & more.aiff' },
    [ID_C]: { id: ID_C, absolutePath: '/Library/Pack/missing.wav' }
  }
  const lookup = (id: string): DragLookupRecord | null => records[id] ?? null
  const exists = (p: string): boolean => p !== records[ID_C]!.absolutePath

  it('passes the original absolute path through unchanged, including spaces and special characters', () => {
    const result = resolveDragPaths([ID_A], lookup, exists)
    expect(result).toEqual({ paths: ['/Library/Pack/My Kick (808) #1.wav'], dropped: 0, failed: false })
    const unicode = resolveDragPaths([ID_B], lookup, exists)
    expect(unicode.paths).toEqual(['/Library/päck/Été — stem [C min] & more.aiff'])
  })

  it('supports multiple files in request order and removes duplicates', () => {
    const result = resolveDragPaths([ID_B, ID_A, ID_B], lookup, exists)
    expect(result.paths).toEqual(['/Library/päck/Été — stem [C min] & more.aiff', '/Library/Pack/My Kick (808) #1.wav'])
    expect(result.dropped).toBe(1)
    expect(result.failed).toBe(false)
  })

  it('never drags missing files or unknown ids', () => {
    const allMissing = resolveDragPaths([ID_C, 'f'.repeat(40)], lookup, exists)
    expect(allMissing.paths).toEqual([])
    expect(allMissing.failed).toBe(true)
    const partial = resolveDragPaths([ID_A, ID_C], lookup, exists)
    expect(partial.paths).toEqual(['/Library/Pack/My Kick (808) #1.wav'])
    expect(partial.dropped).toBe(1)
    expect(partial.failed).toBe(false)
  })

  it('treats a throwing existence check as missing', () => {
    const result = resolveDragPaths([ID_A], lookup, () => {
      throw new Error('EACCES')
    })
    expect(result.failed).toBe(true)
    expect(result.paths).toEqual([])
  })

  it('reports clear error text for missing files', () => {
    expect(dragErrorMessage(2, 2)).toMatch(/not available at its original path/)
    expect(dragErrorMessage(3, 1)).toBe('1 of 3 files could not be dragged because they are missing at their original path')
    expect(dragErrorMessage(0, 0)).toBe('Nothing to drag')
  })
})
