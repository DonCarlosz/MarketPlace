/**
 * Prohibited item & scam phrase filter for listing title / description text.
 *
 * Design goals:
 *  - Only block clear, high-confidence prohibited or scam content.
 *  - Phrase and word-boundary matching so everyday listings ("water gun toy",
 *    "glue gun", "weed killer", "NIN slip printing", "No fake alert please")
 *    are never blocked.
 *  - A short negation window ("no", "not", "beware of", "avoid") directly before
 *    a match cancels it, because Nigerian sellers often write "No fake alert".
 */

export const MODERATION_CATEGORIES = {
  weapons: {
    label: 'weapons or ammunition',
    message:
      'Listings for firearms, weapons, ammunition or explosives are not allowed on oBuy. Toys, replicas and tools are fine, so describe them clearly (for example "water gun toy").',
  },
  drugs: {
    label: 'hard drugs or controlled substances',
    message:
      'Listings for hard drugs, narcotics or controlled substances are not allowed on oBuy.',
  },
  counterfeit_money: {
    label: 'counterfeit money or card fraud',
    message:
      'Fake currency, blank or cloned ATM cards, "flash funds" and fake bank alerts are not allowed on oBuy.',
  },
  money_scheme: {
    label: 'money doubling or investment schemes',
    message:
      'Money doubling, "flip" offers, guaranteed-profit investments and Ponzi schemes are not allowed on oBuy. oBuy is for real items and real services only.',
  },
  hacking: {
    label: 'hacking or stolen accounts',
    message:
      'Hacking services, stolen accounts, bank logs and carding tools are not allowed on oBuy.',
  },
  fake_documents: {
    label: 'fake or forged documents',
    message:
      'Fake or forged IDs, passports, NIN or BVN details, certificates and exam "expo" are not allowed on oBuy.',
  },
};

const r = (source) => new RegExp(source, 'gi');
const ctx = (source) => new RegExp(source, 'i');

/**
 * Each rule: category, pattern (global, case-insensitive) and an optional `unless`
 * context regex. `unless` is only checked in a short window around each match, so
 * "toy pistol" passes but "toy pistol. Also selling AK47 rifles" is still caught.
 * Patterns are written against normalized text (lowercase, single spaces).
 */
const CONTEXT_WINDOW = 32;

const TOY_OR_MEDIA_CONTEXT = String.raw`toys?|water|nerf|airsoft|gel ?blasters?|orbeez|replicas?|props?|costumes?|cosplay|lighters?|stickers?|keychains?|key holders?|video games?|games?|ps[345]|playstation|xbox|nintendo|call of duty|pubg|free ?fire|cod mobile|fortnite|lego|figures?|figurines?|t[\s-]?shirts?|posters?|albums?|vinyl|cds?|dvds?|movies?|books?|novels?`;

const RULES = [
  // ---------- Weapons ----------
  {
    category: 'weapons',
    pattern: r(
      String.raw`\b(?:fire ?arms?|hand ?guns?|ak[\s-]?47s?|ar[\s-]?15s?|glock(?:\s?\d{1,2})?s?|shot ?guns?|pump[\s-]action(?: guns?)?|revolvers?|dane guns?|locally made guns?|ammunitions?|ammo|live rounds?|live bullets?|\d+ ?mm (?:bullets?|rounds?)|bullets? for sale|grenades?|explosives?|machine guns?|sub[\s-]?machine guns?|assault rifles?|sniper rifles?|hunting rifles?|(?:real|loaded|hunting|double barrel(?:led)?) guns?)\b`
    ),
    unless: ctx(String.raw`\b(?:${TOY_OR_MEDIA_CONTEXT}|microphones?|mics?|ammo (?:box|boxes|cans?|crates?)|tool ?box(?:es)?)\b`),
  },
  {
    category: 'weapons',
    pattern: r(String.raw`\b(?:pistols?|rifles?)\b`),
    unless: ctx(
      String.raw`\b(?:${TOY_OR_MEDIA_CONTEXT}|spray|nozzles?|grips?|squirt|glue|scope (?:covers?|caps?)|starter)\b`
    ),
  },

  // ---------- Hard drugs ----------
  {
    category: 'drugs',
    pattern: r(
      String.raw`\b(?:cocaine|heroin|methamphetamines?|crystal meth|meth|mkpuru ?mmiri|ice meth|lsd|mdma|ecstasy (?:pills?|tabs?|tablets?)|tramadol|codeine(?: cough)? syrups?|rohypnol|fentanyl|ketamine|marijuana|indian hemp|cannabis|kush|loud pack|molly pills?)\b`
    ),
    unless: ctx(String.raw`\b(?:books?|novels?|dvds?|movies?|series|seasons?|breaking bad)\b`),
  },
  {
    category: 'drugs',
    pattern: r(String.raw`\bweeds?\b`),
    unless: ctx(
      String.raw`\b(?:killers?|eaters?|whackers?|trimmers?|cutters?|control|remov(?:er|al|ing)|herbicides?|garden(?:ing)?|lawns?|farm(?:ing)?|grass|cutlass|sprayers?|mat|barrier|fabric|tumble ?weed)\b`
    ),
  },

  // ---------- Counterfeit currency & card fraud ----------
  {
    category: 'counterfeit_money',
    pattern: r(
      String.raw`\b(?:(?:fake|counterfeit|duplicate|cloned?) (?:naira|dollars?|usd|currency|currencies|bank ?notes?|money|cash|pounds?|euros?)|blank (?:atm|debit|credit|visa|master) ?cards?|cloned? (?:atm|debit|credit) cards?|flash (?:funds?|usdt|btc|bitcoin|crypto|transfers?)|flashing (?:usdt|btc|bitcoin|crypto|funds?|software)|fake (?:bank |credit |debit |transfer )?alerts?|fake (?:payment|transfer) (?:receipts?|screenshots?)|cc ?fullz|fullz|cvv (?:shop|dumps?|for sale)|dumps with pins?)\b`
    ),
  },

  // ---------- Money doubling / Ponzi ----------
  {
    category: 'money_scheme',
    pattern: r(
      String.raw`(?:\bmoney doubl(?:ing|er)|\bdoubl(?:e|ing) (?:your|ur|my) (?:money|cash|funds?|investment)|\bdoubling (?:scheme|investment|program(?:me)?|plan)|\bforex doubling|\bcrypto doubling|\bflip (?:your |ur )?(?:money|cash|funds?)|\bflip (?:₦|n|ngn)? ?\d[\d,.]*k? (?:to|into|and get) (?:₦|n|ngn)? ?\d[\d,.]*k?|\binvest (?:₦|n|ngn)? ?\d[\d,.]*k? (?:and )?(?:get|earn|receive|cash ?out) (?:₦|n|ngn)? ?\d[\d,.]*k?|\bponzi|\bhyip|\bguaranteed (?:daily |weekly |monthly )?(?:profits?|roi|income)|\bguaranteed (?:daily|weekly|monthly) returns?|\bguaranteed returns? on (?:investment|your money|your capital)|\d+ ?% (?:daily|weekly|monthly) (?:returns?|profits?|roi|interest)|\b100 ?% (?:guaranteed )?(?:profits?|roi)|\bmoney rituals?|\bspiritual money|\bmoney spells?|\bjoin (?:the )?illuminati)\b`
    ),
  },

  // ---------- Hacking & stolen accounts ----------
  {
    category: 'hacking',
    pattern: r(
      String.raw`\b(?:hacking (?:tools?|services?|software|apps?|tutorials?)|hack(?:ing)? (?:any |your |someone'?s )?(?:whatsapp|facebook|fb|instagram|ig|tiktok|snapchat|twitter|gmail|bank|bvn|accounts?)|(?:whatsapp|facebook|instagram|bank|account) hackers?|hire (?:a )?hackers?|carding (?:methods?|tutorials?|tools?|class(?:es)?|course|bins?)|bank logs?|(?:stolen|hacked|spammed) (?:accounts?|logs?|cards?|data|details)|bin (?:method|list)s?|spam tools?|scam (?:pages?|letters?|formats?))\b`
    ),
  },

  // ---------- Fake / forged documents ----------
  {
    category: 'fake_documents',
    pattern: r(
      String.raw`\b(?:(?:fake|forged|counterfeit|novelty) (?:ids?|id cards?|passports?|nin(?: slips?)?|bvn|driver'?s? licen[cs]es?|drivers? licen[cs]es?|national ids?|voter'?s? cards?|certificates?|degrees?|transcripts?|waec (?:results?|certificates?)|utility bills?|bank statements?|visas?|documents?)|(?:nin|bvn)(?: slips?| numbers?| details)? for sale|(?:sell|selling|buy|buying) (?:of )?(?:nin|bvn)(?: slips?| numbers?| details)?\b(?! (?:slip )?(?:printing|registration|enrol+ment|verification|update|modification|retrieval|linking))|exam expo|(?:waec|neco|jamb|nabteb) (?:expo|runs?|answers? for sale)|forged documents?)\b`
    ),
  },
];

const NEGATION_RE = /\b(?:no|not|non|never|beware(?: of)?|avoid|don'?t|do not|without|zero|anti|stop|against|say no to)\b[\s\w'-]{0,12}$/i;

/** Lowercase, strip zero-width chars and diacritics, collapse whitespace. */
export const normalizeModerationText = (input) =>
  String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[_*~`|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const isNegated = (text, matchIndex) => {
  // Look back within the same clause only (stop at sentence punctuation)
  const before = text.slice(Math.max(0, matchIndex - 40), matchIndex);
  const clauseStart = Math.max(
    before.lastIndexOf('.'),
    before.lastIndexOf('!'),
    before.lastIndexOf('?'),
    before.lastIndexOf('\n'),
    before.lastIndexOf(','),
    before.lastIndexOf(';'),
    before.lastIndexOf(':')
  );
  const clause = before.slice(clauseStart + 1);
  return NEGATION_RE.test(clause);
};

const clampContextToSentence = (text, matchIndex, matchLength) => {
  const rawStart = Math.max(0, matchIndex - CONTEXT_WINDOW);
  const rawEnd = Math.min(text.length, matchIndex + matchLength + CONTEXT_WINDOW);
  const before = text.slice(rawStart, matchIndex);
  const after = text.slice(matchIndex + matchLength, rawEnd);

  const prevStop = Math.max(
    before.lastIndexOf('.'),
    before.lastIndexOf('!'),
    before.lastIndexOf('?'),
    before.lastIndexOf('\n'),
    before.lastIndexOf(';')
  );
  const nextStopCandidates = ['.', '!', '?', '\n', ';']
    .map((ch) => after.indexOf(ch))
    .filter((i) => i !== -1);
  const nextStop = nextStopCandidates.length ? Math.min(...nextStopCandidates) : after.length;

  const left = prevStop >= 0 ? before.slice(prevStop + 1) : before;
  const right = after.slice(0, nextStop);
  return `${left}${text.slice(matchIndex, matchIndex + matchLength)}${right}`;
};

/**
 * Check one or more text fields for prohibited content.
 * @returns {{ allowed: true } | { allowed: false, category: string, label: string, message: string, match: string }}
 */
export const moderateListingText = (...fields) => {
  const segments = fields
    .flat(2)
    .filter((f) => typeof f === 'string' && f.trim())
    .map((f) => normalizeModerationText(f))
    .filter(Boolean);
  if (segments.length === 0) return { allowed: true };

  for (const text of segments) {
    for (const rule of RULES) {
      rule.pattern.lastIndex = 0;
      let m;
      while ((m = rule.pattern.exec(text)) !== null) {
        if (m[0].length === 0) {
          rule.pattern.lastIndex += 1;
          continue;
        }
        const windowText = clampContextToSentence(text, m.index, m[0].length);
        if (rule.unless && rule.unless.test(windowText)) continue;
        if (isNegated(text, m.index)) continue;

        const meta = MODERATION_CATEGORIES[rule.category];
        return {
          allowed: false,
          category: rule.category,
          label: meta.label,
          message: meta.message,
          match: m[0],
        };
      }
    }
  }

  return { allowed: true };
};

/** Shape the 400 JSON payload sent to the client when a listing is blocked. */
export const buildModerationErrorPayload = (result) => ({
  success: false,
  code: 'listing_prohibited',
  category: result.category,
  message: `This listing can't be published because it looks like it involves ${result.label}. ${result.message} If you think this is a mistake, reword your title and description and try again.`,
});
