import { redirect } from '@sveltejs/kit';

// The page's first name. Its links keep their players.
export function load({ url }) {
    redirect(307, `/career-projections${url.search}`);
}
