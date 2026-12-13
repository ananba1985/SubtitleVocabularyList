//! List exact IDs before confirmation. Mutations never interpret an empty list as "all".
use crate::{error::AppError, store::Store, vocabulary::normalize};
use rusqlite::{Connection, OptionalExtension, named_params, params};
use serde::{Deserialize, Serialize};

#[cfg(test)]
#[test]
fn manage_learning_lists() {
    use crate::{reviews::AnswerInput, vocabulary::CollectionInput};
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path()).unwrap();
    let op = || uuid::Uuid::new_v4().to_string();
    for text in ["morning", "evening"] {
        store
            .collect(&CollectionInput {
                operation_id: op(),
                kind: "word".into(),
                text: text.into(),
                meaning: "时段".into(),
                examples: vec![],
                target_entry_id: None,
                expected_revision: None,
            })
            .unwrap();
    }
    let queue = store
        .record_targets(
            RecordScope::Review {
                mode: "due".into(),
                dimension: "listening".into(),
                entry: String::new(),
            },
            false,
        )
        .unwrap();
    let ids: Vec<_> = queue.into_iter().map(|item| item.id).collect();
    assert_eq!(store.change_records("review", &ids, false).unwrap(), 2);
    assert_eq!(store.study_counts().unwrap().due, 2);
    let unit = store
        .review_units("due", "meaning", 0, 30)
        .unwrap()
        .remove(0);
    let question = store.review_question(&unit.id, unit.revision).unwrap();
    let attempt = store
        .review_submit(&AnswerInput {
            operation_id: op(),
            question_id: question.id,
            answer: "时段".into(),
            unable: false,
        })
        .unwrap();
    let history = store
        .record_targets(
            RecordScope::History {
                entry: String::new(),
            },
            false,
        )
        .unwrap();
    assert_eq!(history[0].id, attempt.id);
    store
        .change_records("history", &[attempt.id], false)
        .unwrap();
    assert!(store.review_history(None, 0, 30).unwrap().is_empty());
    let library = |removed| {
        store
            .record_targets(
                RecordScope::Library {
                    search: "ing".into(),
                    kind: "word".into(),
                    filter: String::new(),
                    source: String::new(),
                    order: "updated".into(),
                },
                removed,
            )
            .unwrap()
    };
    let entries: Vec<_> = library(false).into_iter().map(|r| r.id).collect();
    assert_eq!(store.change_records("library", &entries, false).unwrap(), 2);
    assert!(store.review_units("all", "", 0, 30).unwrap().is_empty());
    assert_eq!(library(true).len(), 2);
    store.change_records("library", &entries, true).unwrap();
    store.change_records("review", &ids, true).unwrap();
    assert_eq!(store.review_units("all", "", 0, 30).unwrap().len(), 4);
}

#[derive(Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(tag = "area", rename_all = "lowercase")]
pub enum RecordScope {
    Library {
        search: String,
        kind: String,
        filter: String,
        source: String,
        order: String,
    },
    Review {
        mode: String,
        dimension: String,
        entry: String,
    },
    History {
        entry: String,
    },
    Tasks,
    Known {
        search: String,
    },
    Videos,
    Episodes,
    Practice,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
pub struct RecordTarget {
    id: String,
    title: String,
    detail: String,
}

fn targets(
    db: &Connection,
    sql: &str,
    args: impl rusqlite::Params,
) -> Result<Vec<RecordTarget>, AppError> {
    let mut query = db.prepare(sql)?;
    let rows = query.query_map(args, |row| {
        Ok(RecordTarget {
            id: row.get(0)?,
            title: row.get(1)?,
            detail: row.get(2)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

impl Store {
    pub(crate) fn record_targets(
        &self,
        scope: RecordScope,
        removed: bool,
    ) -> Result<Vec<RecordTarget>, AppError> {
        match scope {
            RecordScope::Library { search, kind, filter, order, source } => Ok(self
                .library_query(&search, &kind, &filter, &order, &source, None, removed)?
                .into_iter().map(|item| RecordTarget {
                    id: item.id, title: item.text, detail: item.definition,
                }).collect()),
            RecordScope::Review { mode, dimension, entry } => {
                let leech = mode == "leech";
                let sql = format!("SELECT u.id,e.text,
                    CASE u.dimension WHEN 'meaning' THEN '词义回忆' ELSE '听力识别' END ||
                    COALESCE(' · '||(SELECT text FROM meanings WHERE id=u.scope_key),'')
                    {} ORDER BY r.due_at,u.id", crate::reviews::REVIEW_SELECTION);
                targets(&*self.connection()?, &sql, named_params! {
                    ":mode":mode, ":dimension":dimension, ":entry":entry,
                    ":now":chrono::Utc::now().timestamp_millis(),
                    ":review_removed":removed && !leech, ":leech_removed":removed && leech,
                })
            }
            RecordScope::History { entry } => targets(&*self.connection()?,
                "SELECT a.id,json_extract(a.question_json,'$.target'),
                 datetime(a.created_at/1000,'unixepoch','localtime')||' · '||COALESCE(NULLIF(a.answer,''),'未作答')
                 FROM review_attempts a JOIN learning_units u ON u.id=a.unit_id JOIN entries e ON e.id=u.entry_id
                 WHERE e.archived=0 AND (?1='' OR e.id=?1)
                 AND EXISTS(SELECT 1 FROM settings WHERE key='removed:history:'||a.id)=?2
                 ORDER BY a.created_at DESC,a.id DESC", params![entry,removed]),
            RecordScope::Tasks => targets(&*self.connection()?, &format!(
                "SELECT id,kind,datetime(updated_at/1000,'unixepoch','localtime')||COALESCE(' · '||json_extract(snapshot_json,'$.subject'),'')
                 FROM tasks WHERE state IN ('succeeded','failed','cancelled')
                 AND (kind NOT IN ({}) OR state='failed')
                 AND EXISTS(SELECT 1 FROM settings WHERE key='removed:tasks:'||tasks.id)=?
                 ORDER BY updated_at DESC,id DESC", crate::tasks::FOREGROUND_KINDS), [removed]),
            RecordScope::Known { search } => targets(&*self.connection()?,
                "SELECT key,json_extract(value_json,'$.text'),'已掌握' FROM settings
                 WHERE key GLOB 'known_target:*' AND instr(json_extract(value_json,'$.matchKey'),?)>0
                 ORDER BY json_extract(value_json,'$.markedAt') DESC", [normalize(&search)]),
            RecordScope::Videos => Ok(self.playback_state()?.playlist.into_iter()
                .map(|item| RecordTarget { id:item.path, title:item.title, detail:String::new() }).collect()),
            RecordScope::Episodes => targets(&*self.connection()?,
                "SELECT id,title,'' FROM sources WHERE kind='video' AND corpus_path IS NOT NULL ORDER BY title,id", []),
            RecordScope::Practice => Ok(self.practice_get()?.into_iter().map(|state| RecordTarget {
                id:state.document.id, title:state.document.title, detail:state.document.kind,
            }).collect()),
        }
    }

    pub(crate) fn change_records(
        &self,
        area: &str,
        ids: &[String],
        restore: bool,
    ) -> Result<usize, AppError> {
        if ids.is_empty() {
            return Ok(0);
        }
        let mut db = self.connection()?;
        let tx = db.transaction()?;
        let selected = serde_json::to_string(ids)?;
        let count = match area {
            "library" => {
                let mut update = tx.prepare(
                    "UPDATE entries SET archived=?1,revision=revision+1,updated_at=?2
                     WHERE archived<>?1 AND id IN (SELECT value FROM json_each(?3)) RETURNING id",
                )?;
                let changed = update
                    .query_map(
                        params![!restore, chrono::Utc::now().timestamp_millis(), selected],
                        |row| row.get::<_, String>(0),
                    )?
                    .collect::<Result<Vec<_>, _>>()?;
                for id in &changed {
                    // Never-enrolled entries have no remote copy to retire.
                    if restore
                        || tx.query_row(
                            "SELECT EXISTS(SELECT 1 FROM sync_documents WHERE local_id=?)",
                            [id],
                            |r| r.get::<_, bool>(0),
                        )?
                    {
                        crate::synchronization::mark_dirty(&tx, id)?;
                    } else {
                        tx.execute("DELETE FROM sync_dirty_entries WHERE entry_id=?", [id])?;
                    }
                }
                changed.len()
            }
            "practice" if !restore => {
                Self::forget_practice_episode(&tx, &selected)?;
                1
            }
            "known" if !restore => tx.execute(
                "DELETE FROM settings WHERE key GLOB 'known_target:*'
                AND key IN (SELECT value FROM json_each(?))",
                [&selected],
            )?,
            "videos" if !restore => {
                let json: Option<String> = tx
                    .query_row(
                        "SELECT value_json FROM settings WHERE key='watch:playback'",
                        [],
                        |r| r.get(0),
                    )
                    .optional()?;
                let Some(json) = json else { return Ok(0) };
                let mut state: crate::playback::PlaybackState = serde_json::from_str(&json)?;
                let before = state.playlist.len();
                let removed = crate::episode_removal::RemovedEpisodes {
                    ids: Default::default(),
                    paths: ids.iter().cloned().collect(),
                };
                removed.prune(&mut state);
                tx.execute(
                    "UPDATE settings SET value_json=? WHERE key='watch:playback'",
                    [serde_json::to_string(&state)?],
                )?;
                tx.execute("UPDATE settings SET value_json=(SELECT json_group_array(value) FROM json_each(settings.value_json)
                    WHERE value NOT IN (SELECT value FROM json_each(?))) WHERE key='android.manual_queue'", [&selected])?;
                before - state.playlist.len()
            }
            "review" | "leech" | "history" | "tasks" => {
                // Scheduling, synced answers and task operation receipts remain intact.
                let prefix = format!("removed:{area}:");
                if restore {
                    tx.execute(
                        "DELETE FROM settings WHERE key IN (SELECT ?1||value FROM json_each(?2))",
                        params![prefix, selected],
                    )?
                } else {
                    let table = match area {
                        "tasks" => "tasks WHERE state IN ('succeeded','failed','cancelled') AND",
                        "history" => "review_attempts WHERE",
                        _ => "learning_units WHERE",
                    };
                    tx.execute(
                        &format!(
                            "INSERT OR IGNORE INTO settings(key,value_json)
                        SELECT ?1||id,'true' FROM {table} id IN (SELECT value FROM json_each(?2))"
                        ),
                        params![prefix, selected],
                    )?
                }
            }
            _ => return Err(AppError::new("invalid_input", "不支持此记录操作。")),
        };
        tx.commit()?;
        Ok(count)
    }
}
