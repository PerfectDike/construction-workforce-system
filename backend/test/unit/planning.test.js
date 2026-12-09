const { assertAcyclic, validateTaskDates, varianceInDays } = require('../../src/services/planning')

// Inject invalid dates and a dependency loop to check the planning guards.
test('rejects finish before start', () => expect(() => validateTaskDates({ startDate: '2026-06-16', finishDate: '2026-06-12' })).toThrow('Finish date'))
test('rejects a circular dependency', () => expect(() => assertAcyclic([{ predecessorId: 1, successorId: 2 }, { predecessorId: 2, successorId: 1 }])).toThrow('Circular'))
// The cycle error should identify the full loop, not just reject the input.
test('reports the activities in a dependency loop', () => {
  try {
    assertAcyclic([{ predecessorId: 1, successorId: 2 }, { predecessorId: 2, successorId: 3 }, { predecessorId: 3, successorId: 1 }])
    throw new Error('Expected a cycle')
  } catch (error) {
    expect(error.code).toBe('CIRCULAR_DEPENDENCY')
    expect(error.details.taskIds).toEqual([1, 2, 3, 1])
  }
})
test('calculates four calendar days of variance', () => expect(varianceInDays('2026-06-16', '2026-06-12')).toBe(4))
test('reports missing variance as null', () => expect(varianceInDays(null, '2026-06-12')).toBeNull())
