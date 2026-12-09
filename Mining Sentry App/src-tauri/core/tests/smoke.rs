#[test]
fn version_is_set() {
    assert_eq!(mining_sentry_core::version(), env!("CARGO_PKG_VERSION"));
}
