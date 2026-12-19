// Chat anti-scam scoring for Nigerian marketplace patterns.
// Non-blocking: the message is always delivered. A warning is attached so both sides see a calm
// safety banner. Weights are tuned to avoid flagging ordinary haggling, prices or meetup talk.

const NEW_ACCOUNT_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const PHONE_RE = /(?:^|[^\d])((?:\+?234[\s.-]?|0)[789][01]\d(?:[\s.-]?\d){7})(?!\d)/;
const TEN_DIGIT_RE = /(?:^|[^\d+])(\d(?:[\s-]?\d){9})(?![\s-]?\d)/;
const BANK_CONTEXT_RE =
  /\b(acct|account|acc(?:ount)?\s*(?:no|number|num)|a\/c|bank|opay|palm\s?pay|moniepoint|kuda|gtb|gt\s?bank|guaranty|access|zenith|uba|first\s?bank|fcmb|fidelity|sterling|wema|union\s?bank|stanbic|ecobank|polaris|keystone|providus|transfer|pay\s+(?:in)?to|send\s+(?:it\s+)?to)\b/i;
const LINK_RE = /\b(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|whatsapp\.com|t\.me|telegram\.me)\b/i;
const OFFPLATFORM_RE =
  /\b(?:(?:chat|message|text|reach|add|contact)\s+me\s+(?:on|via|through)\s+(?:whatsapp|telegram|wa|ig|instagram)|my\s+(?:whatsapp|telegram)\s*(?:number|line|is|:)|let'?s\s+(?:move|continue|talk)\s+(?:to|on)\s+(?:whatsapp|telegram)|whatsapp\s+only|take\s+this\s+offline)\b/i;
const ADVANCE_FEE_RE =
  /\b(?:(?:send|pay|transfer|drop)\s+(?:me\s+|us\s+)?(?:the\s+|for\s+(?:the\s+)?)?(?:transport|delivery|waybill|logistics|commitment|registration|clearance|customs|insurance)\s*(?:fee|fare|money|charge|cost)?s?|(?:transport|delivery|waybill|logistics)\s+(?:fee|fare|money|charge)s?\s+(?:first|before|upfront|in\s+advance)|commitment\s+fee|pay\s+(?:half\s+|part\s+)?(?:first|upfront|in\s+advance|before\s+(?:you\s+see|seeing|inspection|inspecting|meeting|we\s+meet|delivery|i\s+(?:send|dispatch|deliver)))|send\s+(?:the\s+)?money\s+(?:first|before)|deposit\s+(?:first|before))\b/i;
const PAYMENT_PRESSURE_RE =
  /\b(?:confirm\s+(?:the\s+|my\s+|your\s+)?(?:alert|credit|payment)|check\s+your\s+(?:bank\s+)?(?:app|alert|account|balance)|(?:i\s+have|i'?ve|i)\s+(?:already\s+)?(?:sent|paid|transferred)[^.!?\n]{0,40}\b(?:release|send\s+the|dispatch|bring\s+the)|release\s+the\s+(?:item|goods|phone|car|product)|credited\s+your\s+account|(?:payment|transfer)\s+(?:has\s+been\s+)?(?:sent|made)[^.!?\n]{0,30}\b(?:release|confirm))\b/i;

const WEIGHTS = {
  advance_payment: 4,
  payment_pressure: 4,
  bank_details: 3,
  offplatform_link: 3,
  offplatform_request: 2,
  phone_number: 2,
  digits_without_context: 1,
};

const MESSAGES = {
  high: 'Stay safe: never pay transport fees or send money before inspecting in person. Keep deals in oBuy chat.',
  payment:
    'Only pay after you have seen and checked the item in person. Never send money to an account before meeting.',
  offplatform:
    'Heads up: moving to WhatsApp or phone calls takes the deal off oBuy, where we cannot help if something goes wrong. Keep deals in oBuy chat.',
};

export const isNewAccount = (createdAt, now = new Date()) => {
  if (!createdAt) return false;
  const t = new Date(createdAt).getTime();
  return Number.isFinite(t) && now.getTime() - t < NEW_ACCOUNT_DAYS * DAY_MS;
};

/**
 * Score one chat message.
 * @returns {{level:'caution'|'high', reasons:string[], message:string, score:number}|null}
 */
export function scoreChatMessage(text, { senderCreatedAt = null, now = new Date() } = {}) {
  if (typeof text !== 'string') return null;
  const content = text.slice(0, 2000);
  if (content.trim().length < 6) return null;

  const reasons = new Set();

  // A buyer offering to pay ("I can pay half first") is not a scam ask aimed at them,
  // but stop stripping at clause boundaries so a trailing demand ("..., just send deposit") is still caught.
  const asks = content.replace(
    /\b(?:i|we)\s*(?:can|will|'ll|would|could|fit)\s+(?:also\s+)?pay\b(?:(?!(?:[,;.!?\n]|\b(?:and|but|then|just|so|please|pls|kindly)\b)).)*/gi,
    ' '
  );
  if (ADVANCE_FEE_RE.test(asks)) reasons.add('advance_payment');
  if (PAYMENT_PRESSURE_RE.test(content)) reasons.add('payment_pressure');
  if (LINK_RE.test(content)) reasons.add('offplatform_link');
  if (OFFPLATFORM_RE.test(content)) reasons.add('offplatform_request');

  const phoneHit = PHONE_RE.test(content);
  if (phoneHit) reasons.add('phone_number');

  // NUBAN: exactly 10 digits. Only a strong signal next to bank or transfer words.
  const stripped = phoneHit ? content.replace(new RegExp(PHONE_RE.source, 'g'), ' ') : content;
  const ten = TEN_DIGIT_RE.exec(stripped);
  if (ten) {
    const digits = ten[1].replace(/\D/g, '');
    if (digits.length === 10) {
      reasons.add(BANK_CONTEXT_RE.test(content) ? 'bank_details' : 'digits_without_context');
    }
  }

  if (reasons.size === 0) return null;

  let score = 0;
  for (const r of reasons) score += WEIGHTS[r] || 0;
  // Brand-new accounts carry more weight when they push money or contact details
  const fresh = isNewAccount(senderCreatedAt, now);
  if (fresh && score >= 2) score += 1;

  const level = score >= 4 ? 'high' : score >= 2 ? 'caution' : null;
  if (!level) return null;

  const list = [...reasons].filter((r) => r !== 'digits_without_context');
  if (fresh) list.push('new_account');

  const moneyAsk = reasons.has('advance_payment') || reasons.has('payment_pressure');
  const message =
    level === 'high' && (moneyAsk || reasons.has('bank_details'))
      ? MESSAGES.high
      : reasons.has('bank_details')
        ? MESSAGES.payment
        : moneyAsk
          ? MESSAGES.high
          : MESSAGES.offplatform;

  return { level, reasons: list, message, score };
}

// Shape stored on the Message document and sent to clients
export const toSafetyFlag = (warning) =>
  warning ? { level: warning.level, reasons: warning.reasons, message: warning.message } : null;
