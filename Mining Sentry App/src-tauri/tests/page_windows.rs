//! Which pages open in a window of their own, and what those windows are called.

use mining_sentry_lib::page_windows::PageWindow;

#[test]
fn only_history_and_alerts_have_a_window() {
    let history = PageWindow::of("history").unwrap();
    assert_eq!(history.label, "page-history");
    assert_eq!(history.title, "Mining Sentry \u{b7} History");
    assert_eq!(history.url, "index.html?window=history");
    let alerts = PageWindow::of("alerts").unwrap();
    assert_eq!(alerts.label, "page-alerts");
    assert_eq!(alerts.title, "Mining Sentry \u{b7} Alerts");
    assert_eq!(alerts.url, "index.html?window=alerts");
    for page in ["live", "History", "", "alerts&x=1"] {
        assert_eq!(
            PageWindow::of(page).unwrap_err(),
            format!("no window for the page '{page}'")
        );
    }
}
