use crate::{
    error::AppError,
    media::{self, ImportedMedia, MediaTools},
    store::Store,
    vocabulary::{self, AudioAsset, ExampleInput, SourceInput},
};
use chrono::Utc;
use regex::Regex;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::Read,
    path::{Path, PathBuf},
    sync::{OnceLock, atomic::AtomicBool},
};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SourceListItem {
    pub id: String,
    pub title: String,
    pub text_source: String,
    pub imported_at: i64,
    pub offline_translation: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SourceSummary {
    pub id: String,
    pub title: String,
    pub duration_ms: i64,
    pub text_source: String,
    pub example_count: i64,
    pub candidate_count: i64,
    pub imported_at: i64,
    #[serde(default)]
    pub offline_translation: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CandidateExample {
    pub id: String,
    pub text: String,
    pub start_ms: i64,
    pub end_ms: i64,
    pub decision: Option<String>,
    pub revision: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub key: String,
    pub text: String,
    pub kind: String,
    pub count: i64,
    pub handled_count: i64,
    pub example_count: i64,
    pub existing_entry_count: i64,
    pub is_known: bool,
}

pub struct CandidateVisibility {
    pub only_pending: bool,
    pub include_known: bool,
    pub only_uncollected: bool,
}

#[derive(Clone, Debug)]
struct Token {
    key: String,
    raw: String,
    kind: &'static str,
    start: usize,
    end: usize,
}

fn tokens(text: &str, dictionary: &crate::base_dictionary::BaseDictionary) -> Result<Vec<Token>, AppError> {
    static WORDS: OnceLock<Regex> = OnceLock::new();
    static HYPHENATED: OnceLock<Regex> = OnceLock::new();
    static ANNOTATIONS: OnceLock<Regex> = OnceLock::new();
    static PHRASES: OnceLock<Vec<Regex>> = OnceLock::new();
    let annotations =
        ANNOTATIONS.get_or_init(|| Regex::new(r"\[[^\]]*\]").expect("fixed annotation pattern"));
    let masked = annotations.replace_all(text, |capture: &regex::Captures<'_>| {
        " ".repeat(capture[0].len())
    });
    let words = WORDS
        .get_or_init(|| Regex::new(r"\p{Latin}+(?:['’]\p{Latin}+)*").expect("fixed word pattern"));
    let mut result: Vec<_> = words
        .find_iter(&masked)
        .map(|matched| Token {
            key: vocabulary::normalize(matched.as_str()),
            raw: matched.as_str().to_owned(),
            kind: "word",
            start: matched.start(),
            end: matched.end(),
        })
        .collect();
    // Subtitles may split a word for emphasis (e.g. "won-derful"). Join only
    // when the full spelling is known by the dictionary; retain original spans.
    let hyphenated = HYPHENATED.get_or_init(|| Regex::new(r"\p{Latin}+(?:-\p{Latin}+)+").expect("fixed hyphen pattern"));
    for matched in hyphenated.find_iter(&masked) {
        let key = vocabulary::normalize(&matched.as_str().replace('-', ""));
        if dictionary.explanation(&key)?.is_some() {
            result.retain(|token| token.end <= matched.start() || token.start >= matched.end());
            result.push(Token { key, raw: matched.as_str().to_owned(), kind: "word", start: matched.start(), end: matched.end() });
        }
    }
    let phrases = PHRASES.get_or_init(|| {
        [
            "look up",
            "give up",
            "find out",
            "get along",
            "take off",
            "pick up",
            "come up",
            "come on",
            "get over",
            "go on",
            "put on",
            "take care",
            "make sure",
            "a lot",
            "in fact",
            "of course",
            "used to",
            "hang out",
            "get rid of",
            "fall in love",
            "grow up",
            "turn down",
            "turn out",
            "look after",
            "check out",
            "put up with",
            "no way",
            "as long as",
            "at least",
            "right now",
            "kind of",
            "sort of",
            "by the way",
            "wait for",
            "take a look",
            "what about",
            "how about",
        ]
        .iter()
        .map(|phrase| {
            Regex::new(&format!(
                r"(?i)\b{}\b",
                phrase
                    .split_whitespace()
                    .map(regex::escape)
                    .collect::<Vec<_>>()
                    .join(r"\s+")
            ))
            .expect("fixed phrase pattern")
        })
        .collect()
    });
    for phrase in phrases {
        for matched in phrase.find_iter(&masked) {
            result.push(Token {
                key: vocabulary::normalize(matched.as_str()),
                raw: matched.as_str().to_owned(),
                kind: "phrase",
                start: matched.start(),
                end: matched.end(),
            });
        }
    }
    result.sort_by_key(|token| token.start);
    Ok(result)
}

pub fn file_hash(path: &Path) -> Result<String, AppError> {
    file_hash_until(path, || false)
}

pub(crate) fn file_hash_until(
    path: &Path,
    cancelled: impl Fn() -> bool,
) -> Result<String, AppError> {
    let mut file = std::fs::File::open(path)?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 128 * 1024];
    loop {
        if cancelled() {
            return Err(AppError::new("cancelled", "已停止校验当前视频。"));
        }
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

pub(crate) fn video_stamp(path: &Path) -> Result<(u64, std::time::SystemTime), AppError> {
    let meta = std::fs::metadata(path)?;
    Ok((meta.len(), meta.modified()?))
}

pub fn video_inputs(paths: &[String]) -> Result<Vec<PathBuf>, AppError> {
    let extensions = ["mkv", "mp4", "mov", "webm", "avi", "m4v"];
    let supported = |path: &Path| {
        path.extension().is_some_and(|extension| {
            extensions.contains(&extension.to_string_lossy().to_lowercase().as_str())
        })
    };
    let mut result = Vec::new();
    let mut seen = HashSet::new();
    for input in paths {
        let path = PathBuf::from(input);
        if path.is_dir() {
            for item in walkdir::WalkDir::new(&path).follow_links(false).into_iter() {
                let item = item.map_err(|error| AppError::new("io_error", error.to_string()))?;
                if item.file_type().is_file() && supported(item.path()) {
                    let canonical = item.path().canonicalize()?;
                    if seen.insert(canonical.clone()) {
                        result.push(canonical);
                    }
                }
            }
        } else {
            // Keep explicit files so a bad file gets an independent failure result.
            let path = if path.is_file() {
                path.canonicalize().unwrap_or(path)
            } else {
                path
            };
            if seen.insert(path.clone()) {
                result.push(path);
            }
        }
    }
    result.sort();
    if result.is_empty() {
        return Err(AppError::new(
            "invalid_input",
            "所选目录没有可导入的视频文件。",
        ));
    }
    Ok(result)
}

impl Store {
    pub(crate) fn video_source_at(&self, path: &Path) -> Result<Option<(String, String)>, AppError> {
        let canonical = path.canonicalize()?;
        let simple = dunce::simplified(&canonical).to_string_lossy();
        let native = canonical.to_string_lossy();
        Ok(self.connection()?.query_row(
            "SELECT id,title FROM sources WHERE kind='video' AND text_source IS NOT 'removed' AND path_hint IN (?,?) ORDER BY imported_at DESC LIMIT 1",
            params![simple, native], |r| Ok((r.get(0)?, r.get(1)?)),
        ).optional()?)
    }

    pub fn install_corpus(
        &self,
        input_path: &Path,
        fingerprint: &str,
        imported: &ImportedMedia,
        corpus_path: &Path,
    ) -> Result<SourceSummary, AppError> {
        self.install_corpus_with_translation(input_path, fingerprint, imported, corpus_path, false)
    }

    pub(crate) fn install_corpus_with_translation(
        &self,
        input_path: &Path,
        fingerprint: &str,
        imported: &ImportedMedia,
        corpus_path: &Path,
        offline: bool,
    ) -> Result<SourceSummary, AppError> {
        let id = self.add_source(&SourceInput {
            kind: "video".into(),
            title: imported.title.clone(),
            fingerprint: fingerprint.into(),
            path_hint: Some(dunce::simplified(input_path).to_string_lossy().to_string()),
            duration_ms: Some(imported.duration_ms),
        })?;
        let (imported, corpus_path) = crate::job_storage::publish_import(self, &id, imported, corpus_path)?;
        let now = Utc::now().timestamp_millis();
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let mut insert = transaction.prepare_cached(
            "INSERT OR IGNORE INTO occurrences(id,source_id,example_id,candidate_key,raw_text,token_start,token_end,kind) VALUES (?,?,?,?,?,?,?,?)",
        )?;
        let mut text = transaction.prepare_cached("SELECT text FROM examples WHERE id=?")?;
        for segment in &imported.segments {
            let example = ExampleInput {
                text: segment.text.replace("\r\n", "\n").replace('\r', "\n"),
                source_id: Some(id.clone()),
                location_key: segment.location_key.clone(),
                start_ms: Some(segment.start_ms),
                end_ms: Some(segment.end_ms),
                ..Default::default()
            };
            let example_id = vocabulary::insert_example(&transaction, &example, now)?;
            let saved_text: String = text.query_row([&example_id], |row| row.get(0))?;
            for token in tokens(&saved_text, &*self.base_dictionary()?)? {
                insert.execute(params![Uuid::new_v4().to_string(),id,example_id,token.key,token.raw,token.start as i64,token.end as i64,token.kind])?;
            }
        }
        drop(insert);
        drop(text);
        transaction.execute("UPDATE sources SET corpus_path=?,audio_path=?,text_source=?,imported_at=?,duration_ms=? WHERE id=?",params![corpus_path.to_string_lossy(),imported.audio_path.to_string_lossy(),imported.text_source,now,imported.duration_ms,id])?;
        // Publish the source and its preparation policy in the same transaction.
        if offline || self.pending_offline.contains(input_path) {
            crate::offline_translation::mark_offline(&transaction, &id)?;
        }
        transaction.commit()?;
        drop(connection);
        self.source(&id)
    }

    pub fn source(&self, id: &str) -> Result<SourceSummary, AppError> {
        let connection = self.connection()?;
        connection.query_row(
            "SELECT s.id,s.title,s.duration_ms,s.text_source,s.imported_at,
             (SELECT COUNT(*) FROM examples WHERE source_id=s.id AND archived=0),
             (SELECT COUNT(DISTINCT o.kind||':'||o.candidate_key) FROM occurrences o JOIN examples e ON e.id=o.example_id WHERE o.source_id=s.id AND e.archived=0),
             EXISTS(SELECT 1 FROM settings WHERE key=?2 || s.id)
             FROM sources s WHERE s.id=?1 AND s.corpus_path IS NOT NULL",
            params![id, crate::offline_translation::PREFIX],
            |row| Ok(SourceSummary {
                id: row.get(0)?, title: row.get(1)?, duration_ms: row.get(2)?,
                text_source: row.get(3)?, imported_at: row.get(4)?, example_count: row.get(5)?,
                candidate_count: row.get(6)?, offline_translation: row.get(7)?,
            }),
        ).optional()?.ok_or_else(|| AppError::new("not_found","剧集预习资料不存在。"))
    }

    pub(crate) fn active_episode_sources(&self, ids: Option<&[String]>) -> Result<Vec<(String, String)>, AppError> {
        Ok(self.source_catalog(ids)?.into_iter().map(|s| (s.id, s.title)).collect())
    }

    fn source_catalog(&self, ids: Option<&[String]>) -> Result<Vec<SourceListItem>, AppError> {
        let db = self.connection()?;
        // A new shared subtitle revision can create a new source. Only the active
        // Android study belongs to the URI, not its historical collected quotes.
        let mut query = db.prepare(
            "SELECT id,title,COALESCE(text_source,''),COALESCE(imported_at,0),
                    EXISTS(SELECT 1 FROM settings WHERE key=?3 || sources.id)
             FROM sources WHERE kind='video' AND corpus_path IS NOT NULL
             AND (?1 IS NULL OR id IN (SELECT value FROM json_each(?1)))
             AND (?2=0 OR id IN (SELECT json_extract(value_json,'$.sourceId')
                                  FROM settings WHERE key LIKE 'android.study:%'))
             ORDER BY imported_at DESC,id",
        )?;
        let selected = ids.map(serde_json::to_string).transpose()?;
        Ok(query
            .query_map(
                params![selected, cfg!(target_os = "android"), crate::offline_translation::PREFIX],
                |r| Ok(SourceListItem {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    text_source: r.get(2)?,
                    imported_at: r.get(3)?,
                    offline_translation: r.get(4)?,
                }),
            )?
            .collect::<Result<_, _>>()?)
    }

    pub fn sources(&self) -> Result<Vec<SourceListItem>, AppError> {
        self.source_catalog(None)
    }

    pub(crate) fn source_candidate_counts(&self, ids: &[String]) -> Result<Vec<(String, i64)>, AppError> {
        let db = self.connection()?;
        let mut query = db.prepare(
            "SELECT s.id, (SELECT COUNT(DISTINCT o.kind||':'||o.candidate_key)
                           FROM occurrences o JOIN examples e ON e.id=o.example_id
                           WHERE o.source_id=s.id AND e.archived=0)
             FROM sources s WHERE s.kind='video' AND s.corpus_path IS NOT NULL
             AND s.id IN (SELECT value FROM json_each(?1))",
        )?;
        Ok(query.query_map([serde_json::to_string(ids)?], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?)
    }

    pub fn cached_source(&self, fingerprint: &str) -> Result<Option<SourceSummary>, AppError> {
        let record: Option<(String, String, String)> = self.connection()?.query_row(
            "SELECT id,corpus_path,audio_path FROM sources WHERE kind='video' AND fingerprint=? AND corpus_path IS NOT NULL AND audio_path IS NOT NULL",
            [fingerprint], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?)),
        ).optional()?;
        if let Some((id, corpus, audio)) = record
            && [corpus, audio].iter().all(|path| {
                std::fs::metadata(path)
                    .is_ok_and(|metadata| metadata.is_file() && metadata.len() > 0)
            })
        {
            return self.source(&id).map(Some);
        }
        Ok(None)
    }

    pub(crate) fn rebind_cached_video(&self, id: &str, path: &Path) -> Result<(), AppError> {
        let path = dunce::simplified(path).to_string_lossy();
        self.connection()?.execute(
            "UPDATE sources SET audio_path=CASE WHEN audio_path=path_hint THEN ?1 ELSE audio_path END,path_hint=?1 WHERE id=?2 AND path_hint IS NOT ?1",
            params![path, id],
        )?;
        Ok(())
    }

    pub fn candidates(
        &self,
        source_id: &str,
        search: &str,
        kind: &str,
        only_pending: bool,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<Candidate>, AppError> {
        self.candidate_page(
            source_id,
            search,
            kind,
            CandidateVisibility {
                only_pending,
                include_known: false,
                only_uncollected: false,
            },
            offset,
            limit,
        )
    }

    pub fn candidate_page(
        &self,
        source_id: &str,
        search: &str,
        kind: &str,
        visibility: CandidateVisibility,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<Candidate>, AppError> {
        let connection = self.connection()?;
        let mut query = connection.prepare(
            "SELECT o.candidate_key,MIN(o.raw_text),o.kind,COUNT(*),COUNT(DISTINCT o.example_id),
             (SELECT COUNT(*) FROM entries en WHERE en.kind=o.kind AND en.match_key=o.candidate_key AND en.archived=0) AS saved_count,
             SUM(CASE WHEN d.decision IN ('familiar','collected') THEN 1 ELSE 0 END),k.key IS NOT NULL
             FROM occurrences o JOIN examples e ON e.id=o.example_id AND e.archived=0
             LEFT JOIN candidate_decisions d
               ON d.source_id=o.source_id AND d.candidate_key=o.candidate_key AND d.scope_key=o.example_id
               AND (d.decision<>'collected' OR EXISTS (
                 SELECT 1 FROM entry_examples link JOIN entries saved ON saved.id=link.entry_id
                 WHERE link.example_id=o.example_id AND saved.match_key=o.candidate_key AND saved.archived=0))
             LEFT JOIN settings k ON k.key=? || o.kind || ':' || o.candidate_key
             WHERE o.source_id=? AND instr(o.candidate_key,?)>0 AND (?='' OR o.kind=?) AND (?=1 OR k.key IS NULL)
             GROUP BY o.candidate_key,o.kind
             HAVING (?=0 OR SUM(CASE WHEN d.decision IN ('familiar','collected') THEN 1 ELSE 0 END)<COUNT(*) OR (?=1 AND k.key IS NOT NULL))
                AND (?=0 OR saved_count=0)
             ORDER BY length(o.candidate_key) DESC,COUNT(*) DESC,o.candidate_key LIMIT ? OFFSET ?",
        )?;
        Ok(query
            .query_map(
                params![
                    crate::known_targets::PREFIX,
                    source_id,
                    vocabulary::normalize(search),
                    kind,
                    kind,
                    visibility.include_known,
                    visibility.only_pending,
                    visibility.include_known,
                    visibility.only_uncollected,
                    limit.clamp(1, 100),
                    offset
                ],
                |row| {
                    Ok(Candidate {
                        key: row.get(0)?,
                        text: row.get(1)?,
                        kind: row.get(2)?,
                        count: row.get(3)?,
                        example_count: row.get(4)?,
                        existing_entry_count: row.get(5)?,
                        handled_count: row.get(6)?,
                        is_known: row.get(7)?,
                    })
                },
            )?
            .collect::<Result<Vec<_>, _>>()?)
    }

    pub fn candidate_examples(
        &self,
        source_id: &str,
        key: &str,
    ) -> Result<Vec<CandidateExample>, AppError> {
        let connection = self.connection()?;
        let mut query=connection.prepare("SELECT DISTINCT e.id,e.text,e.start_ms,e.end_ms,e.revision,d.decision FROM occurrences o JOIN examples e ON e.id=o.example_id LEFT JOIN candidate_decisions d ON d.source_id=o.source_id AND d.candidate_key=o.candidate_key AND d.scope_key=o.example_id
            AND (d.decision<>'collected' OR EXISTS (
              SELECT 1 FROM entry_examples link JOIN entries saved ON saved.id=link.entry_id
              WHERE link.example_id=o.example_id AND saved.match_key=o.candidate_key AND saved.archived=0))
            WHERE o.source_id=? AND o.candidate_key=? AND e.archived=0 ORDER BY e.start_ms,e.id")?;
        Ok(query
            .query_map(params![source_id, key], |row| {
                Ok(CandidateExample {
                    id: row.get(0)?,
                    text: row.get(1)?,
                    start_ms: row.get(2)?,
                    end_ms: row.get(3)?,
                    revision: row.get(4)?,
                    decision: row.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?)
    }

    pub fn decide_candidate(
        &self,
        source_id: &str,
        key: &str,
        example_id: &str,
        decision: &str,
    ) -> Result<(), AppError> {
        if !matches!(decision, "familiar" | "uncertain") {
            return Err(AppError::new("invalid_input", "候选判断无效。"));
        }
        let connection = self.connection()?;
        let found=connection.query_row("SELECT 1 FROM occurrences o JOIN examples e ON e.id=o.example_id WHERE o.source_id=? AND o.candidate_key=? AND o.example_id=? AND e.archived=0 LIMIT 1",params![source_id,key,example_id],|row|row.get::<_,i64>(0)).optional()?.is_some();
        if !found {
            return Err(AppError::new("not_found", "本次候选语境不存在。"));
        }
        connection.execute("INSERT INTO candidate_decisions(source_id,candidate_key,scope_key,decision,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(source_id,candidate_key,scope_key) DO UPDATE SET decision=excluded.decision,updated_at=excluded.updated_at",params![source_id,key,example_id,decision,Utc::now().timestamp_millis()])?;
        Ok(())
    }

    pub fn source_example(&self, source_id: &str, id: &str) -> Result<CandidateExample, AppError> {
        self.connection()?
            .query_row(
                "SELECT id,text,start_ms,end_ms,revision FROM examples WHERE id=? AND source_id=?",
                params![id, source_id],
                |row| {
                    Ok(CandidateExample {
                        id: row.get(0)?,
                        text: row.get(1)?,
                        start_ms: row.get(2)?,
                        end_ms: row.get(3)?,
                        revision: row.get(4)?,
                        decision: None,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| AppError::new("not_found", "例句不存在。"))
    }

    pub fn update_source_example(
        &self,
        source_id: &str,
        id: &str,
        revision: i64,
        text: &str,
        start_ms: i64,
        end_ms: i64,
    ) -> Result<CandidateExample, AppError> {
        let source = self.source(source_id)?;
        if text.trim().is_empty()
            || start_ms < 0
            || end_ms <= start_ms
            || end_ms > source.duration_ms
        {
            return Err(AppError::new(
                "invalid_input",
                "请确认非空原句和有效时间范围。",
            ));
        }
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let original = transaction.query_row(
            "SELECT start_ms,end_ms,revision,location_key,identity_key FROM examples WHERE id=? AND source_id=? AND archived=0",
            params![id,source_id], |row| Ok((row.get::<_, i64>(0)?,row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,row.get::<_, String>(3)?,row.get::<_, String>(4)?)),
        ).optional()?;
        let (old_start, old_end, old_revision, location, identity) =
            original.ok_or_else(|| AppError::new("not_found", "原始例句不存在。"))?;
        if old_revision != revision {
            return Err(AppError::new(
                "conflict",
                "例句已发生变化，请刷新后再修改。",
            ));
        }
        let collected: i64 = transaction.query_row(
            "SELECT COUNT(*) FROM entry_examples WHERE example_id=?",
            [id],
            |row| row.get(0),
        )?;
        let current_id = if collected > 0 {
            let history = format!("{location}:history:{revision}");
            let history_key =
                vocabulary::digest(serde_json::to_string(&(source_id, &history))?.as_bytes());
            transaction.execute(
                "UPDATE examples SET archived=1,location_key=?,identity_key=? WHERE id=?",
                params![history, history_key, id],
            )?;
            let current = Uuid::new_v4().to_string();
            transaction.execute(
                "INSERT INTO examples(id,source_id,location_key,identity_key,text,start_ms,end_ms,revision,created_at)
                 VALUES (?,?,?,?,?,?,?,?,?)",
                params![current,source_id,location,identity,text.trim(),start_ms,end_ms,revision+1,Utc::now().timestamp_millis()],
            )?;
            if old_start == start_ms && old_end == end_ms {
                transaction.execute("INSERT INTO example_media(example_id,asset_id) SELECT ?,asset_id FROM example_media WHERE example_id=?", params![current,id])?;
            }
            let mut entries = transaction
                .prepare("SELECT DISTINCT entry_id FROM entry_examples WHERE example_id=?")?;
            for entry in entries.query_map([id], |r| r.get::<_, String>(0))? {
                crate::synchronization::mark_dirty(&transaction, &entry?)?;
            }
            current
        } else {
            transaction.execute(
                "UPDATE examples SET text=?,start_ms=?,end_ms=?,revision=revision+1 WHERE id=?",
                params![text.trim(), start_ms, end_ms, id],
            )?;
            transaction.execute(
                "DELETE FROM occurrences WHERE example_id=? AND source_id=?",
                params![id, source_id],
            )?;
            transaction.execute(
                "DELETE FROM candidate_decisions WHERE source_id=? AND scope_key=?",
                params![source_id, id],
            )?;
            if old_start != start_ms || old_end != end_ms {
                transaction.execute("DELETE FROM example_media WHERE example_id=?", [id])?;
            }
            id.to_owned()
        };
        for token in tokens(text, &*self.base_dictionary()?)? {
            transaction.execute("INSERT OR IGNORE INTO occurrences(id,source_id,example_id,candidate_key,raw_text,token_start,token_end,kind) VALUES (?,?,?,?,?,?,?,?)",params![Uuid::new_v4().to_string(),source_id,current_id,token.key,token.raw,token.start as i64,token.end as i64,token.kind])?;
        }
        transaction.commit()?;
        drop(connection);
        self.source_example(source_id, &current_id)
    }

    pub fn ensure_clip(
        &self,
        tools: &MediaTools,
        source_id: &str,
        example_id: &str,
        cancelled: &AtomicBool,
    ) -> Result<AudioAsset, AppError> {
        let watch: Option<String> = self.connection()?.query_row(
            "SELECT value_json FROM settings WHERE key=?", [format!("watch:clip:{example_id}")], |r| r.get(0),
        ).optional()?;
        let watch = watch.map(|s| serde_json::from_str::<crate::watch::WatchClip>(&s)).transpose()?;
        self.ensure_clip_inner(tools, source_id, example_id,
            watch.as_ref().map(|v| (Path::new(&v.path), v.stream)), cancelled)
    }

    pub fn ensure_clip_from_video(
        &self, tools: &MediaTools, source_id: &str, example_id: &str,
        path: &Path, stream: Option<usize>, cancelled: &AtomicBool,
    ) -> Result<AudioAsset, AppError> {
        self.ensure_clip_inner(tools, source_id, example_id, Some((path, stream)), cancelled)
    }

    fn ensure_clip_inner(
        &self, tools: &MediaTools, source_id: &str, example_id: &str,
        video: Option<(&Path, Option<usize>)>, cancelled: &AtomicBool,
    ) -> Result<AudioAsset, AppError> {
        let example = self.source_example(source_id, example_id)?;
        let (kind, saved_audio, _original): (String, Option<String>, Option<String>) = self.connection()?.query_row(
            "SELECT kind,audio_path,CASE WHEN kind='video' AND audio_path=path_hint THEN corpus_path END
             FROM sources WHERE id=?", [source_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let recording = match (video, kind.as_str(), saved_audio.as_deref()) {
            (Some((_, stream)), _, _) => format!(":video:{stream:?}"),
            (None, "reading", Some(path)) => {
                let path = Path::new(path);
                let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
                let hash = if stem.len() == 64 && stem.bytes().all(|b| b.is_ascii_hexdigit()) {
                    stem.to_owned()
                } else { file_hash(path)? };
                format!(":recording:{hash}")
            }
            _ => String::new(),
        };
        let recipe = vocabulary::digest(format!("aac128-v1:{source_id}:{}:{}{recording}", example.start_ms, example.end_ms).as_bytes());
        if let Some(asset) = self.asset_by_recipe(&recipe)?
            && self.media_file(&asset.id).is_ok()
        {
            return Ok(asset);
        }
        let audio = video.map(|(path, _)| path.to_string_lossy().into_owned())
            .or(saved_audio).ok_or_else(|| AppError::new("resource_missing", "来源原声不可用。"))?;
        if !Path::new(&audio).is_file() && !(cfg!(all(target_os = "android", feature = "mobile")) && audio.starts_with("content://")) {
            return Err(AppError::new(
                "resource_missing",
                "原视频或音频不可用，请恢复原文件或重新导入；已收录片段仍可使用。",
            ));
        }
        let temporary = self
            .root()
            .join("jobs")
            .join(format!("clip-{}.m4a", Uuid::new_v4()));
        let result = (|| {
            #[cfg(all(target_os = "android", feature = "mobile"))]
            let duration = {
                if cancelled.load(std::sync::atomic::Ordering::Relaxed) { return Err(AppError::new("cancelled","任务已取消。")); }
                let duration = crate::mobile_video::export_audio(self,&audio,&temporary,example.start_ms,example.end_ms,video.and_then(|(_,stream)|stream))?;
                if cancelled.load(std::sync::atomic::Ordering::Relaxed) { return Err(AppError::new("cancelled","任务已取消。")); }
                duration
            };
            #[cfg(not(all(target_os = "android", feature = "mobile")))]
            let stream = match (video, _original) {
                (Some((_, stream)), _) => stream,
                (None, Some(path)) => Some(serde_json::from_reader::<_, ImportedMedia>(
                    std::fs::File::open(path)?
                )?.audio_stream),
                _ => None,
            };
            #[cfg(not(all(target_os = "android", feature = "mobile")))]
            let duration = media::extract_clip_stream(
                tools,
                Path::new(&audio),
                &temporary,
                example.start_ms,
                example.end_ms,
                stream,
                cancelled,
            )?;
            let digest = file_hash(&temporary)?;
            let relative = format!("media/{digest}.m4a");
            let destination = self.root().join(&relative);
            if destination.exists() {
                if file_hash(&destination)? != digest {
                    std::fs::remove_file(&destination)?;
                    std::fs::rename(&temporary, &destination)?;
                }
            } else {
                // A simultaneous preview may have installed the same content.
                if let Err(error) = std::fs::rename(&temporary, &destination)
                    && (!destination.is_file() || file_hash(&destination)? != digest)
                {
                    return Err(error.into());
                }
            }
            let connection = self.connection()?;
            let existing: Option<String> = connection
                .query_row(
                    "SELECT id FROM media_assets WHERE recipe_key=?",
                    [&recipe],
                    |row| row.get(0),
                )
                .optional()?;
            let id = existing.unwrap_or_else(|| Uuid::new_v4().to_string());
            connection.execute("INSERT INTO media_assets(id,recipe_key,digest,relative_path,kind,format,duration_ms,state,created_at) VALUES (?,?,?,?,'original','m4a',?,'ready',?) ON CONFLICT(recipe_key) DO UPDATE SET digest=excluded.digest,relative_path=excluded.relative_path,duration_ms=excluded.duration_ms,state='ready'",params![id,recipe,digest,relative,duration,Utc::now().timestamp_millis()])?;
            Ok(AudioAsset {
                id,
                relative_path: relative,
                duration_ms: duration,
                kind: "original".into(),
                state: "ready".into(),
            })
        })();
        let _ = std::fs::remove_file(&temporary);
        result
    }

    fn asset_by_recipe(&self, recipe: &str) -> Result<Option<AudioAsset>, AppError> {
        Ok(self.connection()?.query_row("SELECT id,relative_path,duration_ms,kind,state FROM media_assets WHERE recipe_key=?",[recipe],|row|Ok(AudioAsset{id:row.get(0)?,relative_path:row.get(1)?,duration_ms:row.get(2)?,kind:row.get(3)?,state:row.get(4)?})).optional()?)
    }

    pub fn media_file(&self, id: &str) -> Result<PathBuf, AppError> {
        let record: Option<(String, String, String)> = self
            .connection()?
            .query_row(
                "SELECT relative_path,digest,state FROM media_assets WHERE id=?",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        let (relative, digest, state) =
            record.ok_or_else(|| AppError::new("not_found", "音频资料不存在。"))?;
        validate_media_file(self.root(), &relative, &digest, &state)
    }
}

pub(crate) fn validate_media_file(
    root: &Path,
    relative: &str,
    digest: &str,
    state: &str,
) -> Result<PathBuf, AppError> {
    let path = Path::new(relative);
    if path.is_absolute()
        || path
            .components()
            .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return Err(AppError::new("invalid_data", "音频位置无效。"));
    }
    let path = root.join(path);
    let missing = || {
        AppError::new(
            "resource_missing",
            "已保存原声缺失或损坏，可以重新截取或选择系统语音。",
        )
    };
    let resolved = path.canonicalize().map_err(|_| missing())?;
    if !resolved.starts_with(root.join("media").canonicalize()?) {
        return Err(AppError::new(
            "invalid_data",
            "音频位置不在词库媒体目录内。",
        ));
    }
    if state != "ready" || !resolved.is_file() || file_hash(&resolved)? != digest {
        return Err(missing());
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directory_and_explicit_file_share_identity_while_bad_files_remain_independent() {
        let directory = tempfile::tempdir().unwrap();
        let nested = directory.path().join("nested with spaces");
        std::fs::create_dir(&nested).unwrap();
        let video = nested.join("clip.MP4");
        std::fs::write(&video, b"Synthetic file-list fixture").unwrap();
        std::fs::write(directory.path().join("ignore.txt"), b"Not a video").unwrap();
        let missing = directory.path().join("missing.mkv");
        let paths = vec![
            directory.path().to_string_lossy().into_owned(),
            video.to_string_lossy().into_owned(),
            nested
                .join(".")
                .join("clip.MP4")
                .to_string_lossy()
                .into_owned(),
            missing.to_string_lossy().into_owned(),
        ];
        let inputs = video_inputs(&paths).unwrap();
        assert_eq!(inputs.len(), 2);
        assert!(inputs.contains(&video.canonicalize().unwrap()));
        assert!(inputs.contains(&missing));
    }
    fn corpus() -> ImportedMedia {
        ImportedMedia {
            title: "Synthetic episode".into(),
            duration_ms: 5000,
            audio_path: PathBuf::from("audio.m4a"),
            audio_stream: 0,
            subtitle_stream: Some(1),
            text_source: "embedded_text".into(),
            warnings: vec![],
            segments: vec![
                media::Segment {
                    location_key: "cue:0".into(),
                    text: "[Claire] Please give up. Give up!".into(),
                    start_ms: 0,
                    end_ms: 2000,
                },
                media::Segment {
                    location_key: "cue:1".into(),
                    text: "I will give up tomorrow.".into(),
                    start_ms: 2000,
                    end_ms: 5000,
                },
            ],
        }
    }
    #[test]
    fn cancelling_new_episode_keeps_the_original_manual_playlist() {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::open(folder.path()).unwrap();
        let video = folder.path().join("Example S01E01.mkv");
        std::fs::write(&video, b"synthetic video").unwrap();
        let playlist = vec![crate::playback::PlaylistItem {
            source_id: None,
            title: "Example".into(),
            path: video.to_string_lossy().into_owned(),
        }];
        store.save_playback_state(&crate::playback::PlaybackState {
            playlist: playlist.clone(),
            ..Default::default()
        }).unwrap();
        let previous = store.videos_before_import().unwrap();
        let mut data = corpus();
        data.audio_path = store.root().join("jobs/episode.m4a");
        let path = store.root().join("jobs/episode.json");
        std::fs::write(&data.audio_path, b"synthetic audio").unwrap();
        std::fs::write(&path, serde_json::to_vec(&data).unwrap()).unwrap();
        let source = store.install_corpus(&video, &file_hash(&video).unwrap(), &data, &path).unwrap();
        store.rollback_import(&[source.id], &previous).unwrap();
        assert!(store.sources().unwrap().is_empty());
        assert_eq!(store.playback_state().unwrap().playlist, playlist);
        assert!(store.video_source_at(&video).unwrap().is_none());
    }

    #[test]
    fn offline_translation_round_trip_to_preview_and_playback() {
        use crate::episode_sharing::{PreparedDocument, PreparedEpisodeMeta, canonical_bytes};
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path().join("Data")).unwrap();
        let phone = Store::open(directory.path().join("Phone")).unwrap();
        let video = directory.path().join("Example S01E01.mkv");
        std::fs::write(&video, b"Synthetic offline translation fixture").unwrap();
        let mut data = corpus();
        data.segments.truncate(1);
        data.segments[0].text = "Orindle!".into();
        data.audio_path = store.root().join("jobs/example.m4a");
        let corpus_path = store.root().join("jobs/example.json");
        std::fs::write(&data.audio_path, b"Synthetic audio").unwrap();
        std::fs::write(&corpus_path, serde_json::to_vec(&data).unwrap()).unwrap();
        let source = store.install_corpus_with_translation(
            &video, &file_hash(&video).unwrap(), &data, &corpus_path, true,
        ).unwrap();
        let receive = |revision: i64| {
            store.save_subtitle_bundle(&source.id, &crate::subtitles::SubtitleBundle {
                media_sha256: file_hash(&video).unwrap(), selected_chinese_id: None,
                assets: vec![], warnings: vec![],
            }).unwrap();
            let package = store.export_prepared_episode(&source.id).unwrap();
            let bytes = canonical_bytes(&package).unwrap();
            let metadata = PreparedEpisodeMeta {
                media_sha256: package.media_sha256.clone(), revision,
                digest: vocabulary::digest(&bytes), bytes: bytes.len() as u64,
                title: package.title.clone(), cue_count: 1, translated_count: 1,
                explanation_count: 1, prepared_at: package.prepared_at, updated_at: package.prepared_at,
            };
            let wire = canonical_bytes(&PreparedDocument { metadata, package }).unwrap();
            let doc: PreparedDocument = serde_json::from_slice(&wire).unwrap();
            phone.cache_prepared_episode("test-account", &doc, &false.into()).unwrap();
            phone.prepared_explanation("orindle", "Orindle!").unwrap().unwrap().value
        };
        assert!(source.offline_translation);
        assert!(store.explanation_work(None).unwrap().is_empty());
        let export = store.export_translation(&source.id, directory.path(), false).unwrap();
        let doc: serde_json::Value =
            serde_json::from_slice(&std::fs::read(export.path.unwrap()).unwrap()).unwrap();
        let items = doc["items"].as_array().unwrap();
        assert_eq!(items[0]["text"], "Orindle!");
        assert_eq!(items[1]["text"], "orindle");
        let response = serde_json::json!({
            "format":doc["format"], "sourceId":doc["sourceId"],
            "items":[{"id":items[1]["id"],"zh":"奥林德（人名）"},
                     {"id":items[0]["id"],"zh":"奥林德！"}]
        });
        let path = directory.path().join("翻译结果.json");
        std::fs::write(&path, serde_json::to_vec(&response).unwrap()).unwrap();
        let result = store.import_translation(&path, false).unwrap();
        assert_eq!((result.sentences, result.words, result.remaining), (1, 1, 0));
        let preview = store.prepared_explanation("orindle", "Orindle!").unwrap().unwrap();
        assert_eq!(preview.value.meaning, "奥林德（人名）");
        let media = store.watch_media(None, Some(&source.id)).unwrap();
        let paused = store.watch_context(&media, 500, 0, 1).unwrap().unwrap();
        assert_eq!(paused.translation, "奥林德！");
        assert_eq!(preview.value.translation, paused.translation);
        assert_eq!(receive(1), preview.value);

        // A later revision of the same answer file can be submitted after a batch removal.
        let saved = store.watch_collect(&paused, None).unwrap();
        let mut siblings = Vec::new();
        for episode in ["02", "03"] {
            let file = directory.path().join(format!("Example S01E{episode}.mkv"));
            std::fs::write(&file, episode).unwrap();
            let other = store.install_corpus(&file, &file_hash(&file).unwrap(), &data, &corpus_path).unwrap();
            siblings.push(crate::playback::PlaylistItem {
                source_id: Some(other.id), title: other.title, path: file.to_string_lossy().into_owned(),
            });
        }
        store.save_playback_state(&crate::playback::PlaybackState {
            playlist: siblings.clone(), ..Default::default()
        }).unwrap();
        store.practice_episode(Some(source.id.clone())).unwrap();
        let audio: String = store.connection().unwrap().query_row(
            "SELECT audio_path FROM sources WHERE id=?", [&source.id], |r| r.get(0)
        ).unwrap();
        store.remove_episodes(&[source.id.clone(), siblings[0].source_id.clone().unwrap()]).unwrap();
        assert_eq!(store.sources().unwrap().len(), 1);
        assert_eq!(store.playback_state().unwrap().playlist, siblings[1..]);
        assert_eq!(store.episode_playlist(&siblings[1]), siblings[1..]);
        assert!(store.practice_get().unwrap().is_none());
        assert!(video.exists() && !Path::new(&audio).exists());
        let restored = store.install_corpus_with_translation(
            &video, &file_hash(&video).unwrap(), &data, &corpus_path, true,
        ).unwrap();
        assert_eq!(restored.id, source.id);
        let export = store.export_translation(&restored.id, directory.path(), true).unwrap();
        assert_eq!((export.sentences, export.words), (1, 1));
        let mut revised = response;
        revised["items"][0]["zh"] = "奥林德（地名）".into();
        revised["items"][1]["zh"] = "到奥林德了！".into();
        std::fs::write(&path, serde_json::to_vec(&revised).unwrap()).unwrap();
        let result = store.import_translation(&path, true).unwrap();
        assert_eq!((result.sentences, result.words, result.remaining), (1, 1, 0));
        let preview = store.prepared_explanation("orindle", "Orindle!").unwrap().unwrap();
        assert_eq!(preview.value.meaning, "奥林德（地名）");
        let media = store.watch_media(None, Some(&restored.id)).unwrap();
        let paused = store.watch_context(&media, 500, 0, 1).unwrap().unwrap();
        assert_eq!(paused.translation, "到奥林德了！");
        assert_eq!(preview.value.translation, paused.translation);
        assert_eq!(receive(2), preview.value);
        assert_eq!(store.get_entry(&saved.entry_id).unwrap().examples[0].context_meaning, "奥林德！");
    }

    #[test]
    fn globally_known_targets_hide_across_existing_and_future_sources_without_losing_dialogue() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let data = corpus();
        let first = store
            .install_corpus(
                Path::new("first.mkv"),
                "first",
                &data,
                Path::new("first.json"),
            )
            .unwrap();
        let second = store
            .install_corpus(
                Path::new("second.mkv"),
                "second",
                &data,
                Path::new("second.json"),
            )
            .unwrap();
        let examples = store.candidate_examples(&first.id, "give up").unwrap();
        store
            .decide_candidate(&first.id, "give up", &examples[0].id, "familiar")
            .unwrap();
        assert_eq!(
            store
                .candidates(&second.id, "give up", "phrase", true, 0, 40)
                .unwrap()
                .len(),
            1
        );
        store.set_known_target("word", "give", true).unwrap();
        assert_eq!(
            store
                .candidates(&second.id, "give up", "phrase", true, 0, 40)
                .unwrap()
                .len(),
            1
        );
        store
            .set_known_target("phrase", "  GIVE   UP ", true)
            .unwrap();
        for example in store.candidate_examples(&second.id, "give up").unwrap() {
            store
                .decide_candidate(&second.id, "give up", &example.id, "familiar")
                .unwrap();
        }
        let third = store
            .install_corpus(
                Path::new("third.mkv"),
                "third",
                &data,
                Path::new("third.json"),
            )
            .unwrap();
        for source in [&first, &second, &third] {
            assert!(
                store
                    .candidates(&source.id, "give up", "phrase", false, 0, 40)
                    .unwrap()
                    .is_empty()
            );
            let included = store
                .candidate_page(
                    &source.id,
                    "give up",
                    "phrase",
                    CandidateVisibility {
                        only_pending: true,
                        include_known: true,
                        only_uncollected: false,
                    },
                    0,
                    40,
                )
                .unwrap();
            assert_eq!(included.len(), 1);
            assert!(included[0].is_known);
            assert_eq!(included[0].count, 3);
            assert_eq!(
                store
                    .candidate_examples(&source.id, "give up")
                    .unwrap()
                    .len(),
                2
            );
        }
        assert!(
            store
                .candidates(&third.id, "tomorrow", "word", true, 0, 40)
                .unwrap()
                .iter()
                .all(|candidate| !candidate.is_known)
        );
        store.set_known_target("phrase", "give up", false).unwrap();
        assert_eq!(
            store
                .candidates(&first.id, "give up", "phrase", true, 0, 40)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            store
                .candidates(&third.id, "give up", "phrase", true, 0, 40)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            store.candidate_examples(&first.id, "give up").unwrap()[0]
                .decision
                .as_deref(),
            Some("familiar")
        );
    }
    #[test]
    fn known_filter_runs_before_candidate_pagination() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let mut data = corpus();
        data.segments[0].text = "characteristically tomorrow".into();
        data.segments.truncate(1);
        let source = store
            .install_corpus(
                Path::new("filter.mkv"),
                "filter",
                &data,
                Path::new("filter.json"),
            )
            .unwrap();
        store
            .set_known_target("word", "characteristically", true)
            .unwrap();
        let page = store
            .candidates(&source.id, "", "word", true, 0, 1)
            .unwrap();
        assert_eq!(page.len(), 1);
        assert_eq!(page[0].key, "tomorrow");
        assert!(
            store
                .candidates(&source.id, "", "word", true, 1, 1)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn missing_import_audio_requires_reimport_without_losing_corrected_text() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let mut data = corpus();
        data.audio_path = directory.path().join("jobs/audio.m4a");
        let corpus_path = directory.path().join("jobs/corpus.json");
        std::fs::write(&data.audio_path, b"synthetic audio").unwrap();
        std::fs::write(&corpus_path, serde_json::to_vec(&data).unwrap()).unwrap();
        let source = store
            .install_corpus(Path::new("test.mkv"), "same", &data, &corpus_path)
            .unwrap();
        assert!(store.cached_source("same").unwrap().is_some());
        let example = store
            .candidate_examples(&source.id, "tomorrow")
            .unwrap()
            .remove(0);
        store
            .update_source_example(
                &source.id,
                &example.id,
                example.revision,
                "I will give up next week.",
                2000,
                5000,
            )
            .unwrap();
        std::fs::remove_file(&data.audio_path).unwrap();
        assert!(store.cached_source("same").unwrap().is_none());
        std::fs::write(&data.audio_path, b"restored audio").unwrap();
        store
            .install_corpus(Path::new("test.mkv"), "same", &data, &corpus_path)
            .unwrap();
        assert_eq!(
            store.source_example(&source.id, &example.id).unwrap().text,
            "I will give up next week."
        );
        assert!(
            store
                .candidates(&source.id, "tomorrow", "word", false, 0, 50)
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            store
                .candidates(&source.id, "week", "word", false, 0, 50)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn candidate_counts_keep_occurrences_and_context_decisions_separate() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let data = corpus();
        let source = store
            .install_corpus(
                Path::new("test.mkv"),
                "same",
                &data,
                Path::new("corpus.json"),
            )
            .unwrap();
        let candidates = store
            .candidates(&source.id, "give up", "phrase", true, 0, 50)
            .unwrap();
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].count, 3);
        assert_eq!(candidates[0].example_count, 2);
        assert!(
            store
                .candidates(&source.id, "claire", "word", false, 0, 50)
                .unwrap()
                .is_empty()
        );
        let examples = store.candidate_examples(&source.id, "give up").unwrap();
        store
            .decide_candidate(&source.id, "give up", &examples[0].id, "familiar")
            .unwrap();
        assert_eq!(
            store
                .candidates(&source.id, "give up", "phrase", true, 0, 50)
                .unwrap()
                .len(),
            1
        );
        store
            .install_corpus(
                Path::new("test.mkv"),
                "same",
                &data,
                Path::new("corpus.json"),
            )
            .unwrap();
        assert_eq!(
            store
                .candidates(&source.id, "give up", "phrase", false, 0, 50)
                .unwrap()[0]
                .count,
            3
        );
    }

    #[test]
    fn correcting_source_preserves_collected_quote_and_its_original_timing() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let data = corpus();
        let path = directory.path().join("corpus.json");
        std::fs::write(&path, serde_json::to_vec(&data).unwrap()).unwrap();
        let video = directory.path().join("test.mkv");
        std::fs::write(&video, b"synthetic media identity").unwrap();
        let hash = file_hash(&video).unwrap();
        let source = store.install_corpus(&video, &hash, &data, &path).unwrap();
        store
            .save_subtitle_bundle(
                &source.id,
                &crate::subtitles::SubtitleBundle {
                    media_sha256: hash,
                    selected_chinese_id: None,
                    assets: vec![],
                    warnings: vec![],
                },
            )
            .unwrap();
        let example = store
            .candidate_examples(&source.id, "give up")
            .unwrap()
            .remove(0);
        let input =
            crate::application::example_input_from_corpus(&store, &source.id, &example.id, "放弃")
                .unwrap();
        let result = store
            .collect(&vocabulary::CollectionInput {
                operation_id: Uuid::new_v4().to_string(),
                kind: "phrase".into(),
                text: "give up".into(),
                meaning: "放弃".into(),
                examples: vec![input],
                target_entry_id: None,
                expected_revision: None,
            })
            .unwrap();
        assert_eq!(
            store.get_entry(&result.entry_id).unwrap().occurrence_count,
            3
        );
        let mut server = crate::sync_tests::Server::default();
        assert_eq!(crate::sync_tests::sync(&store, &mut server).pushed, 1);
        let peer_directory = tempfile::tempdir().unwrap();
        let peer = Store::open(peer_directory.path()).unwrap();
        let peer_source = peer
            .install_corpus(&video, &file_hash(&video).unwrap(), &data, &path)
            .unwrap();
        crate::sync_tests::sync(&peer, &mut server);
        let before = store.sync_export(&result.entry_id).unwrap();
        let updated = store
            .update_source_example(
                &source.id,
                &example.id,
                example.revision,
                "Please keep trying.",
                100,
                1900,
            )
            .unwrap();
        let entry = store.get_entry(&result.entry_id).unwrap();
        assert_eq!(entry.examples[0].text, "[Claire] Please give up. Give up!");
        assert_eq!(entry.examples[0].start_ms, Some(0));
        assert_eq!(store.source(&source.id).unwrap().example_count, 2);
        assert_eq!(entry.examples[0].id, example.id);
        assert_ne!(updated.id, example.id);
        assert_eq!(
            store
                .candidate_examples(&source.id, "give up")
                .unwrap()
                .len(),
            1
        );
        assert_eq!(crate::sync_tests::sync(&store, &mut server).pushed, 1);
        let after = store.sync_export(&result.entry_id).unwrap();
        assert_eq!(before.tables["occurrences"], after.tables["occurrences"]);
        assert_eq!(
            before.tables["collection_actions"],
            after.tables["collection_actions"]
        );

        let media = store.watch_media(None, Some(&source.id)).unwrap();
        let context = store
            .watch_text_context(
                &media,
                "Please keep trying.\n请继续努力。",
                100,
                1900,
                1,
                "english",
                None,
                None,
            )
            .unwrap()
            .unwrap();
        assert_eq!(context.example_id, updated.id);
        let bound = store
            .bind_watch_context(&media.path.to_string_lossy(), &media.title, &context)
            .unwrap();
        let saved = store.watch_collect(&bound, None).unwrap();
        assert_eq!(
            store.get_entry(&saved.entry_id).unwrap().meanings[0].text,
            "请继续努力。"
        );

        let package = store.export_prepared_episode(&source.id).unwrap();
        assert_eq!(package.cues.len(), 2);
        assert_eq!(
            (
                &package.cues[0].text,
                package.cues[0].start_ms,
                package.cues[0].end_ms
            ),
            (&updated.text, updated.start_ms, updated.end_ms)
        );
        assert_eq!(package.cues[0].translation, "请继续努力。");

        crate::sync_tests::sync(&store, &mut server);
        crate::sync_tests::sync(&peer, &mut server);
        assert_eq!(
            peer.get_entry(&saved.entry_id).unwrap().examples[0].text,
            updated.text
        );
        assert_eq!(
            peer.candidate_examples(&peer_source.id, "give up")
                .unwrap()
                .len(),
            2
        );
    }
}
