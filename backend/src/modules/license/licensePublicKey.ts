// The vendor's Ed25519 PUBLIC keys, used only to check licence keys. They are safe to commit.
// Index 0 is the main key used for everyday issuing; index 1 is the RECOVERY key, kept offline and used only
// if the main private key is ever lost or leaked. The app accepts a licence signed by either.
// Generate both pairs with `npm run license:keygen`; that command rewrites this file. Never commit a private key.
// Until keys are set, a production build cannot be activated (development still works).
export const LICENSE_PUBLIC_KEYS_PEM: readonly string[] = [];
