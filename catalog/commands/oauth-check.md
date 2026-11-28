---
description: Review OAuth 2.1 and OIDC flows for PKCE, state/nonce checks and safe token storage
argument-hint: <auth path or callback handler>
profile: standard
---

# /oauth-check
Act as the ANVIL **security-reviewer** agent and apply the **oauth-oidc** skill to `$ARGUMENTS`. Verify authorization code + PKCE, exact redirect URI validation, state/nonce verification, audience checks and token storage boundaries.
