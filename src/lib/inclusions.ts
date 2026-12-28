import type { ItemRow } from '@/types/database';

const NOTHING_MISSING =
  /^(?:n\/?a|none(?: missing)?|nothing(?: is)?(?: missing)?|complete|no missing (?:items|parts)|(?:all|everything)(?: (?:original )?(?:items|parts|accessories|parts and accessories))?(?: (?:is|are))? included)[.!]?$/i;

/** What is missing, or '' when nothing is. "All included" typed in the box means nothing is missing. */
export function missingItemsText(raw: string): string {
  const text = raw.trim();
  return NOTHING_MISSING.test(text) ? '' : text;
}

/** House rule: every listing includes all parts unless the inspection says otherwise. */
export function inclusionLine(item: Pick<ItemRow, 'condition' | 'missing_items'>): string | null {
  const missing = missingItemsText(item.missing_items);
  if (missing) return `Missing / Not Included: ${missing}`;
  return item.condition === 'for_parts' ? null : 'Included: All parts included';
}
