//! The volume control floats above the embedded native video in either window mode.
use super::{Message, WatchControl, failure};
use crate::error::AppError;
use std::{cell::Cell, mem::size_of, sync::mpsc::Sender};
use windows::{
    Win32::{
        Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::Gdi::{
            BeginPaint, CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, ClientToScreen, CreateFontW,
            CreateRoundRectRgn, DC_BRUSH, DEFAULT_CHARSET, DT_RIGHT, DT_SINGLELINE, DT_VCENTER,
            DeleteObject, DrawTextW, Ellipse, EndPaint, FW_MEDIUM, GetMonitorInfoW, GetStockObject,
            HDC, HFONT, InvalidateRect, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromPoint,
            NULL_PEN, OUT_DEFAULT_PRECIS, PAINTSTRUCT, RestoreDC, RoundRect, SaveDC, SelectObject,
            SetBkMode, SetDCBrushColor, SetTextColor, SetWindowRgn, TRANSPARENT,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            Controls::{
                BPBF_COMPATIBLEBITMAP, BeginBufferedPaint, BufferedPaintInit, BufferedPaintUnInit,
                EndBufferedPaint, ICC_BAR_CLASSES, INITCOMMONCONTROLSEX, InitCommonControlsEx,
                TBM_SETPOS, TBM_SETRANGEMAX, TBS_NOTICKS, TRACKBAR_CLASSW,
            },
            HiDpi::GetDpiForWindow,
            Input::KeyboardAndMouse::{
                GetCapture, ReleaseCapture, SetCapture, SetFocus, VK_ESCAPE, VK_M,
            },
            Shell::{DefSubclassProc, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    },
    core::{Error, w},
};

const TBM_GETPOS: u32 = WM_USER;

// Match the transport's 4 px timeline, 12 px thumb and tabular percentage.
const fn rgb(r: u8, g: u8, b: u8) -> COLORREF {
    COLORREF(r as u32 | (g as u32) << 8 | (b as u32) << 16)
}

struct Panel {
    slider: HWND,
    level: Cell<i32>,
    maximum: i32,
    muted: Cell<bool>,
    keyboard: Cell<bool>,
    dpi: i32,
    font: HFONT,
    session: String,
    sender: Sender<Message>,
}

impl Drop for Panel {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(self.font.into());
            let _ = BufferedPaintUnInit();
        }
    }
}

impl Panel {
    fn px(&self, value: i32) -> i32 {
        (value * self.dpi + 48) / 96
    }

    // The text stays outside the hit target, including while muted.
    fn track(&self) -> (i32, i32) {
        (
            self.px(16),
            self.px(if self.muted.get() { 124 } else { 154 }),
        )
    }
    fn send(&self, action: &str, value: i32) {
        let _ = self.sender.send(Message::MenuAction(
            self.session.clone(),
            WatchControl {
                action: action.into(),
                value: Some(f64::from(value)),
                text: None,
                expected_revision: None,
            },
        ));
    }
    fn redraw(&self) {
        unsafe {
            let _ = InvalidateRect(Some(self.slider), None, false);
        }
    }
    fn changed(&self, level: i32) {
        if self.level.replace(level) != level {
            self.send("volume", level);
            self.redraw();
        }
    }
    fn drag(&self, x: i32) {
        let (left, right) = self.track();
        let span = right - left;
        let level = ((x.clamp(left, right) - left) * self.maximum + span / 2) / span;
        // Keep the native range value available to keyboard and accessibility clients.
        unsafe {
            SendMessageW(self.slider, TBM_SETPOS, None, Some(LPARAM(level as isize)));
        }
        self.changed(level);
    }
    fn paint(&self) {
        unsafe {
            let mut ps = PAINTSTRUCT::default();
            let target = BeginPaint(self.slider, &mut ps);
            let mut bounds = RECT::default();
            let _ = GetClientRect(self.slider, &mut bounds);
            let mut dc = HDC::default();
            let buffer = BeginBufferedPaint(target, &bounds, BPBF_COMPATIBLEBITMAP, None, &mut dc);
            if buffer == 0 {
                dc = target;
            }
            let saved = SaveDC(dc);
            SelectObject(dc, GetStockObject(NULL_PEN));
            SelectObject(dc, GetStockObject(DC_BRUSH));
            let radius = self.px(18);
            let edge = self.px(1);
            let white = rgb(255, 255, 255);
            SetDCBrushColor(
                dc,
                if self.keyboard.get() {
                    white
                } else {
                    rgb(65, 67, 76)
                },
            );
            let _ = RoundRect(dc, 0, 0, bounds.right, bounds.bottom, radius, radius);
            SetDCBrushColor(dc, rgb(33, 35, 41));
            let inner = radius - edge * 2;
            let _ = RoundRect(
                dc,
                edge,
                edge,
                bounds.right - edge,
                bounds.bottom - edge,
                inner,
                inner,
            );

            let (left, right) = self.track();
            let y = bounds.bottom / 2;
            let x = left + ((right - left) * self.level.get() + self.maximum / 2) / self.maximum;
            let half = self.px(2);
            SetDCBrushColor(dc, rgb(92, 94, 102));
            let _ = RoundRect(dc, left, y - half, right, y + half, 2 * half, 2 * half);
            SetDCBrushColor(
                dc,
                if self.muted.get() {
                    rgb(180, 183, 193)
                } else {
                    white
                },
            );
            let _ = RoundRect(dc, left, y - half, x, y + half, 2 * half, 2 * half);
            let thumb = self.px(if GetCapture() == self.slider { 7 } else { 6 });
            SetDCBrushColor(dc, white);
            let _ = Ellipse(dc, x - thumb, y - thumb, x + thumb, y + thumb);

            SelectObject(dc, self.font.into());
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, white);
            let prefix = if self.muted.get() { "静音 " } else { "" };
            let mut text: Vec<_> = format!("{prefix}{}%", self.level.get())
                .encode_utf16()
                .collect();
            let mut label = RECT {
                right: bounds.right - self.px(12),
                ..bounds
            };
            DrawTextW(
                dc,
                &mut text,
                &mut label,
                DT_RIGHT | DT_VCENTER | DT_SINGLELINE,
            );
            let _ = RestoreDC(dc, saved);
            if buffer != 0 {
                let _ = EndBufferedPaint(buffer, true);
            }
            let _ = EndPaint(self.slider, &ps);
        }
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
                    let panel = &*panel;
                    let level = SendMessageW(panel.slider, TBM_GETPOS, None, None).0 as i32;
                    panel.changed(level);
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
        let window = HWND(panel as *mut _);
        let data = GetWindowLongPtrW(window, GWLP_USERDATA) as *const Panel;
        if let Some(panel) = data.as_ref() {
            let x = lparam.0 as i16 as i32;
            match message {
                WM_ERASEBKGND => return LRESULT(1),
                WM_PAINT => {
                    panel.paint();
                    return LRESULT(0);
                }
                WM_LBUTTONDOWN => {
                    if x <= panel.track().1 + panel.px(8) {
                        panel.keyboard.set(false);
                        SetCapture(slider);
                        panel.drag(x);
                        panel.redraw();
                    }
                    return LRESULT(0);
                }
                WM_MOUSEMOVE if GetCapture() == slider => {
                    panel.drag(x);
                    return LRESULT(0);
                }
                WM_LBUTTONUP if GetCapture() == slider => {
                    panel.drag(x);
                    let _ = ReleaseCapture();
                    return LRESULT(0);
                }
                WM_CAPTURECHANGED => panel.redraw(),
                WM_KEYDOWN if wparam.0 == VK_ESCAPE.0 as usize => {
                    let _ = PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0));
                    return LRESULT(0);
                }
                WM_KEYDOWN if wparam.0 == VK_M.0 as usize => {
                    if lparam.0 & (1 << 30) == 0 {
                        panel.muted.set(!panel.muted.get());
                        panel.send("mute", i32::from(panel.muted.get()));
                        panel.redraw();
                    }
                    return LRESULT(0);
                }
                WM_KEYDOWN => {
                    if !panel.keyboard.replace(true) {
                        panel.redraw();
                    }
                }
                _ => {}
            }
        }
        DefSubclassProc(slider, message, wparam, lparam)
    }
}

pub(super) fn show(
    host: isize,
    button_right: Option<f64>,
    session: String,
    level: f64,
    maximum: f64,
    muted: bool,
    sender: Sender<Message>,
) -> Result<(), AppError> {
    let maximum = (maximum as i32).max(1);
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
        let dpi = GetDpiForWindow(owner).max(96) as i32;
        let px = |value: i32| (value * dpi + 48) / 96;
        let (width, height) = (px(216), px(40));
        let mut anchor = POINT::default();
        if let Some(right) = button_right {
            // Align to the button even when opened by keyboard, away from the cursor.
            let mut video = RECT::default();
            GetWindowRect(HWND(host as *mut _), &mut video).map_err(native_error)?;
            anchor.x = (right * f64::from(dpi) / 96.0).round() as i32;
            if !ClientToScreen(owner, &mut anchor).as_bool() {
                return Err(native_error(Error::from_thread()));
            }
            anchor.y = video.bottom - px(7);
        } else {
            GetCursorPos(&mut anchor).map_err(native_error)?;
            anchor.x += px(24);
            anchor.y -= px(24);
        }
        let monitor = MonitorFromPoint(anchor, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return Err(native_error(Error::from_thread()));
        }
        let work = info.rcWork;
        let left = (anchor.x - width).clamp(work.left, (work.right - width).max(work.left));
        let top = (anchor.y - height).clamp(work.top, (work.bottom - height).max(work.top));
        let instance = GetModuleHandleW(None).map_err(native_error)?;
        let class = WNDCLASSW {
            lpfnWndProc: Some(panel_proc),
            hInstance: instance.into(),
            hCursor: LoadCursorW(None, IDC_ARROW).map_err(native_error)?,
            lpszClassName: w!("SVL_PlayerVolume"),
            ..Default::default()
        };
        let _ = RegisterClassW(&class);
        let window = CreateWindowExW(
            WS_EX_TOOLWINDOW,
            class.lpszClassName,
            w!("播放音量"),
            WS_POPUP,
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
        let region = CreateRoundRectRgn(0, 0, width + 1, height + 1, px(18), px(18));
        if SetWindowRgn(window, Some(region), false) == 0 {
            let _ = DeleteObject(region.into());
        }
        let children = (|| {
            let slider = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                TRACKBAR_CLASSW,
                w!("播放音量"),
                WS_CHILD | WS_VISIBLE | WS_TABSTOP | WINDOW_STYLE(TBS_NOTICKS),
                0,
                0,
                width,
                height,
                Some(window),
                None,
                Some(instance.into()),
                None,
            )?;
            if !SetWindowSubclass(slider, Some(slider_proc), 1, window.0 as usize).as_bool() {
                return Err(Error::from_thread());
            }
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
            BufferedPaintInit()?;
            let font = CreateFontW(
                -px(13),
                0,
                0,
                0,
                FW_MEDIUM.0 as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                CLEARTYPE_QUALITY,
                0,
                w!("Segoe UI"),
            );
            Ok(Panel {
                slider,
                level: Cell::new(level),
                maximum,
                muted: Cell::new(muted),
                keyboard: Cell::new(false),
                dpi,
                font,
                session,
                sender,
            })
        })();
        match children {
            Ok(panel) => {
                let slider = panel.slider;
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
