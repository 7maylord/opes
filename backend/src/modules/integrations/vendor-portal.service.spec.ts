import { maskPayoutAddress } from './vendor-portal.service';

describe('maskPayoutAddress', () => {
  it('keeps only the prefix and suffix of an EVM destination', () => {
    const address = '0x4000000000000000000000000000000000000004';

    const masked = maskPayoutAddress(address);

    expect(masked).toBe('0x4000…0004');
    expect(masked).not.toContain(address);
    expect(masked).not.toContain('0000000000000000000000000000');
  });

  it('does not reveal short values', () => {
    expect(maskPayoutAddress('0x1234')).toBe('…');
  });
});
