// "₦1,250,000" style price text for push notifications
export const formatNairaPlain = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 'Free';
  return `₦${Math.round(n).toLocaleString('en-NG')}`;
};
