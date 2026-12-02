use crate::{
    reviews::AnswerInput,
    store::Store,
    sync_data::SyncBundle,
    synchronization::*,
    vocabulary::{CollectionInput, EntryUpdate, ExampleInput, MeaningUpdate},
};
use std::{collections::BTreeMap, sync::atomic::AtomicBool};
use uuid::Uuid;

// Passive observers count actual SQLite UPDATEs without changing business rows.
pub(crate) fn observe_updates(store: &Store, tables: &[&str]) {
    let c = store.connection().unwrap();
    c.execute_batch("CREATE TEMP TABLE sync_test_updates(name TEXT PRIMARY KEY,calls INTEGER NOT NULL DEFAULT 0);").unwrap();
    for table in tables {
        c.execute("INSERT INTO sync_test_updates(name) VALUES (?)", [table]).unwrap();
        c.execute_batch(&format!("CREATE TEMP TRIGGER sync_test_update_{table} AFTER UPDATE ON main.{table} BEGIN UPDATE sync_test_updates SET calls=calls+1 WHERE name='{table}'; END;")).unwrap();
    }
}

pub(crate) fn observed_updates(store: &Store, table: &str) -> usize {
    store.connection().unwrap().query_row("SELECT calls FROM sync_test_updates WHERE name=?", [table], |r|r.get(0)).unwrap()
}

#[derive(Default)]
pub(crate) struct Server {
    docs: BTreeMap<String, RemoteDocument>,
    events: Vec<RemoteDocument>,
    receipts: BTreeMap<String, (Push, i64)>,
    lost_reply: bool,
    received: Vec<String>,
    media: BTreeMap<String, Vec<u8>>,
    fetched: usize,
    uploads: usize,
}
impl Remote for Server {
    fn changes(&mut self, after: i64) -> Result<ChangePage, crate::error::AppError> {
        Ok(ChangePage {
            changes: self
                .events
                .iter()
                .enumerate()
                .filter(|(i, _)| (*i as i64) + 1 > after)
                .map(|(i, d)| RemoteChange {
                    cursor: (i as i64) + 1,
                    entry_id: d.entry_id.clone(),
                    revision: d.revision,
                    change_id: Uuid::new_v4().to_string(),
                })
                .collect(),
            backfill_pending: false,
        })
    }
    fn change(&mut self, change: &RemoteChange) -> Result<RemoteDocument, crate::error::AppError> {
        self.fetched += 1;
        Ok(self.events[(change.cursor - 1) as usize].clone())
    }
    fn push(&mut self, p: &Push) -> Result<PushReply, crate::error::AppError> {
        crate::sync_merge::validate(&p.bundle)?;
        let json = serde_json::to_string(p)?;
        self.received.push(json);
        if let Some((old, revision)) = self.receipts.get(&p.change_id) {
            assert_eq!(
                serde_json::to_value(old).unwrap(),
                serde_json::to_value(p).unwrap(),
                "a retry must retain the exact frozen change"
            );
            return Ok(PushReply::Saved { i: *revision });
        }
        let entry = p.bundle.entry["id"].as_str().unwrap();
        if let Some(current) = self.docs.get(entry)
            && current.revision != p.base_revision
        {
            return Ok(PushReply::Conflict(current.clone()));
        }
        let doc = RemoteDocument {
            entry_id: entry.into(),
            revision: p.base_revision + 1,
            bundle: p.bundle.clone(),
        };
        self.docs.insert(entry.into(), doc.clone());
        self.events.push(doc);
        self.receipts
            .insert(p.change_id.clone(), (p.clone(), p.base_revision + 1));
        if self.lost_reply {
            self.lost_reply = false;
            return Err(crate::error::AppError::new(
                "network_error",
                "synthetic lost reply",
            ));
        }
        Ok(PushReply::Saved {
            i: p.base_revision + 1,
        })
    }
    fn upload(
        &mut self,
        hash: &str,
        _: &str,
        bytes: Vec<u8>,
    ) -> Result<(), crate::error::AppError> {
        assert_eq!(crate::vocabulary::digest(&bytes), hash);
        self.uploads += 1;
        self.media.insert(hash.into(), bytes);
        Ok(())
    }
    fn download(&mut self, hash: &str, _: &str) -> Result<Vec<u8>, crate::error::AppError> {
        self.media.get(hash).cloned().ok_or_else(|| {
            crate::error::AppError::new("resource_missing", "synthetic missing media")
        })
    }
}

#[test]
fn sync_growth_preserves_full_history_and_reuses_transport() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let first = Store::open(a.path()).unwrap();
    let second = Store::open(b.path()).unwrap();
    let bytes = b"RIFF synthetic original audio".to_vec();
    let hash = crate::vocabulary::digest(&bytes);
    let asset = Uuid::new_v4().to_string();
    std::fs::write(a.path().join("media/growth.wav"), &bytes).unwrap();
    first.connection().unwrap().execute("INSERT INTO media_assets(id,recipe_key,digest,relative_path,kind,format,duration_ms,state,created_at) VALUES (?,?,?,'media/growth.wav','original','wav',1000,'ready',1)",rusqlite::params![asset,hash,hash]).unwrap();
    let mut entries = Vec::new();
    for text in ["reluctant", "speaker"] {
        entries.push(
            first
                .collect(&CollectionInput {
                    operation_id: Uuid::new_v4().to_string(),
                    kind: "word".into(),
                    text: text.into(),
                    meaning: "合成词义".into(),
                    examples: vec![ExampleInput {
                        text: "A reluctant speaker.".into(),
                        media_asset_ids: vec![asset.clone()],
                        ..Default::default()
                    }],
                    target_entry_id: None,
                    expected_revision: None,
                })
                .unwrap()
                .entry_id,
        );
    }
    let unit = first
        .review_units("all", "meaning", 0, 100)
        .unwrap()
        .into_iter()
        .find(|u| u.entry_id == entries[0])
        .unwrap();
    let q = first.review_question(&unit.id, unit.revision).unwrap();
    first
        .review_submit(&AnswerInput {
            operation_id: Uuid::new_v4().to_string(),
            question_id: q.id,
            answer: "合成词义".into(),
            unable: false,
        })
        .unwrap();
    let mut server = Server::default();
    assert_eq!(sync(&first, &mut server).pushed, 2);
    assert_eq!(server.uploads, 1);
    sync(&first, &mut server);
    assert_eq!(server.fetched, 0); // Own acknowledged changes need metadata only.
    sync(&second, &mut server);
    assert_eq!(server.fetched, 2);
    let saved = second.get_entry(&entries[0]).unwrap();
    assert_eq!(
        std::fs::read(second.media_file(&saved.examples[0].audio[0].id).unwrap()).unwrap(),
        bytes
    );
    let unit = second
        .review_units("all", "meaning", 0, 100)
        .unwrap()
        .into_iter()
        .find(|u| u.entry_id == entries[0])
        .unwrap();
    let q = second.review_question(&unit.id, unit.revision).unwrap();
    second
        .review_submit(&AnswerInput {
            operation_id: Uuid::new_v4().to_string(),
            question_id: q.id,
            answer: "合成词义".into(),
            unable: false,
        })
        .unwrap();
    assert_eq!(sync(&second, &mut server).pushed, 1);
    let unchanged_tables = ["entries", "meanings", "sources", "media_assets", "examples", "learning_units", "occurrences", "entry_examples", "example_media", "collection_actions", "review_attempts"];
    observe_updates(&first, &unchanged_tables);
    sync(&first, &mut server);
    for table in unchanged_tables {
        assert_eq!(observed_updates(&first, table), 0, "unchanged {table} must not be rewritten");
    }
    println!("receive_updates: unchanged word/history tables=0; a second original answer inserted");
    let bundle = first.sync_export(&entries[0]).unwrap();
    assert_eq!(bundle.tables["review_attempts"].len(), 2);
    assert_eq!(bundle.tables["examples"].len(), 1);
    assert_eq!(bundle.tables["media_assets"].len(), 1);
    assert_eq!(first.get_entry(&entries[0]).unwrap().collection_count, 1);
    let legacy = Uuid::new_v4().to_string();
    first.connection().unwrap().execute("INSERT INTO sync_outbox(change_id,entity_kind,entity_id,base_revision,payload_json,state,created_at,account_scope) VALUES (?,'entry',?,0,?,'sent',0,'fixture-account')",rusqlite::params![legacy,entries[0],server.received[0]]).unwrap();
    sync(&first, &mut server);
    let c = first.connection().unwrap();
    assert_eq!(
        c.query_row(
            "SELECT payload_json FROM sync_outbox WHERE change_id=?",
            [legacy],
            |r| r.get::<_, String>(0)
        )
        .unwrap(),
        "{}"
    );
    assert_eq!(
        c.query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE state='sent' AND payload_json<>'{}'",
            [],
            |r| r.get::<_, usize>(0)
        )
        .unwrap(),
        0
    );
    drop(c);
    assert_eq!(first.get_entry(&entries[1]).unwrap().examples.len(), 1);
}
#[test]
fn original_audio_bytes_are_saved_once_and_a_corrupt_download_keeps_progress() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let first = Store::open(a.path()).unwrap();
    let second = Store::open(b.path()).unwrap();
    let bytes=b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x22\x56\x00\x00\x44\xac\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00".to_vec();
    let hash = crate::vocabulary::digest(&bytes);
    let asset = Uuid::new_v4().to_string();
    std::fs::write(a.path().join("media/fixture.wav"), &bytes).unwrap();
    first.connection().unwrap().execute("INSERT INTO media_assets(id,recipe_key,digest,relative_path,kind,format,duration_ms,state,created_at) VALUES (?,?,?,'media/fixture.wav','original','wav',1000,'ready',1)",rusqlite::params![asset,hash,hash]).unwrap();
    let entry = first
        .collect(&CollectionInput {
            operation_id: Uuid::new_v4().to_string(),
            kind: "word".into(),
            text: "reluctant".into(),
            meaning: "不情愿的".into(),
            examples: vec![ExampleInput {
                text: "A reluctant speaker.".into(),
                media_asset_ids: vec![asset],
                ..Default::default()
            }],
            target_entry_id: None,
            expected_revision: None,
        })
        .unwrap()
        .entry_id;
    let mut server = Server::default();
    sync(&first, &mut server);
    server.media.insert(hash.clone(), b"bad download".to_vec());
    assert_eq!(
        second
            .synchronize(
                "fixture-account",
                &mut server,
                &AtomicBool::new(false),
                |_, _| {}
            )
            .unwrap_err()
            .code,
        "invalid_data"
    );
    assert_eq!(
        second
            .synchronization_status("fixture-account")
            .unwrap()
            .cursor,
        0
    );
    server.media.insert(hash, bytes.clone());
    sync(&second, &mut server);
    let saved = second.get_entry(&entry).unwrap();
    assert_eq!(saved.examples[0].audio.len(), 1);
    assert_eq!(
        std::fs::read(second.media_file(&saved.examples[0].audio[0].id).unwrap()).unwrap(),
        bytes
    );
    sync(&second, &mut server);
    assert_eq!(second.get_entry(&entry).unwrap().examples[0].audio.len(), 1);
}
fn word(store: &Store, text: &str, meaning: &str, target: Option<&str>) -> String {
    let existing = target.map(|id| store.get_entry(id).unwrap());
    store
        .collect(&CollectionInput {
            operation_id: Uuid::new_v4().to_string(),
            kind: "word".into(),
            text: text.into(),
            meaning: meaning.into(),
            examples: vec![ExampleInput {
                text: format!("A synthetic {text} example."),
                ..Default::default()
            }],
            target_entry_id: target.map(str::to_owned),
            expected_revision: existing.map(|e| e.revision),
        })
        .unwrap()
        .entry_id
}
pub(crate) fn sync(store: &Store, server: &mut Server) -> SyncResult {
    store
        .synchronize(
            "fixture-account",
            server,
            &AtomicBool::new(false),
            |_, _| {},
        )
        .unwrap()
}
#[test]
fn syncs_collected_quote_from_legacy_correction() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let source = store
        .add_source(&crate::vocabulary::SourceInput {
            kind: "video".into(),
            title: "Fixture".into(),
            fingerprint: "fixture".into(),
            path_hint: None,
            duration_ms: Some(1500),
        })
        .unwrap();
    let receipt = store
        .collect(&CollectionInput {
            operation_id: Uuid::new_v4().to_string(),
            kind: "word".into(),
            text: "step".into(),
            meaning: "一步".into(),
            examples: vec![ExampleInput {
                text: "One step.".into(),
                source_id: Some(source.clone()),
                location_key: "cue:0".into(),
                start_ms: Some(0),
                end_ms: Some(1000),
                ..Default::default()
            }],
            target_entry_id: None,
            expected_revision: None,
        })
        .unwrap();
    let live = &receipt.example_ids[0];
    let token = Uuid::new_v4().to_string();
    store.connection().unwrap().execute(
        "INSERT INTO occurrences(id,source_id,example_id,candidate_key,raw_text,token_start,token_end,kind) VALUES (?,?,?,'step','step',4,8,'word')",
        rusqlite::params![token, source, live],
    ).unwrap();
    let mut server = Server::default();
    sync(&store, &mut server);
    let archive = Uuid::new_v4().to_string();
    {
        let mut db = store.connection().unwrap();
        let tx = db.transaction().unwrap();
        tx.execute("INSERT INTO examples(id,source_id,location_key,identity_key,text,start_ms,end_ms,revision,created_at,archived)
            SELECT ?,source_id,location_key||':history:1',identity_key||':history:1',text,start_ms,end_ms,revision,created_at,1 FROM examples WHERE id=?",
            rusqlite::params![archive,live]).unwrap();
        tx.execute(
            "UPDATE entry_examples SET example_id=? WHERE example_id=?",
            rusqlite::params![archive, live],
        )
        .unwrap();
        tx.execute("DELETE FROM occurrences WHERE example_id=?", [live])
            .unwrap();
        tx.execute(
            "UPDATE examples SET text='Keep walking.',revision=2 WHERE id=?",
            [live],
        )
        .unwrap();
        mark_dirty(&tx, &receipt.entry_id).unwrap();
        tx.commit().unwrap();
    }
    assert_eq!(sync(&store, &mut server).pushed, 1);
    let bundle = &server.docs[&receipt.entry_id].bundle;
    assert_eq!(bundle.tables["examples"].len(), 1);
    assert_eq!(bundle.tables["examples"][0]["id"], *live);
    assert_eq!(bundle.tables["occurrences"][0]["id"], token);
    assert_eq!(
        store.get_entry(&receipt.entry_id).unwrap().examples[0].id,
        archive
    );
}

#[test]
fn bidirectional_full_history_roundtrip_and_replay_do_not_add_collections() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let first = Store::open(a.path()).unwrap();
    let second = Store::open(b.path()).unwrap();
    let id = word(&first, "reluctant", "不情愿的", None);
    let unit = first
        .review_units("all", "meaning", 0, 100)
        .unwrap()
        .remove(0);
    let q = first.review_question(&unit.id, unit.revision).unwrap();
    first
        .review_submit(&AnswerInput {
            operation_id: Uuid::new_v4().to_string(),
            question_id: q.id,
            answer: "不情愿的".into(),
            unable: false,
        })
        .unwrap();
    let other = word(&first, "harvest", "收获", None);
    let mut server = Server::default();
    assert_eq!(sync(&first, &mut server).pushed, 2);
    assert_eq!(sync(&second, &mut server).pulled, 2);
    assert_eq!(second.get_entry(&other).unwrap().meanings[0].text, "收获");
    assert_eq!(second.get_entry(&id).unwrap().collection_count, 1);
    assert_eq!(
        second.sync_export(&id).unwrap().tables["review_attempts"].len(),
        1
    );
    assert_eq!(
        second.review_units("all", "meaning", 0, 100).unwrap().into_iter()
            .find(|unit| unit.entry_id == id).unwrap()
            .state
            .streak,
        1
    );
    assert_eq!(sync(&second, &mut server).pulled, 0);
    assert_eq!(second.get_entry(&id).unwrap().collection_count, 1);
    word(&second, "reluctant", "犹豫的", Some(&id));
    sync(&second, &mut server);
    sync(&first, &mut server);
    assert_eq!(first.get_entry(&id).unwrap().collection_count, 2);
    assert_eq!(first.get_entry(&id).unwrap().meanings.len(), 2);
}
#[test]
fn a_lost_receipt_retries_old_payload_before_sending_new_edits() {
    let a = tempfile::tempdir().unwrap();
    let store = Store::open(a.path()).unwrap();
    let id = word(&store, "morning", "早上", None);
    let mut server = Server {
        lost_reply: true,
        ..Default::default()
    };
    assert_eq!(
        store
            .synchronize(
                "fixture-account",
                &mut server,
                &AtomicBool::new(false),
                |_, _| {}
            )
            .unwrap_err()
            .code,
        "network_error"
    );
    word(&store, "morning", "早安", Some(&id));
    let result = sync(&store, &mut server);
    assert_eq!(result.pushed, 2);
    assert_eq!(server.events.len(), 2);
    assert_eq!(server.received[0], server.received[1]);
    assert_ne!(server.received[1], server.received[2]);
    assert_eq!(
        server.docs[&id].bundle.tables["collection_actions"].len(),
        2
    );
}
#[test]
fn simultaneous_meaning_edits_preserve_both_versions_until_explicit_resolution() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let first = Store::open(a.path()).unwrap();
    let second = Store::open(b.path()).unwrap();
    let id = word(&first, "morning", "早上", None);
    let mut server = Server::default();
    sync(&first, &mut server);
    sync(&second, &mut server);
    for (store, text) in [(&first, "上午"), (&second, "早晨")] {
        let entry = store.get_entry(&id).unwrap();
        store
            .update_entry(&EntryUpdate {
                id: id.clone(),
                expected_revision: entry.revision,
                text: entry.text,
                meanings: vec![MeaningUpdate {
                    id: Some(entry.meanings[0].id.clone()),
                    text: text.into(),
                }],
            })
            .unwrap();
    }
    sync(&first, &mut server);
    assert_eq!(sync(&second, &mut server).conflicts, 1);
    assert_eq!(
        server.docs.len(),
        1,
        "an identity conflict must not publish an independent duplicate before a choice"
    );
    assert_eq!(second.get_entry(&id).unwrap().meanings[0].text, "早晨");
    let conflict = second
        .synchronization_conflicts("fixture-account")
        .unwrap()
        .remove(0);
    assert_eq!(conflict.remote.tables["meanings"][0]["text"], "上午");
    second
        .synchronization_resolve(
            "fixture-account",
            &ResolutionInput {
                conflict_id: conflict.id.clone(),
                choice: "local".into(),
                target_entry_id: None,
                expected_remote_revision: conflict.remote_revision,
                expected_local_revision: conflict
                    .local
                    .as_ref()
                    .and_then(|b| b.entry["revision"].as_i64()),
                expected_target_revision: None,
            },
            &mut server,
            &AtomicBool::new(false),
        )
        .unwrap();
    sync(&second, &mut server);
    sync(&first, &mut server);
    assert_eq!(first.get_entry(&id).unwrap().meanings[0].text, "早晨");
    assert_eq!(first.get_entry(&id).unwrap().collection_count, 1);
}
#[test]
fn same_spelling_requires_a_choice_and_merge_preserves_existing_actions() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let first = Store::open(a.path()).unwrap();
    let second = Store::open(b.path()).unwrap();
    let remote_id = word(&first, "morning", "早上", None);
    let local_id = word(&second, "morning", "早安", None);
    let mut server = Server::default();
    sync(&first, &mut server);
    assert_eq!(sync(&second, &mut server).conflicts, 1);
    assert_eq!(
        server.docs.len(),
        1,
        "do not publish a duplicate before choosing its identity"
    );
    assert_eq!(second.list_entries("", 0, 100).unwrap().len(), 1);
    let c = second
        .synchronization_conflicts("fixture-account")
        .unwrap()
        .remove(0);
    second
        .synchronization_resolve(
            "fixture-account",
            &ResolutionInput {
                conflict_id: c.id.clone(),
                choice: "merge".into(),
                target_entry_id: Some(local_id.clone()),
                expected_remote_revision: c.remote_revision,
                expected_local_revision: None,
                expected_target_revision: Some(second.get_entry(&local_id).unwrap().revision),
            },
            &mut server,
            &AtomicBool::new(false),
        )
        .unwrap();
    sync(&second, &mut server);
    assert_eq!(second.get_entry(&local_id).unwrap().collection_count, 2);
    assert_eq!(second.get_entry(&local_id).unwrap().meanings.len(), 2);
    assert_eq!(second.list_entries("", 0, 100).unwrap().len(), 1);
    assert_eq!(
        server.docs[&remote_id].bundle.tables["collection_actions"].len(),
        2
    );
}

#[test]
fn recomputed_projection_does_not_create_endless_echo_pushes() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let first = Store::open(a.path()).unwrap();
    let second = Store::open(b.path()).unwrap();
    let id = word(&first, "morning", "早上", None);
    let mut server = Server::default();
    sync(&first, &mut server);
    sync(&second, &mut server);
    word(&first, "morning", "上午", Some(&id));
    sync(&first, &mut server);
    assert_eq!(sync(&second, &mut server).pushed, 0);
    assert_eq!(sync(&first, &mut server).pushed, 0);
    assert_eq!(sync(&second, &mut server).pushed, 0);
    assert_eq!(server.events.len(), 2);
}
#[test]
fn malformed_download_or_missing_audio_does_not_advance_the_cursor() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let first = Store::open(a.path()).unwrap();
    let second = Store::open(b.path()).unwrap();
    let id = word(&first, "morning", "早上", None);
    let mut bundle = first.sync_export(&id).unwrap();
    let example = bundle.tables["examples"][0]["id"].clone();
    let asset = Uuid::new_v4().to_string();
    bundle.tables.get_mut("media_assets").unwrap().push(serde_json::json!({"id":asset,"recipe_key":"a".repeat(64),"digest":"b".repeat(64),"kind":"original","format":"wav","duration_ms":1000,"state":"ready","created_at":1}));
    bundle
        .tables
        .get_mut("example_media")
        .unwrap()
        .push(serde_json::json!({"example_id":example,"asset_id":asset}));
    let mut server = Server::default();
    server.events.push(RemoteDocument {
        entry_id: id,
        revision: 1,
        bundle,
    });
    assert_eq!(
        second
            .synchronize(
                "fixture-account",
                &mut server,
                &AtomicBool::new(false),
                |_, _| {}
            )
            .unwrap_err()
            .code,
        "resource_missing"
    );
    assert_eq!(
        second
            .synchronization_status("fixture-account")
            .unwrap()
            .cursor,
        0
    );
    assert!(second.list_entries("", 0, 100).unwrap().is_empty());
}
#[test]
fn deletion_is_explicit_and_archiving_preserves_history() {
    let a = tempfile::tempdir().unwrap();
    let store = Store::open(a.path()).unwrap();
    let id = word(&store, "morning", "早上", None);
    let mut server = Server::default();
    sync(&store, &mut server);
    let mut deleted = server.docs[&id].bundle.clone();
    deleted.deleted = true;
    server
        .push(&Push {
            change_id: Uuid::new_v4().to_string(),
            base_revision: 1,
            bundle: deleted,
        })
        .unwrap();
    assert_eq!(sync(&store, &mut server).conflicts, 1);
    assert_eq!(store.list_entries("", 0, 100).unwrap().len(), 1);
    let c = store
        .synchronization_conflicts("fixture-account")
        .unwrap()
        .remove(0);
    store
        .synchronization_resolve(
            "fixture-account",
            &ResolutionInput {
                conflict_id: c.id.clone(),
                choice: "archive".into(),
                target_entry_id: None,
                expected_remote_revision: c.remote_revision,
                expected_local_revision: c
                    .local
                    .as_ref()
                    .and_then(|b| b.entry["revision"].as_i64()),
                expected_target_revision: None,
            },
            &mut server,
            &AtomicBool::new(false),
        )
        .unwrap();
    assert!(store.list_entries("", 0, 100).unwrap().is_empty());
    assert_eq!(store.get_entry(&id).unwrap().collection_count, 1);
    assert_eq!(store.sync_export(&id).unwrap().tables["examples"].len(), 1);
}
#[test]
fn cancelled_sync_and_account_cursors_are_independent() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    word(&store, "morning", "早上", None);
    let mut server = Server::default();
    assert_eq!(
        store
            .synchronize(
                "fixture-account",
                &mut server,
                &AtomicBool::new(true),
                |_, _| {}
            )
            .unwrap_err()
            .code,
        "cancelled"
    );
    assert!(server.received.is_empty());
    sync(&store, &mut server);
    sync(&store, &mut server);
    assert!(
        store
            .synchronization_status("fixture-account")
            .unwrap()
            .cursor
            > 0
    );
    assert_eq!(
        store
            .synchronization_status("another-account")
            .unwrap()
            .cursor,
        0
    );
}
#[test]
fn packet_validation_rejects_runtime_paths_and_changed_event_originals() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let id = word(&store, "morning", "早上", None);
    let packet = store.sync_export(&id).unwrap();
    crate::sync_merge::validate(&packet).unwrap();
    let mut private = packet.clone();
    private.tables.get_mut("examples").unwrap()[0]["relative_path"] = "C:/private".into();
    assert!(crate::sync_merge::validate(&private).is_err());
    let mut altered: SyncBundle = packet.clone();
    altered.tables.get_mut("collection_actions").unwrap()[0]["request_hash"] =
        "f".repeat(64).into();
    assert_eq!(
        crate::sync_merge::merge(Some(&packet), &packet, &altered, Some("remote"))
            .unwrap_err()
            .code,
        "sync_conflict"
    );
}
