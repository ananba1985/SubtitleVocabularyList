//! Read the original PGS composition coordinates without decoding video or saving a SUP file.
use super::Actor;
use libbitsub_core::DisplaySet;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
};

/// Left, top, width and height relative to the subtitle canvas.
pub(super) type Bounds = [f64; 4];
type Timeline = BTreeMap<i64, Vec<Bounds>>;

#[derive(Default)]
pub(super) struct Track {
    sid: Option<i64>,
    timeline: Arc<OnceLock<Timeline>>,
    cancel: Arc<AtomicBool>,
}

impl Drop for Track {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
    }
}

impl Actor {
    pub(super) fn subtitle_bounds(&mut self) -> &[Bounds] {
        let sid = self.engine.number("sid").map(|v| v as i64);
        if sid != self.pgs.sid {
            self.pgs = Track::default();
            self.pgs.sid = sid;
            let tracks = self.engine.property("track-list");
            if let Some(stream) = tracks
                .as_array()
                .and_then(|list| {
                    list.iter().find(|t| {
                        t["type"] == "sub"
                            && t["id"].as_i64() == sid
                            && t["external"] != true
                            && matches!(t["codec"].as_str(), Some("hdmv_pgs_subtitle" | "pgssub"))
                    })
                })
                .and_then(|t| t["ff-index"].as_u64())
                && let Ok(settings) = self.application.settings()
            {
                let path = self.state.path.clone();
                let result = self.pgs.timeline.clone();
                let cancel = self.pgs.cancel.clone();
                std::thread::spawn(move || {
                    let args = [
                        "-nostdin",
                        "-v",
                        "error",
                        "-i",
                        &path,
                        "-map",
                        &format!("0:{stream}"),
                        "-c",
                        "copy",
                        "-f",
                        "sup",
                        "pipe:1",
                    ]
                    .map(String::from);
                    if let Ok(bytes) =
                        crate::media::run_tool(&settings.tools.ffmpeg, &args, &cancel)
                    {
                        let _ = result.set(positions(&bytes));
                    }
                });
            }
        }
        let Some(map) = self.pgs.timeline.get() else {
            return &[];
        };
        let Some(position) = self.engine.number("time-pos") else {
            return &[];
        };
        let delay = self.engine.number("sub-delay").unwrap_or_default();
        let speed = self.engine.number("sub-speed").unwrap_or(1.0).max(0.01);
        let time = ((position - delay) * 1000.0 / speed).round() as i64;
        map.range(..=time)
            .next_back()
            .map_or(&[], |(_, boxes)| boxes.as_slice())
    }
}

fn positions(mut bytes: &[u8]) -> Timeline {
    let mut map = Timeline::new();
    let mut sizes = HashMap::new();
    while let Some((set, used)) = DisplaySet::parse(bytes, true) {
        bytes = &bytes[used..];
        let at = set.pts_ms() as i64;
        let Some(scene) = set.composition else {
            continue;
        };
        if scene.is_epoch_start() {
            sizes.clear();
        }
        for obj in set.objects {
            if obj.width > 0 && obj.height > 0 {
                sizes.insert(obj.id, (obj.width, obj.height));
            }
        }
        // An empty composition clears the previous subtitle.
        let mut boxes = Vec::new();
        for obj in scene.composition_objects {
            let (w, h) = if obj.has_cropping() {
                (obj.crop_width, obj.crop_height)
            } else if let Some(&size) = sizes.get(&obj.object_id) {
                size
            } else {
                continue;
            };
            if w > 0
                && h > 0
                && u32::from(obj.x) + w as u32 <= scene.width as u32
                && u32::from(obj.y) + h as u32 <= scene.height as u32
            {
                boxes.push([
                    obj.x as f64 / scene.width as f64,
                    obj.y as f64 / scene.height as f64,
                    w as f64 / scene.width as f64,
                    h as f64 / scene.height as f64,
                ]);
            }
        }
        boxes.sort_by(|a, b| a[1].total_cmp(&b[1]).then(a[0].total_cmp(&b[0])));
        map.insert(at, boxes);
    }
    map
}
