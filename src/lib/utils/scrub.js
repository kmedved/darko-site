/**
 * Pointer handlers for reading along a chart: a mouse by moving over it, a finger by tapping or by
 * dragging sideways. A finger that starts a scroll on the chart changes nothing.
 */
export function scrub(pick) {
    let start = null;
    return {
        onpointerdown(event) {
            start = { x: event.clientX, y: event.clientY };
        },
        onpointermove(event) {
            const across = start && Math.abs(event.clientX - start.x);
            const down = start && Math.abs(event.clientY - start.y);
            if (event.pointerType === 'mouse' || across > Math.max(4, down)) pick(event);
        },
        onclick: pick
    };
}
