## Summary

<!-- Describe what changed and why in plain, short sentences. -->

## Shared Files Check

- [ ] If `templates/lessons.mjs` changed, both plugin copies, `dev/lessons.mjs`, the fingerprint in all four `SKILL.md` files, and `FINGERPRINT` in both `lessons-gate.mjs` copies are updated.
- [ ] Shared files (`LICENSE`, `templates/*`, `hooks/*.mjs`) and the Codex `plugin.json` pair remain byte-for-byte identical.
- [ ] Documentation and skill edits use plain prose with short sentences and no em or en dashes.
- [ ] User-visible changes are noted in `CHANGELOG.md` if applicable.

## Verification

<!-- Paste the exact commands run and what each printed. -->

- `node --test`:
- `node dev/lessons.mjs --check`:
- `node dev/lessons.mjs --doctor`:
- `node dev/release-check.mjs`:
- Fail-before test check (required for bug fixes):
