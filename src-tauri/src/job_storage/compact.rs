//! Retire reproducible desktop episode assets after verifying the original.
use super::*;
use crate::{
    corpus,
    media::{self, MediaTools},
};
use std::sync::{RwLock, atomic::AtomicBool};

struct Episode {
    id: String,
    video: PathBuf,
    corpus: PathBuf,
    audio: PathBuf,
    fingerprint: String,
}

pub(crate) fn run(
    store: &Store,
    tools: &MediaTools,
    files: &RwLock<()>,
    shutdown: &AtomicBool,
) -> Result<(), AppError> {
    let root = root(store)?;
    let episodes = store.connection()?.prepare(
        "SELECT id,path_hint,corpus_path,audio_path,fingerprint FROM sources
         WHERE kind='video' AND path_hint IS NOT NULL AND corpus_path IS NOT NULL AND audio_path IS NOT NULL"
    )?.query_map([], |r| Ok(Episode {
        id:r.get(0)?, video:r.get::<_,String>(1)?.into(), corpus:r.get::<_,String>(2)?.into(),
        audio:r.get::<_,String>(3)?.into(), fingerprint:r.get(4)?
    }))?.collect::<Result<Vec<_>,_>>()?;
    for episode in episodes {
        if shutdown.load(std::sync::atomic::Ordering::Relaxed) {
            break;
        }
        if let Err(e) = episode.compact(store, tools, files, &root, shutdown) {
            eprintln!("[episode-storage] {} 清理已延后：{e}", episode.id);
        }
    }
    Ok(())
}

impl Episode {
    fn compact(
        &self,
        store: &Store,
        tools: &MediaTools,
        files: &RwLock<()>,
        root: &Path,
        shutdown: &AtomicBool,
    ) -> Result<(), AppError> {
        let digest = vocabulary::digest(self.id.as_bytes());
        let dir = root.join("corpora").join(format!("source-{digest}"));
        if self.corpus.parent() != Some(&dir)
            || !self.video.is_absolute()
            || self.video.starts_with(root)
        {
            return Ok(());
        }
        owned_path(root, &self.corpus)?;
        let legacy = self.audio != self.video;
        if legacy && (self.audio.parent() != Some(&dir) || !generated_audio(&self.audio)) {
            return Ok(());
        }
        let bundle = store.subtitle_bundle(&self.id)?;
        let hash = bundle
            .as_ref()
            .map_or(self.fingerprint.as_str(), |b| b.media_sha256.as_str());
        if !hex(hash) {
            return Ok(());
        }
        let sub = root.join("subtitles").join(hash);
        // Interrupted deletion can leave the old file after the DB switch.
        let audio_files = fs::read_dir(&dir)?
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| generated_audio(p))
            .collect::<Vec<_>>();
        let mut images = Vec::new();
        if let Some(b) = &bundle {
            for a in &b.assets {
                if a.origin != "embedded" || a.format != "hdmv_pgs_subtitle" {
                    continue;
                }
                let Some(index) = a.stream_index else {
                    continue;
                };
                let mut names = vec![format!("track-{index}.sup")];
                if hex(&a.sha256) {
                    names.push(format!("{}.sup", a.sha256));
                }
                for name in names {
                    let path = sub.join(name);
                    if path.is_file() {
                        images.push((index, path));
                    }
                }
            }
        }
        if !legacy && images.is_empty() && audio_files.is_empty() {
            return Ok(());
        }
        // No DB connection or task lease during video reads.
        let stamp = corpus::video_stamp(&self.video)?;
        if corpus::file_hash_until(&self.video, || {
            shutdown.load(std::sync::atomic::Ordering::Relaxed)
        })? != hash
        {
            return Ok(());
        }
        let probe = media::probe(tools, &self.video, shutdown)?;
        let document: Value = serde_json::from_reader(fs::File::open(&self.corpus)?)?;
        let imported: ImportedMedia = serde_json::from_value(document.clone())?;
        if !probe
            .streams
            .iter()
            .any(|s| s.codec_type == "audio" && s.index == imported.audio_stream)
            || images.iter().any(|(i, _)| {
                !probe
                    .streams
                    .iter()
                    .any(|s| s.index == *i && s.codec_name == "hdmv_pgs_subtitle")
            })
        {
            return Ok(());
        }
        let _lease = files.write().map_err(|_| error("文件维护锁不可用"))?;
        let _guard = store
            .subtitle_guard
            .lock()
            .map_err(|_| error("字幕维护锁不可用"))?;
        if stamp != corpus::video_stamp(&self.video)? {
            return Ok(());
        }
        if !store.connection()?.query_row(
            "SELECT EXISTS(SELECT 1 FROM sources WHERE id=? AND path_hint=? AND corpus_path=? AND audio_path=?)",
            params![self.id,self.video.to_string_lossy(),self.corpus.to_string_lossy(),self.audio.to_string_lossy()],
            |r|r.get::<_,bool>(0))? {return Ok(());}
        if legacy {
            let (_, new_path, _) = publish_document(store, &self.id, document, &self.video)?;
            if store.connection()?.execute(
                "UPDATE sources SET corpus_path=?,audio_path=path_hint WHERE id=? AND path_hint=? AND corpus_path=? AND audio_path=?",
                params![new_path.to_string_lossy(),self.id,self.video.to_string_lossy(),self.corpus.to_string_lossy(),self.audio.to_string_lossy()])? != 1 {return Ok(());}
            discard_episode_files(store, &self.id, &self.corpus.to_string_lossy(), None, None);
        }
        for path in audio_files
            .into_iter()
            .chain(images.into_iter().map(|(_, p)| p))
        {
            owned_path(root, &path)?;
            if path.is_file() && !store.connection()?.query_row(
                "SELECT EXISTS(SELECT 1 FROM sources WHERE ?1 IN (path_hint,corpus_path,audio_path))",
                [path.to_string_lossy().as_ref()], |r|r.get::<_,bool>(0))? {
                fs::remove_file(path)?;
            }
        }
        Ok(())
    }
}

fn generated_audio(path: &Path) -> bool {
    path.file_name()
        .and_then(|s| s.to_str())
        .and_then(|n| n.strip_prefix("audio-"))
        .and_then(|n| n.strip_suffix(".m4a"))
        .is_some_and(hex)
}

#[cfg(test)]
#[test]
#[ignore = "requires ffmpeg and ffprobe"]
fn compact_episode_and_cut_original_clip() {
    let tmp = tempfile::tempdir().unwrap();
    let folder = dunce::canonicalize(tmp.path()).unwrap();
    let store = Store::open(folder.join("Data")).unwrap();
    let tools = MediaTools::development(&folder);
    let flag = AtomicBool::new(false);
    // Synthetic display composition (clear) followed by end of display set.
    let sup =
        b"PG\0\0\0\0\0\0\0\0\x16\0\x0b\x07\x80\x04\x38\x10\0\0\x80\0\0\0PG\0\0\0\0\0\0\0\0\x80\0\0";
    fs::write(folder.join("test.sup"), sup).unwrap();
    fs::write(
        folder.join("test.srt"),
        "1\n00:00:00,100 --> 00:00:01,200\nSteady growth.\n\n",
    )
    .unwrap();
    assert!(
        std::process::Command::new(&tools.ffmpeg)
            .current_dir(&folder)
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=s=32x32:d=2",
                "-f",
                "lavfi",
                "-i",
                "sine=duration=2",
                "-i",
                "test.srt",
                "-f",
                "sup",
                "-i",
                "test.sup",
                "-map",
                "0",
                "-map",
                "1",
                "-map",
                "2",
                "-map",
                "3",
                "-c:v",
                "mpeg4",
                "-c:a",
                "aac",
                "-c:s",
                "copy",
                "-metadata:s:s:0",
                "language=eng",
                "episode.mkv"
            ])
            .status()
            .unwrap()
            .success()
    );
    let video = folder.join("episode.mkv");
    let hash = corpus::file_hash(&video).unwrap();
    let job = store.root().join("jobs/episode");
    let mut data = media::import_media(&tools, &video, &job, false, &flag, &|_, _, _| {}).unwrap();
    let mut bundle = crate::subtitles::prepare_local(
        &tools,
        &video,
        store.root(),
        &hash,
        None,
        &flag,
        &|_, _, _| {},
    )
    .unwrap();
    assert_eq!(data.audio_path, video);
    let image = bundle
        .assets
        .iter_mut()
        .find(|a| a.stream_index == Some(3))
        .unwrap();
    assert!(image.relative_path.is_empty());
    // Recreate the previous publication format and exercise the startup transition.
    image.sha256 = vocabulary::digest(sup);
    image.relative_path = format!("subtitles/{hash}/{}.sup", image.sha256);
    let saved = store.root().join(&image.relative_path);
    fs::write(&saved, sup).unwrap();
    data.audio_path = job.join("audio.m4a");
    fs::write(&data.audio_path, b"legacy audio").unwrap();
    let src = store
        .install_corpus(&video, &hash, &data, &job.join("corpus.json"))
        .unwrap();
    store.save_subtitle_bundle(&src.id, &bundle).unwrap();
    let old: String = store
        .connection()
        .unwrap()
        .query_row(
            "SELECT audio_path FROM sources WHERE id=?",
            [&src.id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(Path::new(&old).is_file());
    run(&store, &tools, &RwLock::new(()), &flag).unwrap();
    assert!(!saved.exists() && !Path::new(&old).exists());
    assert_eq!(store.cached_source(&hash).unwrap().unwrap().id, src.id);
    let example: String = store
        .connection()
        .unwrap()
        .query_row(
            "SELECT id FROM examples WHERE source_id=?",
            [&src.id],
            |r| r.get(0),
        )
        .unwrap();
    let clip = store.ensure_clip(&tools, &src.id, &example, &flag).unwrap();
    assert!(store.media_file(&clip.id).unwrap().is_file());
}
