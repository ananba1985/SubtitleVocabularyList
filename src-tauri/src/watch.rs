//! Playback's local data adapter. Uses the same examples, translations and collection transaction.
use crate::{
    corpus::CandidateExample,
    error::AppError,
    media::ImportedMedia,
    store::Store,
    vocabulary::{self, CollectionInput, CollectionResult},
};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WatchContext {
    pub revision: u64,
    pub source_id: String,
    pub example_id: String,
    pub text: String,
    pub translation: String,
    pub translation_revision: String,
    pub start_ms: i64,
    pub end_ms: i64,
    pub text_source: String,
    pub previous: bool,
    pub location_key: String,
    pub media_sha256: String,
    pub audio_stream: Option<usize>,
    pub precise_timing: bool,
    pub subtitle_start_ms: i64,
    pub subtitle_end_ms: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WatchClipRange {
    pub start_ms: i64,
    pub end_ms: i64,
}

impl WatchContext {
    /// Only a manual draft gets this interval; the paused OCR snapshot stays text-only.
    pub fn with_manual_clip(
        &self,
        range: &WatchClipRange,
        duration_ms: i64,
    ) -> Result<Self, AppError> {
        if self.text_source != "frame_ocr" || self.precise_timing {
            return Err(AppError::new(
                "invalid_input",
                "当前原句已有字幕区间，无需选择 OCR 原声区间。",
            ));
        }
        if range.start_ms < 0 || range.end_ms <= range.start_ms || range.end_ms > duration_ms {
            return Err(AppError::new(
                "invalid_input",
                "请在视频时长内选择有效的原声起止位置。",
            ));
        }
        if self.audio_stream.is_none() {
            return Err(AppError::new(
                "resource_missing",
                "当前没有可提取的音轨，可仅保存文字。",
            ));
        }
        let mut draft = self.clone();
        draft.example_id.clear();
        draft.start_ms = range.start_ms;
        draft.end_ms = range.end_ms;
        draft.location_key = format!(
            "{}:manual-clip:{}:{}",
            self.location_key, range.start_ms, range.end_ms
        );
        draft.precise_timing = true;
        Ok(draft)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WatchProgress {
    pub source_id: Option<String>,
    pub path: String,
    pub position: f64,
    pub subtitle_id: Option<i64>,
    #[serde(default)]
    pub subtitle_selection_manual: Option<bool>,
    pub audio_id: Option<i64>,
    pub subtitle_delay: f64,
    #[serde(default)]
    pub secondary_subtitle_id: Option<i64>,
    #[serde(default)]
    pub external_subtitles: Vec<String>,
}

/// Decoder hints only. Learning data is bound after the video digest is verified.
pub struct WatchTarget {
    pub preview: Option<WatchClipRange>,
    pub source_id: Option<String>,
    pub path: PathBuf,
    pub title: String,
    pub subtitle_stream: Option<usize>,
    pub audio_stream: Option<usize>,
    fingerprint: String,
    text_source: String,
    imported: Option<ImportedMedia>,
}

pub struct WatchMedia {
    pub source_id: Option<String>,
    pub path: PathBuf,
    pub title: String,
    pub subtitle_stream: Option<usize>,
    pub audio_stream: Option<usize>,
    pub text_source: String,
    pub examples: Vec<CandidateExample>,
    pub subtitles: Option<crate::subtitles::SubtitleBundle>,
    pub media_sha256: String,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct WatchClip {
    pub path: String,
    pub stream: Option<usize>,
}

impl Store {
    pub(crate) fn watch_import_ready(&self, source_id: Option<&str>) -> Result<bool, AppError> {
        let Some(id) = source_id else { return Ok(false) };
        let fingerprint: String = self.connection()?.query_row(
            "SELECT fingerprint FROM sources WHERE id=? AND kind='video'",
            [id],
            |r| r.get(0),
        )?;
        // Older imports already have usable examples and audio without a separate subtitle bundle.
        Ok(self.cached_source(&fingerprint)?.is_some())
    }

    pub fn watch_media(
        &self,
        path: Option<&str>,
        source_id: Option<&str>,
    ) -> Result<WatchMedia, AppError> {
        self.verify_watch_target(self.watch_target(path, source_id)?, || false)
    }

    pub(crate) fn watch_target(
        &self,
        path: Option<&str>,
        source_id: Option<&str>,
    ) -> Result<WatchTarget, AppError> {
        let source_id = if let Some(id) = source_id {
            Some(id.to_owned())
        } else if let Some(path) = path {
            self.video_source_at(Path::new(path))?.map(|s| s.0)
        } else {
            None
        };
        let record: Option<(String, String, String, String, Option<String>, String)> = {
            let db = self.connection()?;
            if let Some(id) = &source_id {
                db.query_row("SELECT id,path_hint,title,fingerprint,corpus_path,COALESCE(text_source,'') FROM sources WHERE id=? AND kind='video'", [id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?))).optional()?
            } else {
                None
            }
        };
        if source_id.is_some() && record.is_none() {
            return Err(AppError::new("not_found", "未找到该剧集，请重新选择。"));
        }
        // The decoder's current path takes precedence over a saved source hint.
        let file = path
            .or_else(|| record.as_ref().map(|r| r.1.as_str()))
            .ok_or_else(|| AppError::new("invalid_input", "请先选择本地视频。"))?;
        let file = dunce::canonicalize(file).map_err(|_| {
            AppError::new(
                "resource_missing",
                "视频文件已移动或不可用，请重新选择原视频。",
            )
        })?;
        if !file.is_file() {
            return Err(AppError::new("invalid_input", "请选择视频文件。"));
        }
        let (title, fingerprint, corpus, text_source) = match record {
            Some((_, _, title, fingerprint, corpus, text_source)) => {
                (title, fingerprint, corpus, text_source)
            }
            None => (
                file.file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                String::new(),
                None,
                "subtitle".into(),
            ),
        };
        let imported = corpus
            .and_then(|p| std::fs::File::open(p).ok())
            .and_then(|f| serde_json::from_reader::<_, ImportedMedia>(f).ok());
        Ok(WatchTarget {
            preview: None,
            source_id,
            path: file,
            title,
            subtitle_stream: imported.as_ref().and_then(|v| v.subtitle_stream),
            audio_stream: imported.as_ref().map(|v| v.audio_stream),
            fingerprint,
            text_source,
            imported,
        })
    }

    pub(crate) fn verify_watch_target(
        &self,
        target: WatchTarget,
        cancelled: impl Fn() -> bool,
    ) -> Result<WatchMedia, AppError> {
        let WatchTarget {
            preview: _,
            source_id,
            path: file,
            title,
            subtitle_stream,
            audio_stream,
            fingerprint,
            text_source,
            imported,
        } = target;
        let media_sha256 = crate::corpus::file_hash_until(&file, cancelled)?;
        let (subtitles, examples) = if let Some(id) = &source_id {
            let subtitles = self.subtitle_bundle(id)?;
            let matches = if let Some(bundle) = &subtitles {
                bundle.media_sha256 == media_sha256
            } else {
                fingerprint == media_sha256
                    || imported.as_ref().is_some_and(|data| {
                        crate::subtitles::legacy_fingerprint_matches(
                            &fingerprint,
                            &media_sha256,
                            &file,
                            data,
                        )
                    })
            };
            if !matches {
                return Err(AppError::new(
                    "conflict",
                    "视频内容与导入资料不一致，请重新导入后再使用原句译文。",
                ));
            }
            let examples = {
                let db = self.connection()?;
                let mut q = db.prepare("SELECT id,text,start_ms,end_ms,revision FROM examples WHERE source_id=? AND archived=0 AND start_ms IS NOT NULL AND end_ms IS NOT NULL ORDER BY start_ms,end_ms,id")?;
                q.query_map([&id], |r| {
                    Ok(CandidateExample {
                        id: r.get(0)?,
                        text: r.get(1)?,
                        start_ms: r.get(2)?,
                        end_ms: r.get(3)?,
                        revision: r.get(4)?,
                        decision: None,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?
            };
            (subtitles, examples)
        } else {
            (None, Vec::new())
        };
        Ok(WatchMedia {
            source_id,
            path: file,
            title,
            subtitle_stream,
            audio_stream,
            text_source,
            examples,
            subtitles,
            media_sha256,
        })
    }

    pub fn watch_context(
        &self,
        media: &WatchMedia,
        position_ms: i64,
        subtitle_delay_ms: i64,
        revision: u64,
    ) -> Result<Option<WatchContext>, AppError> {
        let subtitle_time = position_ms - subtitle_delay_ms;
        let example = media
            .examples
            .iter()
            .find(|e| e.start_ms <= subtitle_time && subtitle_time < e.end_ms)
            .or_else(|| {
                media
                    .examples
                    .iter()
                    .rev()
                    .find(|e| e.end_ms <= subtitle_time && subtitle_time - e.end_ms <= 3000)
            });
        let Some(e) = example else { return Ok(None) };
        let translation = media
            .subtitles
            .as_ref()
            .and_then(|b| b.translation(e.start_ms, e.end_ms))
            .or(self.sentence_translation(&e.text)?)
            .unwrap_or_default();
        Ok(Some(WatchContext {
            revision,
            source_id: media.source_id.clone().unwrap_or_default(),
            example_id: e.id.clone(),
            text: e.text.clone(),
            translation_revision: vocabulary::digest(translation.as_bytes()),
            translation,
            start_ms: e.start_ms,
            end_ms: e.end_ms,
            text_source: media.text_source.clone(),
            previous: subtitle_time >= e.end_ms,
            location_key: String::new(),
            media_sha256: media.media_sha256.clone(),
            audio_stream: media.audio_stream,
            precise_timing: true,
            subtitle_start_ms: e.start_ms,
            subtitle_end_ms: e.end_ms,
        }))
    }

    /// Current decoder text is authoritative; importing the whole episode is optional.
    pub fn watch_text_context(
        &self,
        media: &WatchMedia,
        raw: &str,
        start_ms: i64,
        end_ms: i64,
        revision: u64,
        track: &str,
        audio_stream: Option<usize>,
        alignment: Option<(i64, i64)>,
    ) -> Result<Option<WatchContext>, AppError> {
        let Some(text) = crate::subtitles::english_text(raw) else {
            return Ok(None);
        };
        if text.chars().count() > 4000 || start_ms < 0 || end_ms <= start_ms {
            return Ok(None);
        }
        let indexed = media.examples.iter().find(|e| {
            e.text == text && (e.start_ms - start_ms).abs() < 80 && (e.end_ms - end_ms).abs() < 80
        });
        let (cue_start, cue_end) = alignment.unwrap_or((start_ms, end_ms));
        let translation = media
            .subtitles
            .as_ref()
            .and_then(|b| b.translation(cue_start, cue_end))
            .or(self.sentence_translation(&text)?)
            .or_else(|| crate::subtitles::chinese_text(raw))
            .unwrap_or_default();
        Ok(Some(WatchContext {
            revision,
            source_id: media.source_id.clone().unwrap_or_default(),
            example_id: indexed.map(|e| e.id.clone()).unwrap_or_default(),
            location_key: format!(
                "watch:{track}:{start_ms}:{end_ms}:{}",
                vocabulary::digest(text.as_bytes())
            ),
            media_sha256: media.media_sha256.clone(),
            audio_stream,
            precise_timing: true,
            subtitle_start_ms: cue_start,
            subtitle_end_ms: cue_end,
            text,
            translation_revision: vocabulary::digest(translation.as_bytes()),
            translation,
            start_ms: indexed.map(|e| e.start_ms).unwrap_or(start_ms),
            end_ms: indexed.map(|e| e.end_ms).unwrap_or(end_ms),
            text_source: "player_text".into(),
            previous: false,
        }))
    }

    /// Called only for an explicit collection draft or an accepted automatic save.
    pub fn bind_watch_context(
        &self,
        path: &str,
        title: &str,
        context: &WatchContext,
    ) -> Result<WatchContext, AppError> {
        self.bind_watch_context_inner(path,title,context,None)
    }

    /// The URI adapter has already checked this content hash in the active media session.
    pub(crate) fn bind_watch_context_verified(&self,path:&str,title:&str,context:&WatchContext,verified_hash:&str) -> Result<WatchContext,AppError> {
        self.bind_watch_context_inner(path,title,context,Some(verified_hash))
    }

    fn bind_watch_context_inner(
        &self,
        path: &str,
        title: &str,
        context: &WatchContext,
        verified_hash: Option<&str>,
    ) -> Result<WatchContext, AppError> {
        let mut bound = context.clone();
        if bound.source_id.is_empty() || bound.example_id.is_empty() {
            self.bind_watch_example(&mut bound, path, title, verified_hash)?;
        }
        self.save_watch_clip(&bound, path)?;
        if !bound.translation.is_empty() {
            self.save_sentence_translation(
                &bound.text,
                &bound.translation,
                "subtitle://player",
                "播放器字幕",
            )?;
        }
        Ok(bound)
    }

    fn bind_watch_example(
        &self,
        bound: &mut WatchContext,
        path: &str,
        title: &str,
        verified_hash: Option<&str>,
    ) -> Result<(), AppError> {
        let matches = match verified_hash {
            Some(hash) => hash == bound.media_sha256,
            None => crate::corpus::file_hash(std::path::Path::new(path))? == bound.media_sha256,
        };
        if !matches {
            return Err(AppError::new(
                "conflict",
                "视频内容已变化，请重新打开后收录。",
            ));
        }
        if bound.source_id.is_empty() {
            bound.source_id = self.add_source(&vocabulary::SourceInput {
                kind: "video".into(),
                title: title.into(),
                fingerprint: bound.media_sha256.clone(),
                path_hint: Some(path.into()),
                duration_ms: None,
            })?;
        }
        let db = self.connection()?;
        bound.example_id = vocabulary::insert_example(
            &db,
            &vocabulary::ExampleInput {
                text: bound.text.clone(),
                source_id: Some(bound.source_id.clone()),
                location_key: bound.location_key.clone(),
                start_ms: bound.precise_timing.then_some(bound.start_ms),
                end_ms: bound.precise_timing.then_some(bound.end_ms),
                ..Default::default()
            },
            chrono::Utc::now().timestamp_millis(),
        )?;
        db.execute("UPDATE sources SET audio_path=COALESCE(audio_path,?),text_source=COALESCE(text_source,?) WHERE id=?",
            rusqlite::params![path,bound.text_source,bound.source_id])?;
        Ok(())
    }

    fn save_watch_clip(&self, context: &WatchContext, path: &str) -> Result<(), AppError> {
        if context.precise_timing {
            self.connection()?.execute("INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
                rusqlite::params![format!("watch:clip:{}", context.example_id), serde_json::to_string(&WatchClip { path: path.into(), stream: context.audio_stream })?])?;
        }
        Ok(())
    }

    pub fn watch_progress(&self) -> Result<Option<WatchProgress>, AppError> {
        let value: Option<String> = self
            .connection()?
            .query_row(
                "SELECT value_json FROM settings WHERE key='watch:progress'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        value.map(|s| Ok(serde_json::from_str(&s)?)).transpose()
    }
    pub fn save_watch_progress(&self, value: &WatchProgress) -> Result<(), AppError> {
        let mut db = self.connection()?;
        let tx = db.transaction()?;
        let json = serde_json::to_string(value)?;
        for key in [
            "watch:progress".to_owned(),
            format!(
                "watch:progress:{}",
                crate::vocabulary::digest(value.path.as_bytes())
            ),
        ] {
            tx.execute("INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json", rusqlite::params![key, json])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn watch_receipt(
        &self,
        context: &WatchContext,
    ) -> Result<Option<CollectionResult>, AppError> {
        let value: Option<String> = self
            .connection()?
            .query_row(
                "SELECT result_json FROM collection_actions WHERE operation_id=?",
                [operation_id(context)],
                |r| r.get(0),
            )
            .optional()?;
        value.map(|s| Ok(serde_json::from_str(&s)?)).transpose()
    }

    pub fn watch_collect(
        &self,
        context: &WatchContext,
        asset: Option<&str>,
    ) -> Result<CollectionResult, AppError> {
        if context.translation.trim().is_empty() {
            return Err(AppError::new(
                "invalid_data",
                "没有已保存的完整译文，未自动收录。",
            ));
        }
        let mut example = if context.precise_timing {
            crate::application::example_input_from_corpus(
                self,
                &context.source_id,
                &context.example_id,
                &context.translation,
            )?
        } else {
            let (text, location_key) = self.connection()?.query_row(
                "SELECT text,location_key FROM examples WHERE id=? AND source_id=?",
                rusqlite::params![context.example_id, context.source_id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )?;
            vocabulary::ExampleInput {
                text,
                location_key,
                context_meaning: context.translation.clone(),
                source_id: Some(context.source_id.clone()),
                ..Default::default()
            }
        };
        let translation = self
            .subtitle_bundle(&context.source_id)?
            .filter(|_| context.precise_timing)
            .and_then(|b| b.translation(context.subtitle_start_ms, context.subtitle_end_ms))
            .or(self.sentence_translation(&context.text)?);
        if example.text != context.text
            || translation.as_deref() != Some(context.translation.as_str())
        {
            return Err(AppError::new(
                "conflict",
                "原句或译文已更新，请重新暂停查看。",
            ));
        }
        if let Some(id) = asset {
            example.media_asset_ids.push(id.into());
        }
        let matches = self.find_entries("sentence", &context.text)?;
        if matches.len() > 1 {
            return Err(AppError::new(
                "conflict",
                "存在多个同句词条，请手动选择合并目标。",
            ));
        }
        let input = CollectionInput {
            operation_id: operation_id(context),
            kind: "sentence".into(),
            text: context.text.clone(),
            meaning: context.translation.clone(),
            examples: vec![example],
            target_entry_id: matches.first().map(|v| v.id.clone()),
            expected_revision: matches.first().map(|v| v.revision),
        };
        let mut db = self.connection()?;
        let tx = db.transaction()?;
        // An already accepted automatic action remains idempotent even after an entry revision changes.
        let receipt: Option<String> = tx
            .query_row(
                "SELECT result_json FROM collection_actions WHERE operation_id=?",
                [&input.operation_id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(receipt) = receipt {
            return Ok(serde_json::from_str(&receipt)?);
        }
        let result = vocabulary::collect_auto_on(self.root(), &tx, &input)?;
        tx.commit()?;
        Ok(result)
    }
}

fn operation_id(context: &WatchContext) -> String {
    let key = vocabulary::digest(
        format!(
            "watch-pause-v1:{}:{}:{}",
            context.source_id,
            context.example_id,
            vocabulary::normalize(&context.text)
        )
        .as_bytes(),
    );
    format!(
        "{}-{}-{}-{}-{}",
        &key[..8],
        &key[8..12],
        &key[12..16],
        &key[16..20],
        &key[20..32]
    )
}

/// The clock is armed by visible, complete translation, never by pause or request arrival.
#[derive(Default)]
pub struct DisplayClock {
    visible_at: Option<Instant>,
    revision: u64,
}
impl DisplayClock {
    pub fn arm(&mut self, revision: u64, now: Instant) {
        if self.visible_at.is_none() {
            self.revision = revision;
            self.visible_at = Some(now);
        }
    }
    pub fn cancel(&mut self) {
        self.visible_at = None;
    }
    pub fn remaining(&self, revision: u64, now: Instant, seconds: u32) -> Option<f64> {
        (revision == self.revision)
            .then_some(self.visible_at)
            .flatten()
            .map(|at| {
                (Duration::from_secs(seconds as u64).as_secs_f64()
                    - now.saturating_duration_since(at).as_secs_f64())
                .max(0.0)
            })
    }
}
