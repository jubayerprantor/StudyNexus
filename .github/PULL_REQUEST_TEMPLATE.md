## Summary

<!-- Briefly describe what this PR changes and why. -->

## Related Issue

<!-- Fixes #(issue) -->

## Checklist

- [ ] `npm --prefix ui run build` passes with zero errors
- [ ] `npm --prefix ui test` passes
- [ ] `cargo fmt --all --check` passes
- [ ] `cargo clippy --workspace --all-targets --offline -- -D warnings` passes with zero warnings
- [ ] `cargo test --workspace --offline` passes
- [ ] No secrets, `.key` files, `*.db*` files, or unrelated changes included
