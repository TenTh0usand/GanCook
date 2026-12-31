import { useSyncExternalStore } from 'react'
import type { FridgeItem, Intake, Mutate, Mutation, Purchase } from './types'

type Undo = { item: FridgeItem; receipt: string; position: number }
interface State {
  stocked: ReadonlySet<string>
  busy: boolean
  pending?: Mutation
  rejected?: Mutation
  undo?: Undo
  arrivals: readonly FridgeItem[]
}

export const requestId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `fk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

/** One instance per household, owned by the shell above the routed pages. */
export function createFridgeSession() {
  let state: State = { stocked: new Set(), busy: false, arrivals: [] }
  const listeners = new Set<() => void>()
  const seenItems = new Set<string>()
  const seenBatches = new Map<string, Set<string>>()

  function publish(patch: Partial<State>) {
    state = { ...state, ...patch }
    listeners.forEach((fn) => fn())
  }

  function enqueue(batchId: string, items: readonly FridgeItem[]) {
    const seen = seenBatches.get(batchId) ?? new Set<string>()
    seenBatches.set(batchId, seen)
    const arrivals = [...state.arrivals]
    for (const item of items) {
      if (item.status !== 'in_stock' || seen.has(item.id) || seenItems.has(item.id)) continue
      seen.add(item.id)
      seenItems.add(item.id)
      arrivals.push(item)
    }
    if (arrivals.length !== state.arrivals.length) publish({ arrivals })
  }

  async function intake(batchId: string, purchases: Purchase[], send: Intake) {
    if (state.busy) return
    const unique = new Map(purchases.map((p) => [p.purchaseId, p]))
    const remaining = [...unique.values()].filter((p) => !p.stocked && !state.stocked.has(p.purchaseId))
    if (!remaining.length) return []
    publish({ busy: true })
    const failures: Purchase[] = []
    try {
      const results = await send({ batchId, purchases: remaining })
      const successes = new Map(results.filter((r) => 'item' in r).map((r) => [r.purchaseId, r]))
      const stocked = new Set(state.stocked)
      const arrived: FridgeItem[] = []
      for (const purchase of remaining) {
        const result = successes.get(purchase.purchaseId)
        if (!result) {
          failures.push(purchase)
          continue
        }
        stocked.add(purchase.purchaseId)
        if (!result.alreadyStocked) arrived.push(result.item)
      }
      publish({ stocked })
      enqueue(batchId, arrived)
      return failures
    } catch {
      return remaining
    } finally {
      publish({ busy: false })
    }
  }

  async function commit(request: Mutation, send: Mutate, position = 0) {
    if (state.busy) return false
    const { item, change } = request
    if (change.type === 'undo' && (state.undo?.item.id !== item.id || state.undo.receipt !== change.receipt))
      return false
    publish({ busy: true, pending: request, rejected: undefined })
    try {
      const { receipt } = await send(request)
      const undo =
        change.type === 'consume' ? { item, receipt, position } : change.type === 'undo' ? undefined : state.undo
      const arrivals =
        change.type === 'consume' || change.type === 'discard'
          ? state.arrivals.filter((a) => a.id !== item.id)
          : state.arrivals
      publish({ undo, arrivals })
      return true
    } catch {
      publish({ rejected: request })
      return false
    } finally {
      publish({ busy: false, pending: undefined })
    }
  }

  return {
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    snapshot: () => state,
    enqueue,
    intake,
    commit,
    dismissError() {
      publish({ rejected: undefined })
    },
    takeArrivals() {
      const batch = state.arrivals
      if (batch.length) publish({ arrivals: [] })
      return batch
    },
  }
}
export type FridgeSession = ReturnType<typeof createFridgeSession>
export function useFridgeSession(session: FridgeSession) {
  return useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot)
}
