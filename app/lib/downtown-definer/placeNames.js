// Neighbourhood name handling for "Define the Neighbourhoods". Client-safe (no
// imports), so the add-a-neighbourhood box can match a typed name against the
// list before anything is sent.
//
// Two names are the same place when their match keys are equal. The key folds
// away everything people vary when typing a name: case, accents, apostrophes,
// punctuation and spacing, a leading "the", a trailing "neighbourhood"/"area"/
// "district", "and"/"&", and common abbreviations (St/Saint/Ste, Mt/Mount,
// Centre/Center). So "The Annex", "annex" and "Annex Area" are one place, as
// are "St. Lawrence" and "Saint Lawrence", and "Jane & Finch" and "Jane-Finch".

const WORD_MAP = {
  saint: 'st',
  sainte: 'st',
  ste: 'st',
  mount: 'mt',
  centre: 'center',
  and: '',
};

const TRAILING_WORDS = /\s(neighbou?rhood|area|district)$/;

export function matchKey(raw) {
  let s = String(raw || '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[’'`´]/g, '')
    .replace(/[&+]/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  s = s.replace(/^the\s+/, '').replace(TRAILING_WORDS, '');
  return s
    .split(' ')
    .map((word) => (word in WORD_MAP ? WORD_MAP[word] : word))
    .join('');
}

// URL slug for a place. Accents are dropped; letters in other scripts are kept
// (Next percent-encodes them in the URL).
export function slugifyPlace(raw) {
  const slug = String(raw || '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[’'`´]/g, '')
    .replace(/[&+]/g, ' and ')
    .replace(/^\s*the\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'place';
}

export const DOWNTOWN_SLUG = 'downtown';
// The URL segment for the All neighbourhoods map (/downtown-definer/<city>/all),
// so no neighbourhood can take it.
export const ALL_URL_SLUG = 'all';

// "Downtown", "Downtown Core" and "Downtown <this city>" all mean the
// original downtown map, never a second place with the same meaning.
export function isDowntownName(raw, cityName) {
  const key = matchKey(raw);
  if (key === 'downtown' || key === 'downtowncore') return true;
  const cityKey = matchKey(String(cityName || '').split(',')[0]);
  return !!cityKey && key === `downtown${cityKey}`;
}

export const PLACE_NAME_MIN = 2;
export const PLACE_NAME_MAX = 40;

// Tidy a typed name for display: trimmed, single spaces, and title case when
// it was typed all in one case ("leslieville" -> "Leslieville").
export function cleanPlaceName(raw) {
  const name = String(raw || '').replace(/\s+/g, ' ').trim();
  const hasLetters = /\p{L}/u.test(name);
  if (hasLetters && (name === name.toLowerCase() || name === name.toUpperCase())) {
    return name
      .toLowerCase()
      .replace(/(^|[\s\-/(])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
  }
  return name;
}

// A short list, so the obvious junk never reaches the dropdown even before the
// 3-person threshold; anything subtler is hidden from /admin. Long fragments
// match anywhere; short words only as whole words, so real names that happen
// to contain them (Scunthorpe, Hancock, Middlesex) aren't caught.
const BLOCKED_FRAGMENTS = ['fuck', 'shit', 'nigg', 'faggot', 'retard', 'hitler', 'whore', 'bitch', 'porn', 'penis', 'tranny'];
const BLOCKED_WORDS = new Set([
  'cunt', 'fag', 'rape', 'nazi', 'kike', 'spic', 'chink', 'slut', 'cock', 'dick', 'ass', 'tits', 'sex', 'poop', 'pee', 'butt',
]);

export function isBlockedPlaceName(raw) {
  const flat = matchKey(raw);
  if (BLOCKED_FRAGMENTS.some((fragment) => flat.includes(fragment))) return true;
  const words = String(raw || '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return words.some((word) => BLOCKED_WORDS.has(word));
}

// Checks a typed name. Returns an error message, or null when it's usable.
export function placeNameError(raw, cityName) {
  const name = cleanPlaceName(raw);
  if (name.length < PLACE_NAME_MIN) return 'Type a name.';
  if (name.length > PLACE_NAME_MAX) return `Keep it under ${PLACE_NAME_MAX} characters.`;
  if (!/\p{L}/u.test(name)) return 'Type a name.';
  if (isDowntownName(name, cityName)) return null; // handled as downtown
  if (isBlockedPlaceName(name)) return "That name can't be added.";
  if (slugifyPlace(name) === ALL_URL_SLUG) return "That name can't be added.";
  return null;
}
