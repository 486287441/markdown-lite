export const stepWindowZoom = (factor: number, direction: 'in' | 'out', step = 0.125): number => {
  return Math.min(2.0, Math.max(0.5, direction === 'in' ? factor + step : factor - step))
}
