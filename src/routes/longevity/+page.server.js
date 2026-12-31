import { redirect } from '@sveltejs/kit';

import { parseCareerArcsPlayerKey } from '$lib/utils/careerArcs.js';

export function load({ url }) {
    const player = parseCareerArcsPlayerKey(url.searchParams.get('player'));
    const target = player ? `/career-arcs?player=${encodeURIComponent(player)}` : '/career-arcs';
    redirect(307, target);
}
