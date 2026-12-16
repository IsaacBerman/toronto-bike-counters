import { renderLineCard } from '../components/transit-line/lineCard';
import { lineTitle, GENERIC_TITLE_WORD } from '../lib/transit-line/term';

export const alt = 'Draw the Next Subway or Metro Line map tool';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OgImage() {
  return renderLineCard(lineTitle(GENERIC_TITLE_WORD));
}
