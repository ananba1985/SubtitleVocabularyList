//! The embedded video host receives mouse input instead of mpv's output window.
use super::*;
use std::cell::Cell;

pub(super) const IDLE_MS: u32 = 1800;
const SET_AUTOHIDE: u32 = WM_APP + 1;
const TIMER: usize = 1;

#[derive(Clone, Copy)]
enum Cursor {
    Disabled,
    Waiting(POINT),
    Hidden(POINT),
}

// The single video HWND and its cursor belong to the main window thread.
thread_local! {
    static STATE: Cell<Cursor> = const { Cell::new(Cursor::Disabled) };
}

pub(super) fn set_enabled(host: HWND, enabled: bool) -> windows::core::Result<()> {
    unsafe {
        PostMessageW(
            Some(host),
            SET_AUTOHIDE,
            WPARAM(enabled as usize),
            LPARAM(0),
        )
    }
}

fn position() -> Option<POINT> {
    let mut point = POINT::default();
    unsafe { GetCursorPos(&mut point).ok()? };
    Some(point)
}

fn over_video(host: HWND, point: POINT) -> bool {
    unsafe {
        let target = WindowFromPoint(point);
        target == host || IsChild(host, target).as_bool()
    }
}

fn wake(host: HWND, enabled: bool) {
    let point = position();
    unsafe {
        if matches!(STATE.get(), Cursor::Hidden(_))
            && point.is_some_and(|p| over_video(host, p))
            && let Ok(arrow) = LoadCursorW(None, IDC_ARROW)
        {
            SetCursor(Some(arrow));
        }
        if enabled && let Some(point) = point {
            STATE.set(Cursor::Waiting(point));
            SetTimer(Some(host), TIMER, IDLE_MS, None);
        } else {
            STATE.set(Cursor::Disabled);
            let _ = KillTimer(Some(host), TIMER);
        }
    }
}

pub(super) fn handle(host: HWND, msg: u32, w: WPARAM, l: LPARAM) -> Option<LRESULT> {
    if msg == SET_AUTOHIDE {
        wake(host, w.0 != 0);
        return Some(LRESULT(0));
    }
    let state = STATE.get();
    let (Cursor::Waiting(last) | Cursor::Hidden(last)) = state else {
        return None;
    };
    match msg {
        WM_TIMER if w.0 == TIMER => unsafe {
            let _ = KillTimer(Some(host), TIMER);
            if position() != Some(last) {
                wake(host, true);
            } else if GetForegroundWindow() == GetAncestor(host, GA_ROOT)
                && GetCapture().is_invalid()
                && over_video(host, last)
            {
                SetCursor(None);
                STATE.set(Cursor::Hidden(last));
            }
            return Some(LRESULT(0));
        },
        WM_SETCURSOR if l.0 as u16 == HTCLIENT as u16 && matches!(state, Cursor::Hidden(_)) => {
            if position() == Some(last) {
                unsafe { SetCursor(None) };
                return Some(LRESULT(1));
            }
            wake(host, true);
        }
        WM_MOUSEMOVE if position() != Some(last) => wake(host, true),
        WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONDOWN | WM_RBUTTONUP | WM_MBUTTONDOWN
        | WM_MBUTTONUP | WM_XBUTTONDOWN | WM_XBUTTONUP | WM_MOUSEWHEEL | WM_MOUSEHWHEEL
        | WM_CAPTURECHANGED | WM_SETFOCUS | WM_KILLFOCUS => wake(host, true),
        WM_DESTROY => wake(host, false),
        _ => {}
    }
    None
}
