import { MAX_COMPARE_PLAYERS } from './compareTransport.js';

/** The players a /compare URL asks for: valid IDs in first-seen order, at most six. */
export function parseCompareIds(rawIds) {
    if (!rawIds) {
        return [];
    }

    const seen = new Set();
    const ids = [];

    for (const value of String(rawIds).split(',')) {
        const parsed = Number.parseInt(value, 10);
        if (!Number.isInteger(parsed) || parsed <= 0 || seen.has(parsed)) {
            continue;
        }

        seen.add(parsed);
        ids.push(parsed);

        if (ids.length === MAX_COMPARE_PLAYERS) {
            break;
        }
    }

    return ids;
}

/** The notice for requested players that couldn't be loaded, or null. */
export function compareFailureNotice(failedIds) {
    return failedIds.length > 0
        ? `Some requested players could not be loaded: ${failedIds.join(', ')}. Search for a player again to retry.`
        : null;
}
