import { OAuth2Client } from 'google-auth-library';

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

/** Checks a Google ID token. Tests swap in a fake; production uses Google's library. */
export interface GoogleVerifier {
  verify(credential: string): Promise<GoogleProfile>;
}

export function createGoogleVerifier(clientId: string): GoogleVerifier {
  const client = new OAuth2Client({ clientId });
  return {
    async verify(credential) {
      // Checks the signature, expiry, issuer and that the token was made for our client ID.
      const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email)
        throw new Error('Google token is missing account details');
      const email = payload.email.toLowerCase();
      return {
        sub: payload.sub,
        email,
        emailVerified: payload.email_verified === true,
        name: payload.name?.trim() || email.split('@')[0] || 'New user',
      };
    },
  };
}
