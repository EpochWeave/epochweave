# @ew/platform/secrets

Seals secrets before they are stored: the keys of connections, webhook secrets and two-factor keys.

It uses AES-256-GCM, and ties each secret to where it belongs, so that a sealed value copied to another workspace cannot be opened.
The keys come from `SECRETS_KEYS="k2:base64,k1:base64"`. The first one seals and all of them can open, so a key is replaced by putting a
new one in front. **Losing the keys makes the stored secrets unreadable.**
