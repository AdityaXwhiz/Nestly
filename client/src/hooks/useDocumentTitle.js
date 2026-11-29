import { useEffect } from 'react';

const DEFAULT_TITLE = 'Nestly — Book venues & event services together';
const DEFAULT_DESCRIPTION =
  'Book the venue and everything for your event in one place. Discover curated villas, banquet halls, catering, photography, decor, and packages on Nestly.';

/**
 * Sets document.title and meta[name="description"] cleanly for each route (Change #6).
 */
export function useDocumentTitle(title, description = DEFAULT_DESCRIPTION) {
  useEffect(() => {
    document.title = title ? `${title} · Nestly` : DEFAULT_TITLE;
    const meta = document.querySelector('meta[name="description"]');
    if (meta && description) {
      meta.setAttribute('content', description);
    }
  }, [title, description]);
}
