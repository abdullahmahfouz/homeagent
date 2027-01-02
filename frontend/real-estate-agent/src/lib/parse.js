// Parsing & formatting helpers used across components.

export const pad2 = (n) => String(n).padStart(2, '0');

export const formatPrice = (n) => {
  if (!n) return "—";
  if (n >= 1_000_000) {
    const v = n / 1_000_000;
    return `$${(v >= 10 ? v.toFixed(1) : v.toFixed(2)).replace(/\.?0+$/, '')}M`;
  }
  if (n >= 1_000) return `$${Math.round(n / 1000)}K`;
  return `$${n.toLocaleString()}`;
};

// "1,500" or "" when the size is unknown. The backend sends an int or null, but
// the model's own copy of a listing, and chats saved before that was true, can
// hold "1500" or "1500-2000". Ranges show their low end, as the backend does.
export const formatSqft = (v) => {
  const n = Math.floor(parseFloat(String(v ?? '').replace(/,/g, '')));
  return n > 0 ? n.toLocaleString('en-US') : '';
};

// Extract the agent's tagged blocks (<<<LISTINGS>>>, <<<FOLLOWUPS>>>, <<<MORTGAGE>>>)
// and return the cleaned prose alongside the parsed structures.
export function parseAgentResponse(text) {
  let listings = null;
  let followups = [];
  let mortgage = null;

  const m1 = text.match(/<<<LISTINGS:(\[[\s\S]*?\])>>>/);
  if (m1) { try { listings = JSON.parse(m1[1]); } catch { /* malformed: fall back to the tool results */ } }
  const m2 = text.match(/<<<FOLLOWUPS:(\[[\s\S]*?\])>>>/);
  if (m2) { try { followups = JSON.parse(m2[1]); } catch { /* malformed: show no chips */ } }
  // Dedupe followups (model occasionally repeats the same suggestion)
  if (Array.isArray(followups) && followups.length) {
    followups = Array.from(new Set(followups.map(f => String(f).trim()))).filter(Boolean);
  }
  const m3 = text.match(/<<<MORTGAGE:(\{[\s\S]*?\})>>>/);
  if (m3) { try { mortgage = JSON.parse(m3[1]); } catch { /* malformed: the prose has the figures */ } }

  let clean = text
    .replace(/<<<LISTINGS:[\s\S]*?>>>/g, '')
    .replace(/<<<FOLLOWUPS:[\s\S]*?>>>/g, '')
    .replace(/<<<MORTGAGE:[\s\S]*?>>>/g, '')
    .trim();

  // While streaming, hide any unclosed `<<<...` block until its `>>>` arrives.
  const open = clean.indexOf('<<<');
  if (open !== -1) clean = clean.slice(0, open).trim();

  // Strip bullet lines from prose that duplicate followup chips (model sometimes
  // emits the same suggestion in both places, e.g. "* Tell me about ..." + chip).
  if (followups.length > 0) {
    const followupSet = new Set(followups.map(f => f.toLowerCase().replace(/[?.!\s]+$/, '')));
    clean = clean
      .split('\n')
      .filter(line => {
        const m = line.trim().match(/^[*\-•]\s+(.+)/);
        if (!m) return true;
        const item = m[1].toLowerCase().replace(/[?.!\s]+$/, '');
        return !followupSet.has(item);
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  return { clean, listings, followups, mortgage };
}

// What the model adds to a listing. Everything else comes from the search.
const MODEL_FIELDS = ['score', 'why', 'walkScore', 'transitScore', 'commute', 'schools'];

// Combine the model's picks with the search results they refer to, by id.
// The search is the source of truth for facts such as price and address. Homes
// the model left out stay on screen, after the ones it ranked.
export function mergeListingData(parsed, tool) {
  const byId = new Map((tool || []).map(t => [String(t.id), t]));
  const merged = [];
  for (const l of Array.isArray(parsed) ? parsed : []) {
    const t = byId.get(String(l?.id));
    if (t) {
      byId.delete(String(l.id));
      const added = MODEL_FIELDS.filter(k => l[k] != null).map(k => [k, l[k]]);
      merged.push({ ...t, ...Object.fromEntries(added) });
    } else if (l?.price && !merged.some(m => String(m.id) === String(l.id))) {
      // Chats saved before the model stopped repeating the facts hold complete
      // listings. Without a price there is nothing to draw a card from.
      merged.push(l);
    }
  }
  return [...merged, ...byId.values()];
}
