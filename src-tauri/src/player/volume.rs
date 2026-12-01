//! The volume control floats above the embedded native video in either window mode.
use super::{Message, WatchControl, failure};
use crate::error::AppError;
use std::{mem::size_of, sync::mpsc::Sender};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
        Graphics::Gdi::{
            COLOR_BTNFACE, DEFAULT_GUI_FONT, GetMonitorInfoW, GetStockObject, GetSysColorBrush,
            MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromPoint,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            Controls::{
                ICC_BAR_CLASSES, INITCOMMONCONTROLSEX, InitCommonControlsEx, TBM_SETPOS,
                TBM_SETRANGEMAX, TBS_NOTICKS, TRACKBAR_CLASSW,
            },
            HiDpi::GetDpiForWindow,
            Input::KeyboardAndMouse::{SetFocus, VK_ESCAPE},
            Shell::{DefSubclassProc, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    },
    core::{Error, PCWSTR, w},
};

const TBM_GETPOS: u32 = WM_USER;

struct Panel {
    slider: HWND,
    label: HWND,
    level: i32,
    muted: bool,
    session: String,
    sender: Sender<Message>,
}

impl Panel {
    fn update_label(&self) {
        let suffix = if self.muted { " · 已静音" } else { "" };
        let text = format!("音量 {}%{suffix}", self.level);
        let wide: Vec<_> = text.encode_utf16().chain(Some(0)).collect();
        let _ = unsafe { SetWindowTextW(self.label, PCWSTR(wide.as_ptr())) };
    }
}

unsafe extern "system" fn panel_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    unsafe {
        let panel = GetWindowLongPtrW(window, GWLP_USERDATA) as *mut Panel;
        if !panel.is_null() {
            match message {
                WM_HSCROLL if lparam.0 == (*panel).slider.0 as isize => {
                    let panel = &mut *panel;
                    let level = SendMessageW(panel.slider, TBM_GETPOS, None, None).0 as i32;
                    if level != panel.level {
                        panel.level = level;
                        panel.update_label();
                        let _ = panel.sender.send(Message::MenuAction(
                            panel.session.clone(),
                            WatchControl {
                                action: "volume".into(),
                                value: Some(f64::from(level)),
                                text: None,
                                expected_revision: None,
                            },
                        ));
                    }
                    return LRESULT(0);
                }
                WM_ACTIVATE if wparam.0 & 0xffff == WA_INACTIVE as usize => {
                    let _ = PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0));
                }
                WM_NCDESTROY => {
                    SetWindowLongPtrW(window, GWLP_USERDATA, 0);
                    let panel = Box::from_raw(panel);
                    let _ = panel.sender.send(Message::MenuClosed(None));
                }
                _ => {}
            }
        }
        DefWindowProcW(window, message, wparam, lparam)
    }
}

unsafe extern "system" fn slider_proc(
    slider: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _: usize,
    panel: usize,
) -> LRESULT {
    unsafe {
        if message == WM_KEYDOWN && wparam.0 == VK_ESCAPE.0 as usize {
            let _ = PostMessageW(Some(HWND(panel as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0));
            return LRESULT(0);
        }
        DefSubclassProc(slider, message, wparam, lparam)
    }
}

pub(super) fn show(
    host: isize,
    session: String,
    level: f64,
    maximum: f64,
    muted: bool,
    sender: Sender<Message>,
) -> Result<(), AppError> {
    let maximum = maximum as i32;
    let level = (level.round() as i32).clamp(0, maximum);
    let native_error = |error: Error| failure(error.to_string());
    unsafe {
        let owner = GetAncestor(HWND(host as *mut _), GA_ROOT);
        if owner.0.is_null() {
            return Err(failure("播放器窗口不可用"));
        }
        let controls = INITCOMMONCONTROLSEX {
            dwSize: size_of::<INITCOMMONCONTROLSEX>() as u32,
            dwICC: ICC_BAR_CLASSES,
        };
        if !InitCommonControlsEx(&controls).as_bool() {
            return Err(native_error(Error::from_thread()));
        }
        let mut cursor = POINT::default();
        GetCursorPos(&mut cursor).map_err(native_error)?;
        let monitor = MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return Err(native_error(Error::from_thread()));
        }
        let dpi = GetDpiForWindow(owner).max(96) as i32;
        let px = |value: i32| (value * dpi + 48) / 96;
        let (width, height) = (px(216), px(69));
        // Open above the speaker when it is near the lower edge of a monitor.
        let work = info.rcWork;
        let left =
            (cursor.x - width + px(24)).clamp(work.left, (work.right - width).max(work.left));
        let above = cursor.y - height - px(8);
        let top = if above >= work.top {
            above
        } else {
            cursor.y + px(8)
        }
        .clamp(work.top, (work.bottom - height).max(work.top));
        let instance = GetModuleHandleW(None).map_err(native_error)?;
        let class = WNDCLASSW {
            lpfnWndProc: Some(panel_proc),
            hInstance: instance.into(),
            hCursor: LoadCursorW(None, IDC_ARROW).map_err(native_error)?,
            hbrBackground: GetSysColorBrush(COLOR_BTNFACE),
            lpszClassName: w!("SVL_PlayerVolume"),
            ..Default::default()
        };
        let _ = RegisterClassW(&class);
        let window = CreateWindowExW(
            WS_EX_TOOLWINDOW,
            class.lpszClassName,
            w!("播放音量"),
            WS_POPUP | WS_BORDER,
            left,
            top,
            width,
            height,
            Some(owner),
            None,
            Some(instance.into()),
            None,
        )
        .map_err(native_error)?;
        let children = (|| {
            let label = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("STATIC"),
                w!("音量"),
                WS_CHILD | WS_VISIBLE,
                px(12),
                px(6),
                px(192),
                px(22),
                Some(window),
                None,
                Some(instance.into()),
                None,
            )?;
            let slider = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                TRACKBAR_CLASSW,
                w!("播放音量"),
                WS_CHILD | WS_VISIBLE | WS_TABSTOP | WINDOW_STYLE(TBS_NOTICKS),
                px(8),
                px(29),
                px(198),
                px(32),
                Some(window),
                None,
                Some(instance.into()),
                None,
            )?;
            if !SetWindowSubclass(slider, Some(slider_proc), 1, window.0 as usize).as_bool() {
                return Err(Error::from_thread());
            }
            let font = GetStockObject(DEFAULT_GUI_FONT);
            SendMessageW(label, WM_SETFONT, Some(WPARAM(font.0 as usize)), None);
            SendMessageW(
                slider,
                TBM_SETRANGEMAX,
                None,
                Some(LPARAM(maximum as isize)),
            );
            SendMessageW(
                slider,
                TBM_SETPOS,
                Some(WPARAM(1)),
                Some(LPARAM(level as isize)),
            );
            Ok(Panel {
                slider,
                label,
                level,
                muted,
                session,
                sender,
            })
        })();
        match children {
            Ok(panel) => {
                let slider = panel.slider;
                panel.update_label();
                SetWindowLongPtrW(
                    window,
                    GWLP_USERDATA,
                    Box::into_raw(Box::new(panel)) as isize,
                );
                let _ = ShowWindow(window, SW_SHOW);
                let _ = SetFocus(Some(slider));
                Ok(())
            }
            Err(error) => {
                let _ = DestroyWindow(window);
                Err(native_error(error))
            }
        }
    }
}
