# Native wallet screen status

Status: native in-app readiness screen only.

- The existing FundB PWA Wallet page can open the native Android wallet area through a same-origin navigation request.
- Android handles the request internally and does not expose a JavaScript interface.
- The native screen identifies BNB Smart Chain Testnet (chain ID 97).
- Key generation, import, recovery, address display, balance lookup, signing, sending, and withdrawals remain disabled.
- No wallet secrets are generated, stored, displayed, transmitted, or logged by this screen.
- The screen is not a live wallet and must not be used to receive funds.

Next release gates: native module threat-model review, Android Keystore design and device tests, recovery UX review, BNB testnet derivation test vectors, transaction construction tests, and independent wallet security review.
