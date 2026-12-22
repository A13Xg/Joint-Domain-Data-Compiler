import { useId, useState } from 'react'
import type { ParamPreset } from '../core/platform/presets'
import { formatNumber, nearestTier } from '../core/platform/presets'

/** Small magic-wand glyph marking a value that was auto-detected and suggested. */
export function WandIcon({ title }: { title: string }) {
  return (
    <span className="auto-wand" role="img" aria-label={title} title={title}>
      <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 14 L10 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M11.5 1.5 l0.6 1.6 1.6 0.6 -1.6 0.6 -0.6 1.6 -0.6 -1.6 -1.6 -0.6 1.6 -0.6 z" fill="currentColor" />
        <path d="M4.5 2.5 l0.4 1 1 0.4 -1 0.4 -0.4 1 -0.4 -1 -1 -0.4 1 -0.4 z" fill="currentColor" />
        <path d="M13.5 8.5 l0.4 1 1 0.4 -1 0.4 -0.4 1 -0.4 -1 -1 -0.4 1 -0.4 z" fill="currentColor" />
      </svg>
    </span>
  )
}

/** "?" badge whose hover/focus text explains a parameter in plain language with examples. */
export function HelpTip({ text, label }: { text: string; label?: string }) {
  return (
    <span className="info-tooltip-wrap help-tip" tabIndex={0} aria-label={label ? `About ${label}` : 'More information'}>
      <span className="info-icon" aria-hidden="true">?</span>
      <span className="info-tooltip-box help-tip-box" role="tooltip">{text}</span>
    </span>
  )
}

interface Props {
  preset: ParamPreset
  value: number
  onChange: (value: number) => void
  /**
   * A value pre-filled by a "Fix first →" or Track Health remedy. Treated like
   * the auto-detected tier: outlined and marked with the wand while in use.
   */
  autoValue?: number
  disabled?: boolean
}

/**
 * A threshold as three progressive presets plus "Custom value…".
 *
 * The auto-suggested value — the detected tier, or one a remedy pre-filled —
 * is outlined with a glow and a wand while it is the value in use, so the user
 * can see at a glance which numbers were chosen for them. A typed custom
 * value is validated here, at the boundary: an empty, non-numeric or
 * out-of-range entry is shown as an error and never passed on (the old
 * number box silently turned an empty field into 0).
 */
export function PresetField({ preset, value, onChange, autoValue, disabled }: Props) {
  const id = useId()
  const suggestedValue = preset.tiers.find((tier) => tier.id === preset.suggested)!.value
  const matched = nearestTier(preset, value)
  const [customMode, setCustomMode] = useState(!matched.exact)
  const [customText, setCustomText] = useState(formatNumber(value))
  const [error, setError] = useState<string | null>(null)
  // Resync when the value is changed from outside (a remedy pre-fill, a new
  // dataset) — but not when it is the echo of what the user is typing, or the
  // input would vanish mid-entry the moment the text happened to equal a tier.
  const [seen, setSeen] = useState(value)
  const [typed, setTyped] = useState<number | null>(null)
  if (!sameNumber(seen, value)) {
    setSeen(value)
    if (typed === null || !sameNumber(typed, value)) {
      setCustomMode(!matched.exact)
      setCustomText(formatNumber(value))
      setError(null)
    }
  }
  const showCustom = customMode || !matched.exact
  const isAuto = (autoValue !== undefined && sameNumber(value, autoValue)) || (autoValue === undefined && sameNumber(value, suggestedValue))
  const unit = preset.unit ? ` ${preset.unit}` : ''
  const wandTitle = autoValue !== undefined && sameNumber(value, autoValue)
    ? 'Pre-filled by the fix you followed'
    : `Auto-detected and suggested: ${preset.reason}`

  const commitCustom = (text: string) => {
    setCustomText(text)
    const trimmed = text.trim()
    const parsed = trimmed === '' ? Number.NaN : Number(trimmed)
    if (!Number.isFinite(parsed)) { setError('Enter a number'); return }
    if (parsed < preset.min) { setError(`Must be at least ${preset.min}`); return }
    if (preset.max !== undefined && parsed > preset.max) { setError(`Must be at most ${preset.max}`); return }
    if (preset.integer && !Number.isInteger(parsed)) { setError('Must be a whole number'); return }
    setError(null)
    setTyped(parsed)
    onChange(parsed)
  }

  return (
    <div className={`num-field preset-field${isAuto ? ' is-auto' : ''}`}>
      <span className="preset-label">
        <label htmlFor={id}>{preset.label}</label>
        <HelpTip text={preset.help} label={preset.label} />
        {isAuto && <WandIcon title={wandTitle} />}
      </span>
      <select
        id={id}
        value={showCustom ? 'custom' : matched.tier.id}
        disabled={disabled}
        onChange={(event) => {
          if (event.target.value === 'custom') {
            setCustomMode(true)
            setCustomText(formatNumber(value))
            return
          }
          const tier = preset.tiers.find((item) => item.id === event.target.value)!
          setCustomMode(false)
          setError(null)
          setTyped(null)
          onChange(tier.value)
        }}
      >
        {preset.tiers.map((tier) => (
          <option key={tier.id} value={tier.id}>
            {tier.label} ≈ {formatNumber(tier.value)}{unit}{tier.id === preset.suggested ? ' (suggested)' : ''}
          </option>
        ))}
        <option value="custom">Custom value…</option>
      </select>
      {showCustom && (
        <>
          <input
            type="text"
            inputMode="decimal"
            aria-label={`${preset.label} custom value`}
            aria-invalid={error !== null}
            value={customText}
            disabled={disabled}
            onChange={(event) => commitCustom(event.target.value)}
          />
          <span className={error ? 'preset-error' : 'preset-note'}>
            {error ?? `≈ ${matched.tier.label}${unit ? ` (${formatNumber(matched.tier.value)}${unit})` : ''}`}
          </span>
        </>
      )}
    </div>
  )
}

function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))
}
