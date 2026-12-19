//! Playback never enters the pause, OCR or collection state machine.
use super::*;
use std::collections::VecDeque;

// Capture placement while the original is visible. A clear is queued just
// like a caption, so even a cue shorter than the delay gets its full turn.
struct Change {
    due: Instant,
    text: String,
    layout: Option<mpv::Layout>,
    size: (i32, i32),
}
use crate::subtitles::{chinese_text, english_text};

#[derive(PartialEq)]
struct Cue {
    text: String,
    start: i64,
    end: i64,
}

#[derive(Default)]
pub(super) struct LiveTranslation {
    next: Option<Instant>,
    cue: Option<Cue>,
    translation: String,
    pub(super) displayed: String,
    queued_text: String,
    changes: VecDeque<Change>,
    size: (i32, i32),
    layout_retries: u8,
    bounds: Vec<pgs::Bounds>,
}

impl Actor {
    pub(super) fn update_live_translation(&mut self, now: Instant) -> Result<(), AppError> {
        let live = &mut self.live_translation;
        if live.next.is_some_and(|deadline| now < deadline) {
            return Ok(());
        }
        live.next = Some(now + Duration::from_millis(50));
        if self.engine.flag("seeking") {
            *live = Default::default();
            return self.engine.clear_translation();
        }
        let delay = Duration::from_millis(self.state.playback.preferences.translation_delay_ms.min(3000) as u64);
        let bounds = self.subtitle_bounds().to_vec();
        let live = &mut self.live_translation;
        let mut cue = None;
        let mut visible_chinese = Vec::new();
        let media = self.media.as_ref();
        if let Some(position) = self.engine.number("time-pos") {
            for prefix in ["", "secondary-"] {
                let raw = self.engine.property(&format!("{prefix}sub-text"));
                let Some(text) = raw.as_str() else { continue };
                if self.engine.flag(&format!("{prefix}sub-visibility"))
                    && let Some(line) = chinese_text(text)
                {
                    visible_chinese.push(line);
                }
                if cue.is_none()
                    && let Some(text) = english_text(text)
                    && let Some(start) = self.engine.number(&format!("{prefix}sub-start"))
                    && let Some(end) = self.engine.number(&format!("{prefix}sub-end"))
                {
                    cue = Some(Cue {
                        text,
                        start: (start * 1000.0).round() as i64,
                        end: (end * 1000.0).round() as i64,
                    });
                }
            }
            // Bitmap and burned-in subtitles have no mpv text. Unlike pause, never
            // carry a previous line into the silence after it.
            if cue.is_none()
                && let Some(media) = media
                && self.engine.number("sid").map(|v| v as i64) == self.bound_sid
            {
                let delay = self.engine.number("sub-delay").unwrap_or_default();
                let speed = self.engine.number("sub-speed").unwrap_or(1.0).max(0.01);
                let time = ((position - delay) * 1000.0 / speed).round() as i64;
                if let Some(e) = media.examples.iter().find(|e| e.start_ms <= time && time < e.end_ms) {
                    cue = Some(Cue { text: e.text.clone(), start: e.start_ms, end: e.end_ms });
                }
            }
        }
        let changed = live.cue != cue;
        if changed {
            live.translation.clear();
            live.cue = cue;
            if let Some(line) = &live.cue {
                live.translation = match media.and_then(|m| m.subtitles.as_ref())
                    .and_then(|b| b.translation(line.start, line.end))
                {
                    Some(text) => text,
                    None => self.application.store.sentence_translation(&line.text)?.unwrap_or_default(),
                };
            }
        }
        let text = live.translation.trim();
        let text = if visible_chinese.iter().any(|s| s.split_whitespace().eq(text.split_whitespace())) {
            ""
        } else {
            text
        };
        let (width, height, _) = self.viewport;
        // Consecutive cues can share a translation but have different positions.
        let reposition = changed || live.size != (width, height) || live.bounds != bounds;
        live.bounds = bounds;
        if text != live.queued_text || (!text.is_empty() && (reposition || live.layout_retries > 0)) {
            if reposition || text.is_empty() {
                live.layout_retries = 0;
            }
            live.size = (width, height);
            let layout = (!text.is_empty()).then(|| self.engine.subtitle_layout(width, height, &live.bounds));
            // Refresh the same queued cue if the native subtitle arrives a few ticks late.
            let retry = live.layout_retries > 0;
            live.layout_retries = if layout.as_ref().is_some_and(|l| !l.measured) && live.layout_retries < 3 {
                live.layout_retries + 1
            } else {
                0
            };
            if delay.is_zero() && live.layout_retries > 0 {
                live.displayed.clear();
                return self.engine.clear_translation();
            }
            if retry && let Some(last) = live.changes.back_mut() {
                last.layout = layout;
            } else {
                live.changes.push_back(Change {
                    due: now + delay,
                    text: text.to_owned(),
                    layout,
                    size: live.size,
                });
            }
            live.queued_text = text.to_owned();
        }
        while let Some(change) = live.changes.pop_front_if(|c| c.due <= now) {
            if let Some(layout) = change.layout {
                self.engine.render_translation(&layout, &change.text, change.size.0, change.size.1)?;
            } else {
                self.engine.clear_translation()?;
            }
            live.displayed = change.text;
        }
        Ok(())
    }
}
