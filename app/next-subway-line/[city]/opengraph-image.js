import { renderLineCard } from '../../components/transit-line/lineCard';
import { cityLineTerm } from '../../lib/transit-line/cityTerm';
import { lineTitle, GENERIC_TITLE_WORD } from '../../lib/transit-line/term';

export const alt = 'Draw the Next Subway or Metro Line map tool';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// The city's own word and name: "Draw the Next Tube Line for London".
export default async function CityOgImage({ params }) {
  const { city } = await params;
  const info = await cityLineTerm(city);
  const title = info ? lineTitle(info.term.word, info.name) : lineTitle(GENERIC_TITLE_WORD);
  return renderLineCard(title, `/next-subway-line/${city}`);
}
