export const stepWindowZoom = (factor: number, direction: 'in' | 'out', step = 0.125): number => {
  return Math.min(2.0, Math.max(0.5, direction === 'in' ? factor + step : factor - step))
}

export const documentZoomShortcut = (
  input: { key: string; code: string; alt: boolean },
  modifier: boolean
): 'in' | 'out' | 'reset' | undefined => {
  if (!modifier || input.alt) return
  const { key, code } = input
  if (key === '0' || code === 'Numpad0') return 'reset'
  if (key === '-' || key === '−' || code === 'Minus' || code === 'NumpadSubtract') return 'out'
  if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd') return 'in'
}
