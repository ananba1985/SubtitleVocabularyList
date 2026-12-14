//! Filename-only discovery; importing the other episodes requires an explicit choice.
use crate::{error::AppError, playback, store::Store};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::OnceLock,
};
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RelatedVideos {
    pub key: String,
    pub series: String,
    pub directory: String,
    pub total: usize,
    // The complete same-show selection for offline translation, including the playing file.
    pub all_paths: Vec<String>,
    // Only the other episodes that still need media preparation.
    pub paths: Vec<String>,
}

struct Episode {
    series: String,
    number: Option<(u32, u32)>,
}

fn episode(path: &Path) -> Option<Episode> {
    let name = path.file_name()?.to_str()?;
    let identified = crate::online_subtitles::identify(name);
    let title = if identified.season.is_some() {
        format!(
            "{}{}",
            identified.title,
            identified
                .year
                .map(|y| format!(" ({y})"))
                .unwrap_or_default()
        )
    } else {
        static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
        let patterns = PATTERNS.get_or_init(|| {
            [
                r"(?i)(?:^|[ ._-])e(?:p(?:isode)?)?[ ._-]*\d{1,3}(?:[ ._-]|$)",
                r"第[零一二三四五六七八九十两\d]+[集话]",
                r"[ ._-]\d{1,3}(?:[ ._-]|$)",
            ]
            .iter()
            .map(|s| Regex::new(s).unwrap())
            .collect()
        });
        let stem = path.file_stem()?.to_str()?;
        let marker = patterns.iter().find_map(|p| p.find(stem))?;
        stem[..marker.start()].to_owned()
    };
    let title = title.nfkc().collect::<String>().replace(['.', '_'], " ");
    let title = title
        .trim_matches([' ', '-', '[', '(', ']'])
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    (!title.is_empty()).then_some(Episode {
        series: title,
        number: identified.season.zip(identified.episode),
    })
}

/// Android documents have opaque URIs. Match only display names already granted
/// by the picker, without trying to enumerate the filesystem.
pub(crate) fn authorized_episodes(items: &[playback::PlaylistItem], current: &str) -> Vec<String> {
    let Some(item) = items.iter().find(|item| item.path == current) else {
        return Vec::new();
    };
    let Some(show) = episode(Path::new(&item.title)) else {
        return vec![current.to_owned()];
    };
    let key = show.series.to_lowercase();
    let mut matches: Vec<_> = items.iter().filter_map(|item| {
        let info = episode(Path::new(&item.title))?;
        (info.series.to_lowercase() == key).then_some((item, info.number))
    }).collect();
    matches.sort_by(|(a, x), (b, y)| {
        x.cmp(y)
            .then_with(|| {
                if x.is_some() {
                    (a.path != current).cmp(&(b.path != current))
                } else {
                    playback::natural_cmp(&a.title, &b.title)
                }
            })
            .then_with(|| (a.path != current).cmp(&(b.path != current)))
    });
    matches.dedup_by(|(a, x), (b, y)| (x.is_some() && x == y) || a.title == b.title);
    matches.into_iter().map(|(item, _)| item.path.clone()).collect()
}

fn siblings(directory: &Path, series: &str) -> std::io::Result<Vec<(PathBuf, Episode)>> {
    let key = series.to_lowercase();
    let mut files = Vec::new();
    for entry in std::fs::read_dir(directory)? {
        let path = entry?.path();
        if playback::video_file(&path)
            && let Some(info) = episode(&path)
            && info.series.to_lowercase() == key
        {
            files.push((path, info));
        }
    }
    Ok(files)
}

impl Store {
    /// Viewing order includes prepared episodes too. It does not enqueue any imports.
    pub(crate) fn episode_playlist(
        &self,
        current: &playback::PlaylistItem,
    ) -> Vec<playback::PlaylistItem> {
        let path = Path::new(&current.path);
        let (Some(directory), Some(info)) = (path.parent(), episode(path)) else {
            return vec![current.clone()];
        };
        let mut files = siblings(directory, &info.series).unwrap_or_default();
        if let Ok(removed) = self.removed_video_paths() {
            files.retain(|(file, _)| file == path || !removed.contains(file));
        }
        let mut known = HashMap::new();
        // Only numbered episodes of a matching show may extend across imported folders.
        // Release the database lock before checking availability on disk.
        if let Ok(records) = self.imported_video_paths() {
            let key = info.series.to_lowercase();
            for item in records {
                let file = PathBuf::from(&item.path);
                if file.parent() == Some(directory) {
                    known.entry(file).or_insert(item);
                } else if info.number.is_some()
                    && let Some(other) = episode(&file)
                    && other.number.is_some()
                    && other.series.to_lowercase() == key
                    && !known.contains_key(&file)
                    && playback::video_file(&file)
                {
                    known.insert(file.clone(), item);
                    files.push((file, other));
                }
            }
        }
        // Prefer the selected file for its episode and nearby copies over backups.
        files.sort_by(|(a, x), (b, y)| {
            x.number
                .cmp(&y.number)
                .then_with(|| (a != path).cmp(&(b != path)))
                .then_with(|| (a.parent() != Some(directory)).cmp(&(b.parent() != Some(directory))))
                .then_with(|| playback::natural_cmp(&a.to_string_lossy(), &b.to_string_lossy()))
        });
        files.dedup_by(|(_, a), (_, b)| a.number.is_some() && a.number == b.number);
        if !files.iter().any(|(file, _)| file == path) {
            return vec![current.clone()];
        }
        files
            .into_iter()
            .map(|(file, _)| {
                if file == path {
                    return current.clone();
                }
                known
                    .remove(&file)
                    .unwrap_or_else(|| playback::PlaylistItem {
                        title: file
                            .file_stem()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned(),
                        path: file.to_string_lossy().into_owned(),
                        source_id: None,
                    })
            })
            .collect()
    }

    fn imported_video_paths(&self) -> Result<Vec<playback::PlaylistItem>, AppError> {
        let db = self.connection()?;
        let mut query = db.prepare(
            "SELECT path_hint, title, id FROM sources WHERE kind='video' AND text_source IS NOT 'removed' AND path_hint IS NOT NULL ORDER BY imported_at DESC",
        )?;
        let rows = query.query_map([], |row| {
            let path: String = row.get(0)?;
            Ok(playback::PlaylistItem {
                path: dunce::simplified(Path::new(&path))
                    .to_string_lossy()
                    .into_owned(),
                title: row.get(1)?,
                source_id: Some(row.get(2)?),
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    // An explicit open or import can bring a video back. Discovering its siblings cannot.
    fn removed_video_paths(&self) -> Result<HashSet<PathBuf>, AppError> {
        let db = self.connection()?;
        let mut q = db.prepare(
            "SELECT path_hint FROM sources WHERE kind='video' AND text_source='removed' AND path_hint IS NOT NULL
             EXCEPT SELECT path_hint FROM sources WHERE kind='video' AND corpus_path IS NOT NULL"
        )?;
        Ok(q.query_map([], |row| Ok(PathBuf::from(row.get::<_, String>(0)?)))?
            .collect::<Result<_, _>>()?)
    }

    pub fn related_videos(&self, path: &str) -> Result<Option<RelatedVideos>, AppError> {
        let current = dunce::canonicalize(path)?;
        let Some(Episode { series, .. }) = episode(&current) else {
            return Ok(None);
        };
        let directory = current
            .parent()
            .ok_or_else(|| AppError::new("invalid_input", "视频目录不可用。"))?;
        let removed = self.removed_video_paths()?;
        let mut files: Vec<_> = siblings(directory, &series)?
            .into_iter()
            .map(|(file, _)| file)
            .filter(|file| *file == current || !removed.contains(file))
            .collect();
        files.sort_by(|a, b| playback::natural_cmp(&a.to_string_lossy(), &b.to_string_lossy()));
        let total = files.len();
        let mut paths = Vec::new();
        for file in &files {
            if file == &current {
                continue;
            }
            let source = self.video_source_at(file)?;
            if !self.watch_import_ready(source.as_ref().map(|s| s.0.as_str()))? {
                paths.push(file.to_string_lossy().into_owned());
            }
        }
        if paths.is_empty() {
            return Ok(None);
        }
        Ok(Some(RelatedVideos {
            key: crate::vocabulary::digest(
                format!("{}\n{}", directory.display(), series.to_lowercase()).as_bytes(),
            ),
            series,
            directory: directory.to_string_lossy().into_owned(),
            total,
            all_paths: files.iter().map(|p| p.to_string_lossy().into_owned()).collect(),
            paths,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        corpus::file_hash,
        media::{ImportedMedia, Segment},
    };

    #[cfg(all(windows, feature = "desktop"))]
    #[test]
    #[ignore = "requires ffmpeg on PATH for sample generation and SVL_MEDIA_TOOLS for import"]
    fn watch_folder_imports_unnumbered_videos_together() {
        use crate::{application::{Application, Settings}, media::MediaTools, tasks::TaskManager};
        use std::{sync::{Arc, mpsc}, time::Duration};

        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("Talks");
        std::fs::create_dir_all(folder.join("More")).unwrap();
        let tools = MediaTools::bundled(std::env::var("SVL_MEDIA_TOOLS").unwrap());
        for (name, color) in [("Daily Tasks", "red"), ("More/Take Action", "blue")] {
            let file = folder.join(format!("{name}.mkv"));
            assert!(std::process::Command::new("ffmpeg")
                .args(["-v", "error", "-f", "lavfi", "-i", &format!("color={color}:s=64x64"),
                    "-f", "lavfi", "-i", "anullsrc", "-t", "2", "-c:v", "mpeg4", "-c:a", "aac"])
                .arg(&file).status().unwrap().success());
            std::fs::write(file.with_extension("en.srt"),
                format!("1\n00:00:00,000 --> 00:00:01,000\nThe color is {color}.\n")).unwrap();
        }
        let store = Arc::new(Store::open(root.path().join("Data")).unwrap());
        let items = store.playlist_items(&[folder.display().to_string()]).unwrap();
        assert_eq!(items.len(), 2);
        let (tx, rx) = mpsc::channel();
        let tasks = TaskManager::new(store.clone(), Arc::new(move |task| {
            if task.terminal() { tx.send(task.clone()).unwrap(); }
        }));
        let app = Application::new(store, tasks, Settings { tools, ..Default::default() });
        app.import_watch_folder(&items, Some(root.path().into()), false).unwrap();
        let task = app.folder_import_for(&items[0].path).unwrap().unwrap();
        assert_eq!(app.folder_import_for(&items[1].path).unwrap().unwrap().id, task.id);
        let done = rx.recv_timeout(Duration::from_secs(30)).unwrap();
        assert_eq!(done.state, "succeeded", "{:?}", done.error);
        let result = done.result.unwrap();
        assert_eq!(result["sources"].as_array().unwrap().len(), 2, "{result}");
        assert_eq!(result["translationFiles"][0]["episodes"], 2);
        assert!(result["translationFiles"][0]["export"]["path"].is_string());
    }

    #[test]
    fn discovers_sibling_episodes_without_importing() {
        let root = tempfile::tempdir().unwrap();
        for name in [
            "Synthetic.Series.S01E01.mkv",
            "Synthetic.Series.S01E10.mp4",
            "Synthetic.Series.S01E02.mkv",
        ] {
            std::fs::write(root.path().join(name), b"synthetic filename fixture").unwrap();
        }
        let store = Store::open(root.path().join("Data")).unwrap();
        let result = store
            .related_videos(
                root.path()
                    .join("Synthetic.Series.S01E01.mkv")
                    .to_str()
                    .unwrap(),
            )
            .unwrap()
            .unwrap();
        assert_eq!(result.series, "Synthetic Series");
        assert_eq!(result.total, 3);
        assert_eq!(
            result
                .paths
                .iter()
                .map(|p| Path::new(p).file_name().unwrap().to_str().unwrap())
                .collect::<Vec<_>>(),
            ["Synthetic.Series.S01E02.mkv", "Synthetic.Series.S01E10.mp4"]
        );
        assert!(store.sources().unwrap().is_empty());
        let tasks: i64 = store
            .connection()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get(0))
            .unwrap();
        assert_eq!(tasks, 0);
    }

    #[test]
    fn reuses_legacy_episode_imports() {
        use crate::{application::Application, tasks::TaskManager};
        use std::{sync::{Arc, mpsc}, time::Duration};

        let root = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(root.path().join("Data")).unwrap());
        let current = root.path().join("Synthetic Series S01E01.mkv");
        let sibling = root.path().join("Synthetic Series S01E02.mkv");
        let new_episode = root.path().join("Synthetic Series S01E03.mkv");
        let audio = store.root().join("jobs/legacy-audio.m4a");
        let corpus = store.root().join("jobs/legacy-corpus.json");
        std::fs::write(&audio, b"synthetic original audio").unwrap();
        let mut offline_paths = Vec::new();
        let mut source_ids = Vec::new();
        for (index, path) in [&current, &sibling, &new_episode].into_iter().enumerate() {
            let title = path.file_stem().unwrap().to_string_lossy().into_owned();
            std::fs::write(path, title.as_bytes()).unwrap();
            let path = dunce::canonicalize(path).unwrap();
            if index == 2 {
                let related = store
                    .related_videos(current.to_str().unwrap())
                    .unwrap()
                    .unwrap();
                assert_eq!(related.total, 3);
                assert_eq!(related.paths, [path.to_string_lossy().into_owned()]);
                offline_paths = related.all_paths;
            }
            let imported = ImportedMedia {
                title,
                duration_ms: 1500,
                audio_path: audio.clone(),
                audio_stream: 1,
                subtitle_stream: Some(2),
                text_source: "pgs_ocr".into(),
                warnings: vec![],
                segments: vec![Segment {
                    location_key: "0-1000".into(),
                    text: format!("Keep the original line for episode {}.", index + 1),
                    start_ms: 0,
                    end_ms: 1000,
                }],
            };
            std::fs::write(&corpus, serde_json::to_vec(&imported).unwrap()).unwrap();
            let source = store
                .install_corpus(&path, &file_hash(&path).unwrap(), &imported, &corpus)
                .unwrap();
            assert!(store.subtitle_bundle(&source.id).unwrap().is_none());
            assert!(store.watch_import_ready(Some(&source.id)).unwrap());
            let media = store.watch_media(path.to_str(), None).unwrap();
            assert_eq!(media.source_id.as_deref(), Some(source.id.as_str()));
            assert_eq!(media.examples[0].text, imported.segments[0].text);
            assert_eq!(media.audio_stream, Some(imported.audio_stream));
            source_ids.push(source.id);
        }

        assert!(
            store
                .related_videos(current.to_str().unwrap())
                .unwrap()
                .is_none()
        );
        assert_eq!(store.sources().unwrap().len(), 3);

        // The pending episode finished after discovery. Export all three from the
        // selected snapshot, including the playing file, without running media tools.
        let (tx, rx) = mpsc::channel();
        let tasks = TaskManager::new(store.clone(), Arc::new(move |task| {
            if task.terminal() {
                tx.send(task.clone()).unwrap();
            }
        }));
        let app = Application::new(store.clone(), tasks, Default::default());
        app.import_with_translation(
            offline_paths, uuid::Uuid::new_v4().to_string(), None, Some(root.path().into()), false,
        ).unwrap();
        let done = rx.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(done.state, "succeeded", "{:?}", done.error);
        let result = done.result.unwrap();
        let files = result["translationFiles"].as_array().unwrap();
        assert_eq!(files.len(), 1);
        let path = files[0]["export"]["path"].as_str().unwrap();
        let doc: serde_json::Value = serde_json::from_reader(std::fs::File::open(path).unwrap()).unwrap();
        let episodes = doc["episodes"].as_array().unwrap();
        assert_eq!(episodes.len(), source_ids.len());
        let mut answers = Vec::new();
        for (index, (episode, id)) in episodes.iter().zip(&source_ids).enumerate() {
            assert_eq!(episode["sourceId"].as_str(), Some(id.as_str()));
            assert!(store.source(id).unwrap().offline_translation);
            answers.push(serde_json::json!({
                "sourceId": id,
                "items":[{"id":episode["items"][0]["id"], "zh":format!("第{}集原句。", index + 1)}]
            }));
        }
        answers.reverse();
        let reply = root.path().join("translated.json");
        let result = serde_json::json!({"format":doc["format"], "episodes":answers});
        std::fs::write(&reply, serde_json::to_vec(&result).unwrap()).unwrap();
        assert_eq!(store.import_translation(&reply, false).unwrap().sentences, 3);
        for (index, id) in source_ids.iter().enumerate() {
            let media = store.watch_media(None, Some(id)).unwrap();
            let line = store.watch_context(&media, 500, 0, 1).unwrap().unwrap();
            assert_eq!(line.translation, format!("第{}集原句。", index + 1));
        }
    }
}
