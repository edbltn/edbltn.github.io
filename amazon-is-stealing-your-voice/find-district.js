// Find a New York City Council district from a typed address, entirely in this browser: nothing is sent anywhere.
// districts.json is built from the city's public AddressPoint and City Council Districts files (tools in the deploy folder).
(function (root) {
  const BORO = { MANHATTAN: 1, 'NEW YORK': 1, NYC: 1, BRONX: 2, 'THE BRONX': 2, BROOKLYN: 3, QUEENS: 4, 'STATEN ISLAND': 5 };
  const WORD = { AVENUE: 'AVE', AV: 'AVE', STREET: 'ST', STR: 'ST', SAINT: 'ST', ROAD: 'RD', BOULEVARD: 'BLVD', PLACE: 'PL', DRIVE: 'DR', COURT: 'CT',
    LANE: 'LN', TERRACE: 'TER', TERR: 'TER', PARKWAY: 'PKWY', PKY: 'PKWY', HIGHWAY: 'HWY', SQUARE: 'SQ', PLAZA: 'PLZ', CIRCLE: 'CIR', CRESCENT: 'CRES', EXPRESSWAY: 'EXPY',
    TURNPIKE: 'TPKE', CONCOURSE: 'CONC', EXTENSION: 'EXT', VILLAGE: 'VLG', HEIGHTS: 'HTS', EAST: 'E', WEST: 'W', NORTH: 'N', SOUTH: 'S',
    JUNIOR: 'JR', BEACH: 'BCH', GREEN: 'GRN', BL: 'BLVD', BLV: 'BLVD', EXPWY: 'EXPY', CRCL: 'CIR', GARDENS: 'GDNS', ESTATE: 'EST', DOCTOR: 'DR', MOUNT: 'MT', FORT: 'FT', ALLEY: 'ALY', BRIDGE: 'BRG', POINT: 'PT', FIRST: '1', SECOND: '2', THIRD: '3', FOURTH: '4', FIFTH: '5', SIXTH: '6', SEVENTH: '7',
    EIGHTH: '8', NINTH: '9', TENTH: '10', ELEVENTH: '11', TWELFTH: '12' };
  const ALIAS = { '6 AVE': 'AVE OF THE AMERICAS', 'AVE OF AMERICAS': 'AVE OF THE AMERICAS', 'ADAM C POWELL BLVD': 'ADAM CLAYTON POWELL JR BLVD',
    'ADAM CLAYTON POWELL BLVD': 'ADAM CLAYTON POWELL JR BLVD', 'GRAND CONC BLVD': 'GRAND CONC', CONC: 'GRAND CONC', 'MARTIN LUTHER KING JR BLVD': 'DR M L KING JR BLVD',
    'MARTIN LUTHER KING BLVD': 'DR M L KING JR BLVD', 'LENOX AVE': 'MALCOLM X BLVD', 'MALCOLM X BLVD': 'LENOX AVE' };

  function street(s) {
    let w = s.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’.]/g, '').replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    w = w.map((x) => (WORD[x] || x.replace(/^(\d+)(ST|ND|RD|TH)$/, '$1')));
    return w.join(' ').replace(/\bMC (?=[A-Z]{3})/g, 'MC').replace(/\bLA GUARDIA\b/g, 'LAGUARDIA');
  }
  // "37-21" and "3721" are the same Queens house.
  function house(s) { const m = /^(\d+)(?:-(\d+))?/.exec(s); return m ? Number(m[1] + (m[2] || '')) : null; }

  function parse(text) {
    let t = ' ' + text.toUpperCase().replace(/\s+/g, ' ').trim() + ' ', boro = null, zip = null;
    const z = /\b(1[01]\d{3})(?:-\d{4})?\s*(?:,?\s*(?:USA|UNITED STATES))?\s*$/.exec(t);
    if (z && z.index > 1) { zip = z[1]; t = t.slice(0, z.index) + ' '; }
    t = t.replace(/[,\s]+(?:USA|UNITED STATES)\s*$/, ' ').replace(/[,\s]+(?:N\.?Y\.?|NEW YORK)\s*$/, (m, i) => (/,\s*NEW YORK\s*$/.test(m) || /NEW YORK/.test(m) ? ' ,NEW YORK ' : ' '));
    const b = /[,\s]+(STATEN ISLAND|THE BRONX|BRONX|BROOKLYN|QUEENS|MANHATTAN|NEW YORK|NYC)(?:\s*,\s*NEW YORK)?\s*$/.exec(t);
    if (b) { boro = BORO[b[1]]; t = t.slice(0, b.index) + ' '; }
    const m = /^\s*(\d+(?:-\d+)?)(?:\s*-?\s*[A-Z](?=\s))?(?:\s+1\/2)?\s+(.+)$/.exec(t);
    if (!m) return null;
    const raw = m[1];
    // "123 A St" has a street named A St only if the letter is followed by a street word; "12 E 4 St" keeps its E.
    const full = /^\s*\d+(?:-\d+)?\s+(.+)$/.exec(t);
    const cut = (s) => s.split(',')[0].replace(/\s(?:#|APT|APARTMENT|UNIT|SUITE|STE|FLOOR|FL|RM|ROOM|PH|PENTHOUSE)\b.*$/, '').replace(/\s#.*$/, '');
    const names = [...new Set([full && full[1], m[2]].filter(Boolean).map((s) => street(cut(s))))];
    return { house: house(raw), names, boro, zip };
  }

  // runs: [first, last, district, first, last, district, ...] for one side of one street, sorted by house number
  function inRuns(runs, n) { for (let i = 0; i < runs.length; i += 3) if (n >= runs[i] && n <= runs[i + 1]) return runs[i + 2]; return null; }

  function find(data, text) {
    const p = parse(text);
    if (!p || !p.house) return { matches: [] };
    const zipBoros = p.zip ? (data.zips[p.zip] || []) : null;
    const boros = zipBoros && zipBoros.length ? zipBoros : p.boro ? [p.boro] : [1, 2, 3, 4, 5];
    const matches = [];
    for (const b of boros) {
      for (const name of p.names) {
        const entry = data.streets[b][name] || data.streets[b][ALIAS[name]];
        if (!entry) continue;
        const d = inRuns(entry[p.house % 2], p.house);
        if (d) { matches.push({ boro: b, district: d }); break; }
      }
    }
    return { matches };
  }
  const api = { find, parse, street, house };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FindDistrict = api;
})(typeof self !== 'undefined' ? self : this);
