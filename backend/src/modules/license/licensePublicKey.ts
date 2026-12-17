// The vendor's Ed25519 PUBLIC key, used only to check licence keys. It is safe to commit.
// Generate the pair with `npm run license:keygen`; that command rewrites this file with the public key
// and saves the private key outside the repository. Never commit the private key.
// Until a key is set, a production build cannot be activated (development still works).
export const LICENSE_PUBLIC_KEY_PEM: string | null = null;
