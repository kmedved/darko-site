import { pageShareMetadata } from '$lib/server/charts/share.js';

export function load({ url }) {
    return { social: pageShareMetadata(url) };
}
