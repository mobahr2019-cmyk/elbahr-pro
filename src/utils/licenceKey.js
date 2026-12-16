// Public half of the licence signing key pair (ECDSA P-256).
// Safe to ship: it verifies licences, it cannot create them. The private half lives
// only in the owner's vault and in the owner tool, never in this repo or this build.
// Rotating the key pair invalidates every token signed with the old one.
export const LICENCE_PUBLIC_KEY_JWK = {
  kty: 'EC',
  crv: 'P-256',
  x: 'YJIAB0TqqUNvbuff_HU85QyW4529FR7XPCgHJgz6Qms',
  y: 'Q1M_0sw0g-GBcgy6xXGb9ZjMkUnYQJPblFR3OBbYi9U'
};

export const LICENCE_TOKEN_VERSION = 'v1';
