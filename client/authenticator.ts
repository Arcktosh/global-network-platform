// Labels are displayed by the authenticator. A literal colon separates issuer and account.
export function authenticatorLabels(brand: string, email: string) {
  const label = (text: string) => text.replace(/[:\s\u0000-\u001f\u007f]+/g, ' ').trim();
  return { issuer: label(brand) || 'Global Network', account: label(email) };
}

// Use the server's 160-bit Base32 seed and the same parameters as checkTotp.
// This string is only input to the local QR encoder. Never navigate to it or log it.
export function authenticatorUri(issuer: string, account: string, secret: string) {
  if (!/^[A-Z2-7]{32}$/.test(secret) || !issuer || !account) throw new Error('Invalid setup details');
  const provider = encodeURIComponent(issuer);
  return `otpauth://totp/${provider}:${encodeURIComponent(account)}?secret=${secret}&issuer=${provider}&algorithm=SHA1&digits=6&period=30`;
}

export interface AuthenticatorFlow {
  issuer: string;
  account: string;
  recovery: boolean;
  t: (text: string) => string;
  begin: (password: string) => Promise<string>;
  finish: (code: string) => Promise<void>;
}
