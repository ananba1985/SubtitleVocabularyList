//! Layout in physical video coordinates, measured on cue changes, pause or resize.
use super::Screenshot;

#[derive(Clone, Copy)]
struct Rect {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

impl Rect {
    fn union(self, other: Self) -> Self {
        Self {
            left: self.left.min(other.left),
            top: self.top.min(other.top),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }

    fn overlaps_x(self, other: Self) -> bool {
        self.left < other.right && other.left < self.right
    }
}

// mpv can advance the video output between two screenshot commands even
// when video-pts has not changed. Outside the subtitle bands, the decoded
// pixels should match. Reject motion before it can become a giant text box.
pub(super) fn same_background(a: &Screenshot, b: &Screenshot) -> bool {
    if a.width != b.width || a.height != b.height {
        return false;
    }
    let stride = a.width * 4;
    let mut changed_rows = 0;
    for (left, right) in a.pixels.chunks_exact(stride).zip(b.pixels.chunks_exact(stride)) {
        if left != right {
            changed_rows += 1;
            if changed_rows * 2 > a.height {
                return false;
            }
        }
    }
    true
}

// Only use this fallback when neither subtitle frame has an exact background
// match. Reject moving edges and shadows, keeping stable bright glyph interiors.
pub(super) fn retain_stable_ink(plain: &Screenshot, first: &mut Screenshot, last: &Screenshot) {
    for ((a, b), c) in plain.pixels.chunks_exact(4)
        .zip(first.pixels.chunks_exact_mut(4))
        .zip(last.pixels.chunks_exact(4))
    {
        if b[0].max(b[1]).max(b[2]) < 170
            || (0..3).any(|i| b[i].abs_diff(c[i]) > 5)
            || (0..3).all(|i| b[i].abs_diff(a[i]) < 42)
        {
            b.copy_from_slice(a);
        }
    }
}

// A row of captions can contain two speakers. Project each band onto the
// horizontal axis, bridging spaces between words but leaving wide gaps open.
fn subtitle_lines(plain: &Screenshot, caption: &Screenshot, picture: Rect) -> Vec<Rect> {
    let (w, h) = (plain.width, plain.height);
    let dx = (picture.right - picture.left) / w as f64;
    let dy = (picture.bottom - picture.top) / h as f64;
    let mut lines = Vec::new();
    let mut columns = vec![0usize; w];
    let mut start = None;
    let mut bottom = 0;
    for (y, (a, b)) in plain
        .pixels
        .chunks_exact(w * 4)
        .zip(caption.pixels.chunks_exact(w * 4))
        .enumerate()
    {
        for (x, (p, q)) in a.chunks_exact(4).zip(b.chunks_exact(4)).enumerate() {
            if (0..3).map(|c| p[c].abs_diff(q[c]) as u32).sum::<u32>() > 48 {
                columns[x] += 1;
                start.get_or_insert(y);
                bottom = y + 1;
            }
        }
        let Some(top) = start else { continue };
        if y + 1 < h && y < bottom + h / 540 {
            continue;
        }
        let mut ink = columns
            .iter()
            .enumerate()
            .filter(|(_, count)| **count != 0)
            .peekable();
        while let Some((left, &count)) = ink.next() {
            let (mut right, mut pixels) = (left + 1, count);
            while let Some((x, &n)) = ink.next_if(|(x, _)| *x - right <= h / 14) {
                right = x + 1;
                pixels += n;
            }
            if pixels >= 8 {
                lines.push(Rect {
                    left: picture.left + left as f64 * dx,
                    top: picture.top + top as f64 * dy,
                    right: picture.left + right as f64 * dx,
                    bottom: picture.top + bottom as f64 * dy,
                });
            }
        }
        columns.fill(0);
        start = None;
    }
    lines
}

pub(in crate::player) struct Layout {
    width: f64,
    height: f64,
    font: f64,
    blocks: Vec<Rect>,
    pub(in crate::player) measured: bool,
}

impl Layout {
    pub(super) fn new(
        width: i32,
        height: i32,
        aspect: f64,
        frames: Option<(&Screenshot, &Screenshot)>,
        bounds: &[crate::player::pgs::Bounds],
    ) -> Self {
        let (width, height) = (width as f64, height as f64);
        let w = width.min(height * aspect);
        let h = w / aspect;
        let picture = Rect {
            left: (width - w) / 2.0,
            right: (width + w) / 2.0,
            top: (height - h) / 2.0,
            bottom: (height + h) / 2.0,
        };
        let lines = frames
            .map(|(a, b)| subtitle_lines(a, b, picture))
            .unwrap_or_else(|| bounds.iter().map(|&[x, y, bw, bh]| Rect {
                left: picture.left + x * w,
                top: picture.top + y * h,
                right: picture.left + (x + bw) * w,
                bottom: picture.top + (y + bh) * h,
            }).collect());
        // Keep the playback size even when a large bitmap subtitle is detected.
        let base = (h * 0.046).max(22.0);
        let measured = !lines.is_empty();
        let mut blocks: Vec<Rect> = Vec::new();
        for line in lines {
            // Keep wrapped lines of one speaker together, even with ragged edges.
            if let Some(block) = blocks
                .iter_mut()
                .rev()
                .find(|b| b.overlaps_x(line) && line.top - b.bottom <= base * 0.65)
            {
                *block = block.union(line);
            } else {
                blocks.push(line);
            }
        }
        if blocks.is_empty() {
            blocks.push(Rect {
                left: width * 0.25,
                top: height * 0.82,
                right: width * 0.75,
                bottom: height * 0.9,
            });
        }
        Self {
            width,
            height,
            font: base * 1.25,
            measured,
            blocks,
        }
    }

    pub(super) fn near_top(&self) -> bool {
        self.blocks.iter().any(|b| b.top < self.height * 0.35)
    }

    pub(super) fn events<E>(
        &self,
        text: &str,
        escape: impl Fn(&str) -> Result<String, E>,
    ) -> Result<String, E> {
        let parts: Vec<_> = text
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        // Only split an existing translation at known boundaries. A single
        // sentence may span several lines of source text.
        let mut occupied = self.blocks.clone();
        let cues = if parts.len() == self.blocks.len() {
            self.blocks.iter().copied().zip(parts).collect::<Vec<_>>()
        } else {
            vec![(
                self.blocks.iter().copied().reduce(Rect::union).unwrap(),
                text,
            )]
        };
        let mut events = Vec::new();
        let font = self.font;
        let gap = (font * 0.32).max(8.0);
        let border = (font / 24.0).max(2.0);
        let margin = border + 6.0;
        let capacity = ((self.width - 2.0 * margin) / font).floor().max(1.0) as usize;
        for (source, part) in cues {
            let mut wrapped = String::new();
            let mut longest = 0;
            for line in part.lines() {
                for (i, ch) in line.chars().enumerate() {
                    if i % capacity == 0 && !wrapped.is_empty() {
                        wrapped.push('\n');
                    }
                    wrapped.push(ch);
                    longest = longest.max(i % capacity + 1);
                }
            }
            let half = longest as f64 * font / 2.0;
            let x = ((source.left + source.right) / 2.0).clamp(
                margin + half,
                (self.width - margin - half).max(margin + half),
            );
            let h = font * 1.35 * wrapped.lines().count() as f64;
            let mut rect = Rect {
                left: x - half,
                right: x + half,
                top: 0.0,
                bottom: h,
            };
            // Prefer the space above the original, moving past any other cue or
            // translation in the same column before trying the opposite side.
            let mut align = 2;
            for down in [false, true] {
                align = if down { 8 } else { 2 };
                let mut top = if down {
                    source.bottom + gap
                } else {
                    source.top - gap - h
                };
                while let Some(r) = occupied
                    .iter()
                    .find(|r| rect.overlaps_x(**r) && top < r.bottom && top + h > r.top)
                {
                    top = if down {
                        r.bottom + gap
                    } else {
                        r.top - gap - h
                    };
                }
                rect.top = top;
                rect.bottom = top + h;
                if top >= margin && rect.bottom <= self.height - margin {
                    break;
                }
            }
            rect.top = rect
                .top
                .clamp(margin, (self.height - margin - h).max(margin));
            rect.bottom = rect.top + h;
            let y = if align == 8 { rect.top } else { rect.bottom };
            occupied.push(rect);
            let escaped = escape(&wrapped)?.replace('\n', "\\N");
            events.push(format!(
                "{{\\an{align}\\pos({x},{y})\\q2\\fnMicrosoft YaHei\\b700\\fs{font}\\bord{border}\\shad1\\c&HFFFFFF&}}{escaped}"
            ));
        }
        Ok(events.join("\n"))
    }
}
