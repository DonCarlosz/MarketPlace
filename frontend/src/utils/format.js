export const formatPrice = (price, priceType = 'fixed') => {
  const hasValue = price !== '' && price !== null && price !== undefined;
  const parsed = hasValue ? Number(price) : NaN;
  if (priceType === 'free' || (Number.isFinite(parsed) && parsed === 0)) {
    return 'Free';
  }

  const numPrice = Number.isFinite(parsed) ? parsed : 0;
  const formattedNum = `₦${numPrice.toLocaleString()}`;

  switch (priceType) {
    case 'hourly':
      return `${formattedNum} / hr`;
    case 'starting-at':
      return `From ${formattedNum}`;
    case 'negotiable':
      return formattedNum;
    default:
      return formattedNum;
  }
};
