import { useEffect, useState } from 'react';
import { getSafetyLang, setSafetyLang, SAFETY_LANG_EVENT, SAFETY_LANG_KEY } from '../utils/safetyCopy';

// Shared EN / Pidgin preference for safety copy; every mounted toggle stays in sync
export default function useSafetyLang() {
  const [lang, setLang] = useState(getSafetyLang);
  useEffect(() => {
    const onChange = (e) => setLang(e.detail === 'pcm' ? 'pcm' : 'en');
    const onStorage = (e) => {
      if (e.key === SAFETY_LANG_KEY) setLang(getSafetyLang());
    };
    window.addEventListener(SAFETY_LANG_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SAFETY_LANG_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return [lang, (next) => setLang(setSafetyLang(next))];
}
