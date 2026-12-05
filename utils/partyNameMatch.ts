const norm = (value: string) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function distance(a: string, b: string) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
    }
  }
  return rows[a.length][b.length];
}

function tokenMatchesPart(token: string, part: string) {
  if (part.startsWith(token)) return true;
  if (token.length < 3 || part.length < 3) return false;
  if (part.includes(token) || token.includes(part) || token.startsWith(part)) return true;
  const limit = Math.min(token.length, part.length) >= 5 ? 2 : 1;
  return distance(token, part) <= limit;
}

/** Party search. "firoz ahmend" still finds "FIROZ AHMED". A one-letter initial does not match every name. */
export function partyNameMatches(query: string, name: string) {
  const q = norm(query);
  const n = norm(name);
  if (!q) return true;
  if (n.includes(q)) return true;
  const qTokens = q.split(' ').filter(Boolean);
  const nTokens = n.split(' ').filter(Boolean);
  const initials = nTokens.filter(part => part.length === 1).join('');
  if (initials.length >= 2 && initials.startsWith(q.replace(/ /g, ''))) return true;
  return qTokens.every(token => nTokens.some(part => tokenMatchesPart(token, part)));
}
