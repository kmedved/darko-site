/**
 * Where to centre a chart tooltip so all of it stays inside its chart: at `x`, or as near as its
 * width allows. The newest games sit at the right edge, where a centred tooltip would be cut off.
 */
export function tooltipCentre(x, tooltipWidth, chartWidth) {
    const half = tooltipWidth / 2;
    return Math.max(half, Math.min(x, chartWidth - half));
}
