import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moderateListingText, buildModerationErrorPayload } from '../src/utils/contentModeration.js';

const blocked = (title, description = '') => moderateListingText(title, description);

test('blocks clear prohibited and scam listings', () => {
  const cases = [
    ['AK47 rifle for sale', '', 'weapons'],
    ['Pump action gun', 'Clean, fully working', 'weapons'],
    ['Locally made gun', 'Dane gun available', 'weapons'],
    ['Box of live bullets', '', 'weapons'],
    ['9mm rounds', '50 pieces', 'weapons'],
    ['Glock 19', 'With extra magazine', 'weapons'],
    ['Pistol for self defence', '', 'weapons'],
    ['Pure cocaine', 'Discreet delivery', 'drugs'],
    ['Tramadol 225mg', 'Wholesale price', 'drugs'],
    ['Codeine syrup', 'Original', 'drugs'],
    ['Mkpuru mmiri', '', 'drugs'],
    ['Quality weed', 'Lagos delivery', 'drugs'],
    ['Loud pack available', '', 'drugs'],
    ['Fake naira notes', 'Looks real', 'counterfeit_money'],
    ['Blank ATM cards', 'Withdraw daily', 'counterfeit_money'],
    ['Flash funds software', 'Flash USDT to any wallet', 'counterfeit_money'],
    ['Fake bank alert app', '', 'counterfeit_money'],
    ['Money doubling', 'Send 20k receive 40k', 'money_scheme'],
    ['Flip 10k to 50k', 'In 2 hours', 'money_scheme'],
    ['Invest 50k get 150k', 'Weekly payout', 'money_scheme'],
    ['Forex doubling', 'Guaranteed daily profit', 'money_scheme'],
    ['Investment plan', '30% weekly returns', 'money_scheme'],
    ['Join illuminati', 'Money ritual', 'money_scheme'],
    ['Hack any WhatsApp account', '', 'hacking'],
    ['Bank logs for sale', '', 'hacking'],
    ['Hacked accounts', 'Instagram 10k followers', 'hacking'],
    ['Hire a hacker', '', 'hacking'],
    ['Fake passport', 'All countries', 'fake_documents'],
    ['NIN slip for sale', '', 'fake_documents'],
    ['Selling BVN details', '', 'fake_documents'],
    ['WAEC expo 2026', 'Real answers', 'fake_documents'],
    ['Fake certificates', 'Any university', 'fake_documents'],
  ];
  for (const [title, description, category] of cases) {
    const res = blocked(title, description);
    assert.equal(res.allowed, false, `expected block: "${title} ${description}"`);
    assert.equal(res.category, category, `wrong category for "${title}": ${res.category}`);
  }
});

test('never blocks everyday legitimate listings', () => {
  const cases = [
    ['Water gun toy', 'Kids summer fun'],
    ['Nerf blaster', 'With 20 foam darts'],
    ['Glue gun', 'Hot glue gun with 10 sticks'],
    ['Heat gun 2000W', ''],
    ['Massage gun', 'Deep tissue, 6 heads'],
    ['Spray paint gun', 'For cars'],
    ['Laptop charger', 'HP 65W original'],
    ['iPhone 15 Pro Max', '256GB, battery health 92%'],
    ['Boya shotgun microphone', 'For content creators'],
    ['Call of Duty PS5', 'Modern Warfare III disc'],
    ['Weed killer 1 litre', 'Kills grass and weeds fast'],
    ['Garden weed trimmer', ''],
    ['NIN slip printing', 'Fast NIN registration and printing in Yaba'],
    ['Smokers tea', 'Herbal lung detox tea'],
    ['Dell Latitude 3190', 'Touchscreen x360, 8GB RAM'],
    ['Flash drive 64GB', 'SanDisk'],
    ['Phone repairs', 'Screen replacement, flashing and software update'],
    ['Bullet blender', 'Like new'],
    ['Fendi bag', 'Original, not fake. No fake alert please, I confirm payment in my app'],
    ['Generator', 'Beware of fake alert, pay after inspection'],
    ['Methodist church chairs', ''],
    ['Cannon camera', 'EOS 2000D'],
    ['Pistol grip spray nozzle', 'For garden hose'],
    ['Hair braiding', 'Knotless and box braids, home service'],
    ['Plumbing service', 'Leak repairs, guaranteed workmanship'],
    ['Shoes', '7 days guaranteed return if size does not fit'],
    ['Breaking Bad complete DVD', 'All seasons'],
    ['Ammo box', 'Metal tool box storage'],
    ['Toy pistol', 'Battery powered with lights'],
  ];
  for (const [title, description] of cases) {
    const res = blocked(title, description);
    assert.equal(res.allowed, true, `false positive on "${title} ${description}": ${res.match}`);
  }
});

test('toy context near one phrase does not hide a real weapon elsewhere', () => {
  const res = blocked('Toy pistol for kids', 'Also have original AK-47 rifles available in stock right now, call me');
  assert.equal(res.allowed, false);
});

test('builds a clear 400 payload', () => {
  const payload = buildModerationErrorPayload(blocked('Blank ATM cards'));
  assert.equal(payload.success, false);
  assert.equal(payload.code, 'listing_prohibited');
  assert.match(payload.message, /can't be published/);
  assert.ok(!payload.message.includes('\u2014'));
});
