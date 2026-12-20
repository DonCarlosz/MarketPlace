// G20: safety copy in English and Nigerian Pidgin. Plain, respectful Pidgin that people
// actually use; no caricature. Preference lives in localStorage under obuy_safety_lang.

export const SAFETY_LANG_KEY = 'obuy_safety_lang';
export const SAFETY_LANG_EVENT = 'obuy:safety-lang';
export const SAFETY_LANGS = ['en', 'pcm'];

const COPY = {
  en: {
    toggleLabel: 'Safety tips language',
    bannerBadge: 'Zero-Liability & Safe Meetup Policy',
    bannerBadgeShort: 'Safe Meetups',
    bannerLong:
      '• All oBuy deals are peer-to-peer. Meet in open public spaces (plazas, malls, bank forecourts, police stations). • Never transfer money before inspecting items or confirming service scope in person.',
    bannerShort: 'Meet in public. Inspect before paying.',
    bandTitle: 'Inspect before you pay',
    bandLink: 'Safety tips',
    bandGoods: 'Check the item in person, or use a vetted oBuy delivery agent, before sending any money.',
    bandService: 'Agree the scope and price in chat, then pay only when you are satisfied with the work.',
    tipsTitle: 'Safety tips',
    tipsDescription: 'Simple rules for every oBuy meetup',
    tipPlace: 'Meet in a busy, well-lit public place, like a mall or bank plaza.',
    tipInspectGoods: 'Inspect and test the item thoroughly before sending any money.',
    tipInspectService: 'Agree the scope of work and check it is done well before sending any money.',
    tipFeesGoods: 'Never pay transport fees, commitment fees or deposits before seeing the item.',
    tipFeesService: 'Never pay transport fees, commitment fees or deposits before meeting the provider.',
    tipBank: 'Verify bank transfers inside your own banking app. Never trust SMS alerts or screenshots alone.',
    gotIt: 'Got it',
    chatHigh: 'Stay safe: never pay transport fees or send money before inspecting in person. Keep deals in oBuy chat.',
    chatPayment: 'Only pay after you have seen and checked the item in person. Never send money to an account before meeting.',
    chatOffplatform:
      'Heads up: moving to WhatsApp or phone calls takes the deal off oBuy, where we cannot help if something goes wrong. Keep deals in oBuy chat.',
    chatSenderNote: 'A safety tip is shown with this message. Keep payments and contact details in oBuy chat.',
    meetupCardNote: 'Inspect item in person before making payment. Never wire funds upfront.',
    chatRuleLabel: 'Safety rule:',
    chatRule: 'Inspect the item in person at a busy public spot before paying. Never wire advance transport or commitment fees.',
  },
  pcm: {
    toggleLabel: 'Language for safety tips',
    bannerBadge: 'Safe meetup rule',
    bannerBadgeShort: 'Meet safe',
    bannerLong:
      '• For oBuy, na you and the other person go do the deal directly. Meet for open public place (plaza, mall, bank front, police station). • No send money until you don see the item or agree the work face to face.',
    bannerShort: 'Meet for public place. Check am before you pay.',
    bandTitle: 'Check am before you pay',
    bandLink: 'Safety tips',
    bandGoods: 'Check the item face to face, or use vetted oBuy delivery agent, before you send any money.',
    bandService: 'Agree the work and the price for chat, then pay only when the work make you happy.',
    tipsTitle: 'How to stay safe',
    tipsDescription: 'Simple rules for every oBuy meetup',
    tipPlace: 'Meet for busy public place wey get light, like mall or bank plaza.',
    tipInspectGoods: 'Check the item well and test am before you send any money.',
    tipInspectService: 'Agree wetin dem go do and check say the work correct before you send any money.',
    tipFeesGoods: 'No pay transport money, commitment fee or deposit before you see the item with your eyes.',
    tipFeesService: 'No pay transport money, commitment fee or deposit before you meet the person face to face.',
    tipBank: 'Check your bank app yourself to confirm the transfer. No rely on SMS alert or screenshot alone.',
    gotIt: 'I don understand',
    chatHigh: 'Shine your eye: no pay transport money or send any money before you check the item face to face. Keep the deal for oBuy chat.',
    chatPayment: 'Pay only after you don see and check the item face to face. No send money enter any account before una meet.',
    chatOffplatform:
      'Take note: if una move go WhatsApp or phone call, the deal don comot from oBuy and we no fit help if wahala happen. Keep the deal for oBuy chat.',
    chatSenderNote: 'Dem go show safety tip with this message. Keep payment and contact matter inside oBuy chat.',
    meetupCardNote: 'Check the item face to face before you pay. No send money first.',
    chatRuleLabel: 'Safety rule:',
    chatRule: 'Check the item face to face for busy public place before you pay. No ever send transport money or commitment fee first.',
  },
};

export const normalizeSafetyLang = (value) => (value === 'pcm' ? 'pcm' : 'en');

export const getSafetyLang = () => {
  try {
    return normalizeSafetyLang(localStorage.getItem(SAFETY_LANG_KEY));
  } catch {
    return 'en';
  }
};

export const setSafetyLang = (lang) => {
  const next = normalizeSafetyLang(lang);
  try {
    localStorage.setItem(SAFETY_LANG_KEY, next);
  } catch {
    // Private mode: keep it for this page view only
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SAFETY_LANG_EVENT, { detail: next }));
  return next;
};

export const safetyCopy = (lang) => COPY[normalizeSafetyLang(lang)];

export const safetyTipsFor = (lang, mode) => {
  const c = safetyCopy(lang);
  const service = mode === 'service';
  return [
    c.tipPlace,
    service ? c.tipInspectService : c.tipInspectGoods,
    service ? c.tipFeesService : c.tipFeesGoods,
    c.tipBank,
  ];
};

// Map a server safety flag (English text + reasons) to the right copy in the chosen language
export const chatFlagKind = (flag) => {
  if (!flag) return null;
  const en = COPY.en;
  if (flag.message === en.chatHigh) return 'high';
  if (flag.message === en.chatPayment) return 'payment';
  if (flag.message === en.chatOffplatform) return 'offplatform';
  const reasons = new Set(flag.reasons || []);
  const moneyAsk = reasons.has('advance_payment') || reasons.has('payment_pressure');
  if (flag.level === 'high' && (moneyAsk || reasons.has('bank_details'))) return 'high';
  if (reasons.has('bank_details')) return 'payment';
  if (moneyAsk) return 'high';
  return 'offplatform';
};

export const chatFlagText = (flag, lang) => {
  const c = safetyCopy(lang);
  const kind = chatFlagKind(flag);
  if (kind === 'payment') return c.chatPayment;
  if (kind === 'offplatform') return c.chatOffplatform;
  return c.chatHigh;
};
