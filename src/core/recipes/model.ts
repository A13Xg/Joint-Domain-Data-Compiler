import type { Dataset } from '../model'
import type { IndexRange, TimeRange } from '../selection'

export interface OperationScope {
  indexRange?: IndexRange
  timeRange?: TimeRange
  /**
   * An arbitrary, possibly non-contiguous set of point indices. Only
   * `delete-points` reads this — every other operation either ignores it or
   * should reject it, the same way `drop-outliers` rejects `timeRange`.
   */
  indexSet?: number[]
}

export interface OperationRecord<TParams = unknown> {
  id: string
  operationId: string
  operationVersion: number
  params: TParams
  inputDatasetHash: string
  outputDatasetHash?: string
  scope?: OperationScope
  createdAt: number
  summary: string
  warnings: string[]
  /**
   * How each tiered parameter was chosen, for the report — e.g.
   * `{ gapThresholdMs: 'Moderate ≈ 15 s' }` or `'Custom 7 s ≈ Moderate'`. Kept
   * beside `params` rather than in them: params replay, labels only describe,
   * and a label computed at report time could disagree with the cadence and
   * platform the operation actually ran against.
   */
  paramTiers?: Record<string, string>
}

export interface Recipe {
  schemaVersion: 1
  kind?: 'named' | 'operation-history'
  id: string
  name: string
  createdAt: number
  sourceDatasetHash: string
  operations: OperationRecord[]
}

export interface OperationExecutionContext<TParams = unknown> {
  dataset: Dataset
  params: TParams
  scope?: OperationScope
}

export interface OperationExecutionResult {
  dataset: Dataset
  summary: string
  warnings?: string[]
}

export interface OperationDefinition<TParams = unknown> {
  id: string
  version: number
  label: string
  description: string
  validateParams(params: unknown): TParams
  execute(context: OperationExecutionContext<TParams>): OperationExecutionResult
}
