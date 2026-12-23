/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Google OAuth web client ID. Leave empty to hide "Continue with Google". */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** API origin for live updates in production (Vercel cannot proxy WebSockets). Empty = same origin. */
  readonly VITE_SOCKET_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** The small part of Google Identity Services this app uses. */
interface GoogleCredentialResponse {
  credential: string;
}

interface GoogleIdentity {
  accounts: {
    id: {
      initialize(options: {
        client_id: string;
        callback: (response: GoogleCredentialResponse) => void;
        ux_mode?: 'popup' | 'redirect';
        use_fedcm_for_prompt?: boolean;
      }): void;
      renderButton(
        parent: HTMLElement,
        options: {
          type?: 'standard' | 'icon';
          theme?: 'outline' | 'filled_blue' | 'filled_black';
          size?: 'large' | 'medium' | 'small';
          text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
          shape?: 'rectangular' | 'pill';
          width?: number;
          logo_alignment?: 'left' | 'center';
        },
      ): void;
    };
  };
}

interface Window {
  google?: GoogleIdentity;
}
