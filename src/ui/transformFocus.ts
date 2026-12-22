/**
 * A request to open the Transform tab at one operation with suggested
 * parameters (in operation units) pre-filled and marked auto-suggested.
 * Raised by Track Health remedies, prerequisite "Fix first →" buttons and
 * post-apply follow-ups; `nonce` makes a repeat click on the same fix re-fire.
 */
export interface TransformFocusRequest {
  operationId: string
  presets?: Record<string, unknown>
  reason?: string
  nonce: number
}
