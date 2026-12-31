import { trackScrollEdges } from './scrollEdges.js';

export function setupWideStickyTable({
    root,
    bodyScroller,
    bodyTable,
    sourceHead,
    headerScroller,
    headerTable,
    wheelTarget
}) {
    if (!root || !bodyScroller || !bodyTable || !sourceHead || !headerScroller || !headerTable) {
        return () => {};
    }

    let rafId = 0;

    const scheduleSync = () => {
        if (rafId) {
            cancelAnimationFrame(rafId);
        }

        rafId = requestAnimationFrame(() => {
            rafId = 0;
            syncLayout();
        });
    };

    const syncLayout = () => {
        if (
            !root.isConnected ||
            !bodyScroller.isConnected ||
            !bodyTable.isConnected ||
            !sourceHead.isConnected ||
            !headerScroller.isConnected ||
            !headerTable.isConnected
        ) {
            return;
        }

        const sizingCells = Array.from(sourceHead.querySelectorAll('.table-sizing-row th'));
        const sourceCells = sizingCells.length > 0
            ? sizingCells
            : Array.from(sourceHead.querySelectorAll('th'));
        const headerCells = Array.from(headerTable.querySelectorAll('th'));

        if (sourceCells.length === 0 || sourceCells.length !== headerCells.length) {
            return;
        }

        // Rounding every column independently puts the last labels more than
        // 10px away from their numbers on a scrolled team roster.
        headerTable.style.width = `${bodyTable.getBoundingClientRect().width}px`;

        for (let index = 0; index < sourceCells.length; index += 1) {
            const width = sourceCells[index].getBoundingClientRect().width;
            const headerCell = headerCells[index];

            headerCell.style.width = `${width}px`;
            headerCell.style.minWidth = `${width}px`;
            headerCell.style.maxWidth = `${width}px`;

            // Start the scroll fade beside the pinned column, even when the
            // phone opens and the column changes width or stops sticking.
            const side = headerCell.dataset.pinned;
            if (side && width) {
                const style = getComputedStyle(headerCell);
                const pinned = style.position === 'sticky' ? width + parseFloat(style[side]) : 0;
                // WOWY keeps each season next to its player until the two
                // share a cell. A hidden season must not reset the fade.
                if (side === 'left' && headerCells[index + 1]?.dataset.pinned === 'left') {
                    root.style.setProperty('--second-pinned-left', `${pinned}px`);
                }
                root.style.setProperty(side === 'left' ? '--pinned-width' : '--pinned-right-width', `${pinned}px`);
            }
        }

        const sizingRows = Array.from(sourceHead.querySelectorAll('.table-sizing-row'));
        const sourceHeaderHeight = sizingRows.length > 0
            ? sizingRows.reduce((height, row) => height + row.getBoundingClientRect().height, 0)
            : sourceHead.getBoundingClientRect().height;
        root.style.setProperty('--wide-sticky-header-height', `${Math.ceil(sourceHeaderHeight)}px`);

        headerScroller.scrollLeft = bodyScroller.scrollLeft;
    };

    const handleBodyScroll = () => {
        if (headerScroller.scrollLeft !== bodyScroller.scrollLeft) {
            headerScroller.scrollLeft = bodyScroller.scrollLeft;
        }
    };

    const handleHeaderWheel = (event) => {
        const horizontalDelta = event.deltaX || (event.shiftKey ? event.deltaY : 0);

        if (!horizontalDelta) {
            return;
        }

        event.preventDefault();
        bodyScroller.scrollLeft += horizontalDelta;
    };

    const resizeObserver =
        typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => {
                  scheduleSync();
              });

    resizeObserver?.observe(bodyScroller);
    resizeObserver?.observe(bodyTable);
    resizeObserver?.observe(sourceHead);

    bodyScroller.addEventListener('scroll', handleBodyScroll, { passive: true });
    (wheelTarget || headerScroller).addEventListener('wheel', handleHeaderWheel, { passive: false });
    window.addEventListener('resize', scheduleSync);

    scheduleSync();

    // Fade whichever edge of the table hides columns.
    const stopEdgeCues = trackScrollEdges(root, bodyScroller);

    return () => {
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }

        stopEdgeCues();

        bodyScroller.removeEventListener('scroll', handleBodyScroll);
        (wheelTarget || headerScroller).removeEventListener('wheel', handleHeaderWheel);
        window.removeEventListener('resize', scheduleSync);
        resizeObserver?.disconnect();
    };
}
