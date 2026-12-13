//! Remove local episode material, keeping stable source identities for saved examples and reimports.
use crate::{error::AppError, playback::PlaybackState, store::Store, vocabulary::digest};
use rusqlite::OptionalExtension;
use std::collections::{HashMap, HashSet};

pub(crate) struct RemovedEpisodes {
    pub ids: HashSet<String>,
    pub paths: HashSet<String>,
}

impl RemovedEpisodes {
    pub fn matches(&self, source: Option<&str>, path: &str) -> bool {
        source.is_some_and(|id| self.ids.contains(id)) || self.paths.contains(path)
    }

    pub fn prune(&self, state: &mut PlaybackState) {
        state.playlist.retain(|item| !self.matches(item.source_id.as_deref(), &item.path));
        if state.current_path.as_ref().is_some_and(|path| !state.playlist.iter().any(|i| &i.path == path)) {
            state.current_path = None;
        }
    }
}

pub(crate) struct PreviousVideo {
    pub active: bool,
    path: Option<String>,
    source: Option<String>,
}

impl Store {
    pub(crate) fn videos_before_import(&self) -> Result<HashMap<String, PreviousVideo>, AppError> {
        let db = self.connection()?;
        let mut query = db.prepare(
            "SELECT id,corpus_path IS NOT NULL,path_hint,text_source FROM sources WHERE kind='video'"
        )?;
        Ok(query
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    PreviousVideo {
                        active: row.get(1)?,
                        path: row.get(2)?,
                        source: row.get(3)?,
                    },
                ))
            })?
            .collect::<Result<_, _>>()?)
    }

    pub(crate) fn remove_episodes(&self, ids: &[String]) -> Result<RemovedEpisodes, AppError> {
        self.discard_episodes(ids, None)
    }

    pub(crate) fn rollback_import(
        &self,
        ids: &[String],
        previous: &HashMap<String, PreviousVideo>,
    ) -> Result<(), AppError> {
        self.discard_episodes(ids, Some(previous)).map(|_| ())
    }

    fn discard_episodes(
        &self,
        ids: &[String],
        previous: Option<&HashMap<String, PreviousVideo>>,
    ) -> Result<RemovedEpisodes, AppError> {
        let _subtitles = self
            .subtitle_guard
            .lock()
            .map_err(|_| AppError::new("internal_error", "字幕保存状态不可用。"))?;
        let mut db = self.connection()?;
        let tx = db.transaction()?;
        let mut removed = RemovedEpisodes {
            ids: HashSet::new(),
            paths: HashSet::new(),
        };
        let mut paths = HashSet::new();
        let mut files = Vec::new();
        let mut query = tx.prepare(
            "SELECT id,path_hint,corpus_path,audio_path,
                (SELECT value_json FROM settings WHERE key='subtitles:' || s.id)
             FROM sources s WHERE kind='video' AND corpus_path IS NOT NULL
               AND id IN (SELECT value FROM json_each(?))",
        )?;
        let mut rows = query.query([serde_json::to_string(ids)?])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            if let Some(path) = row.get::<_, Option<String>>(1)? {
                paths.insert(path);
            }
            let bundle = row
                .get::<_, Option<String>>(4)?
                .and_then(|json| serde_json::from_str::<String>(&json).ok());
            files.push((
                id.clone(),
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                bundle,
            ));
            removed.ids.insert(id);
        }
        drop(rows);
        drop(query);
        if removed.ids.is_empty() || ids.iter().any(|id| !removed.ids.contains(id)) {
            return Err(AppError::new(
                "conflict",
                "剧集列表已变化，请重新选择要删除的剧集。",
            ));
        }
        let selected = serde_json::to_string(&removed.ids)?;
        Self::forget_practice_episode(&tx, &selected)?;
        // Personal examples and their occurrences are also part of the vocabulary sync payload.
        tx.execute("DELETE FROM occurrences WHERE source_id IN (SELECT value FROM json_each(?))
                    AND NOT EXISTS (SELECT 1 FROM entry_examples a WHERE a.example_id=occurrences.example_id)", [&selected])?;
        tx.execute("DELETE FROM candidate_decisions WHERE source_id IN (SELECT value FROM json_each(?))
                    AND NOT EXISTS (SELECT 1 FROM entry_examples a WHERE a.example_id=candidate_decisions.scope_key)", [&selected])?;
        // SQLite checks this foreign key for each deleted dialogue. The
        // existing index starts with source_id, but the FK only has example_id.
        tx.execute_batch(
            "CREATE INDEX IF NOT EXISTS occurrences_by_example ON occurrences(example_id)",
        )?;
        tx.execute(
            "DELETE FROM examples WHERE source_id IN (SELECT value FROM json_each(?))
                    AND NOT EXISTS (SELECT 1 FROM entry_examples a WHERE a.example_id=examples.id)
                    AND NOT EXISTS (SELECT 1 FROM example_media m WHERE m.example_id=examples.id)",
            [&selected],
        )?;
        tx.execute("UPDATE sources SET corpus_path=NULL,audio_path=NULL,imported_at=NULL,text_source='removed'
                    WHERE id IN (SELECT value FROM json_each(?))", [&selected])?;
        for id in &removed.ids {
            tx.execute(
                "DELETE FROM settings WHERE key IN (?,?)",
                [
                    format!("{}{id}", crate::offline_translation::PREFIX),
                    format!("subtitles:{id}"),
                ],
            )?;
            tx.execute("DELETE FROM settings WHERE key LIKE 'prepared.applied:%' AND substr(key,-length(?1))=?1", [format!(":{id}")])?;
        }
        if let Some(previous) = previous {
            // Cancelling a folder import must not hide videos from discovery,
            // prune a manual playlist or erase pre-existing playback progress.
            for id in &removed.ids {
                if let Some(old) = previous.get(id) {
                    tx.execute(
                        "UPDATE sources SET path_hint=?,text_source=? WHERE id=?",
                        rusqlite::params![old.path, old.source, id],
                    )?;
                } else {
                    tx.execute(
                        "DELETE FROM sources WHERE id=?1
                        AND NOT EXISTS (SELECT 1 FROM examples WHERE source_id=?1)
                        AND NOT EXISTS (SELECT 1 FROM collection_actions WHERE source_id=?1)",
                        [id],
                    )?;
                    // A collected quote can still need the source identity.
                    tx.execute("UPDATE sources SET text_source=NULL WHERE id=?", [id])?;
                }
            }
        } else {
            for path in paths {
                // A second import with different tracks can still use the same video.
                let active: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM sources WHERE path_hint=? AND corpus_path IS NOT NULL)",
                    [&path], |r| r.get(0))?;
                if !active {
                    tx.execute(
                        "DELETE FROM settings WHERE key IN (?,?)",
                        [
                            format!("watch:progress:{}", digest(path.as_bytes())),
                            crate::mobile_video::key("study", &path),
                        ],
                    )?;
                    removed.paths.insert(path);
                }
            }
            let paths = serde_json::to_string(&removed.paths)?;
            tx.execute(
                "DELETE FROM settings WHERE key='watch:progress' AND
                (json_extract(value_json,'$.sourceId') IN (SELECT value FROM json_each(?))
                 OR json_extract(value_json,'$.path') IN (SELECT value FROM json_each(?)))",
                [&selected, &paths],
            )?;
            let playback: Option<String> = tx
                .query_row(
                    "SELECT value_json FROM settings WHERE key='watch:playback'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(json) = playback {
                let mut state = serde_json::from_str(&json)?;
                removed.prune(&mut state);
                tx.execute(
                    "UPDATE settings SET value_json=? WHERE key='watch:playback'",
                    [serde_json::to_string(&state)?],
                )?;
            }
            tx.execute("UPDATE settings SET value_json=(SELECT json_group_array(value) FROM json_each(settings.value_json)
                        WHERE value NOT IN (SELECT value FROM json_each(?))) WHERE key='android.manual_queue'", [&paths])?;
        }
        tx.commit()?;
        drop(db);
        for (id, corpus, audio, bundle) in files {
            crate::job_storage::discard_episode_files(
                self,
                &id,
                &corpus,
                audio.as_deref(),
                bundle.as_deref(),
            );
        }
        Ok(removed)
    }
}
