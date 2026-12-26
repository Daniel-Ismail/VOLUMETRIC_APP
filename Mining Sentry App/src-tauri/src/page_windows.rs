//! The pages that open in a window of their own, beside the main window.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// The size a page's window opens with, and its smallest (logical px).
const SIZE: (f64, f64) = (1100.0, 760.0);
const MIN_SIZE: (f64, f64) = (960.0, 600.0);

/// What the window of a page is called and what it shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageWindow {
    /// The window's label; the capability file names it by "page-*".
    pub label: String,
    pub title: String,
    /// The address within the app; its `window` part tells the interface which page to show.
    pub url: String,
}

impl PageWindow {
    /// The window of `page`: "history" or "alerts", the pages that have one.
    pub fn of(page: &str) -> Result<PageWindow, String> {
        let name = match page {
            "history" => "History",
            "alerts" => "Alerts",
            _ => return Err(format!("no window for the page '{page}'")),
        };
        Ok(PageWindow {
            label: format!("page-{page}"),
            title: format!("Mining Sentry \u{b7} {name}"),
            url: format!("index.html?window={page}"),
        })
    }

    /// Opens the window in the centre of the screen, or brings it to the front when it is open
    /// already.
    pub fn open(self, app: &AppHandle) -> Result<(), String> {
        let done = match app.get_webview_window(&self.label) {
            // A minimised window does not take the focus.
            Some(window) => window.unminimize().and_then(|()| window.set_focus()),
            None => WebviewWindowBuilder::new(app, &self.label, WebviewUrl::App(self.url.into()))
                .title(&self.title)
                .inner_size(SIZE.0, SIZE.1)
                .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
                .decorations(false)
                .center()
                .build()
                .map(|_| ()),
        };
        done.map_err(|e| format!("could not open the window '{}': {e}", self.title))
    }
}
