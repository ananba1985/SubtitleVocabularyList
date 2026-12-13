//! Compact read models shared by desktop and mobile. Full examples/audio are fetched on selection.
use crate::{error::AppError, store::Store, vocabulary::normalize};
use rusqlite::named_params;
use serde::Serialize;

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LibraryRow {
    pub id: String,
    pub text: String,
    pub definition: String,
    pub matched_context: String,
    pub collection_count: i64,
    pub example_count: i64,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudyCounts {
    pub due: i64,
    pub leech: i64,
    pub added: i64,
}

impl Store {
    pub fn library_rows(
        &self,
        search: &str,
        kind: &str,
        filter: &str,
        order: &str,
        source: &str,
        offset: u32,
    ) -> Result<Vec<LibraryRow>, AppError> {
        self.library_query(search, kind, filter, order, source, Some(offset), false)
    }

    pub(crate) fn library_query(
        &self, search: &str, kind: &str, filter: &str, order: &str, source: &str,
        offset: Option<u32>, archived: bool,
    ) -> Result<Vec<LibraryRow>, AppError> {
        let order_by = match order {
            "collected" => "collected DESC",
            "studied" => "studied DESC",
            "forgotten" => "lapses DESC",
            "new" => "e.created_at DESC",
            _ => "e.updated_at DESC",
        };
        let query = format!(
            r#"
            SELECT e.id, e.text,
                COALESCE((SELECT group_concat(m.text,'；') FROM meanings m WHERE m.entry_id=e.id),'') AS definition,
                CASE WHEN :q='' THEN '' ELSE COALESCE((
                    SELECT CASE WHEN instr(lower(x.text),:q)>0 THEN x.text
                                WHEN instr(lower(a.context_meaning),:q)>0 THEN a.context_meaning ELSE s.title END
                    FROM entry_examples a JOIN examples x ON x.id=a.example_id LEFT JOIN sources s ON s.id=x.source_id
                    WHERE a.entry_id=e.id AND (instr(lower(x.text),:q)>0 OR instr(lower(a.context_meaning),:q)>0 OR instr(lower(s.title),:q)>0)
                    LIMIT 1),'') END AS matched_context,
                (SELECT count(*) FROM collection_actions c WHERE c.entry_id=e.id AND COALESCE(json_extract(c.result_json,'$.trigger'),'manual')<>'watch_pause') AS collected,
                (SELECT count(DISTINCT example_id) FROM entry_examples a WHERE a.entry_id=e.id),
                COALESCE((SELECT max(json_extract(r.state_json,'$.lastReviewedAt')) FROM learning_units u JOIN review_states r ON r.unit_id=u.id WHERE u.entry_id=e.id),0) AS studied,
                COALESCE((SELECT max(json_extract(r.state_json,'$.lapses')) FROM learning_units u JOIN review_states r ON r.unit_id=u.id WHERE u.entry_id=e.id),0) AS lapses
            FROM entries e WHERE e.archived=:archived AND (:kind='' OR e.kind=:kind)
                AND (:q='' OR instr(e.match_key,:q)>0 OR instr(lower(definition),:q)>0 OR matched_context<>'')
                AND (:source='' OR EXISTS(SELECT 1 FROM entry_examples a JOIN examples x ON x.id=a.example_id WHERE a.entry_id=e.id AND x.source_id=:source))
                AND (:filter<>'meaning' OR definition='')
                AND (:filter<>'audio' OR NOT EXISTS(SELECT 1 FROM entry_examples a JOIN example_media em ON em.example_id=a.example_id JOIN media_assets m ON m.id=em.asset_id WHERE a.entry_id=e.id AND m.state='ready' AND m.kind='original'))
                AND (:filter<>'leech' OR EXISTS(SELECT 1 FROM learning_units u JOIN review_states r ON r.unit_id=u.id WHERE u.entry_id=e.id
                    AND NOT EXISTS(SELECT 1 FROM settings WHERE key IN ('removed:review:'||u.id,'removed:leech:'||u.id))
                    AND (json_extract(r.state_json,'$.leechActive')=1 OR (COALESCE(json_extract(r.state_json,'$.streak'),0)<3 AND
                    (SELECT count(*) FROM collection_actions c WHERE c.entry_id=e.id AND COALESCE(json_extract(c.result_json,'$.trigger'),'manual')<>'watch_pause' AND c.created_at>COALESCE(json_extract(r.state_json,'$.leechClearedAt'),0))>=3))))
            ORDER BY {order_by},e.id LIMIT :limit OFFSET :offset"#
        );
        let db = self.connection()?;
        let mut stmt = db.prepare(&query)?;
        let rows=stmt.query_map(named_params!{":q":normalize(search),":kind":kind,":source":source,":filter":filter,":offset":offset.unwrap_or(0),":limit":if offset.is_some(){41}else{-1},":archived":archived},|r| Ok(LibraryRow{
            id:r.get(0)?,text:r.get(1)?,definition:r.get(2)?,matched_context:r.get(3)?,collection_count:r.get(4)?,example_count:r.get(5)?,
        }))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn study_counts(&self) -> Result<StudyCounts, AppError> {
        let now = chrono::Local::now();
        let today = now
            .date_naive()
            .and_hms_opt(0, 0, 0)
            .unwrap()
            .and_local_timezone(chrono::Local)
            .earliest()
            .unwrap_or(now);
        let db = self.connection()?;
        Ok(db.query_row("SELECT COUNT(CASE WHEN r.due_at<=?1 THEN 1 END),
            COUNT(DISTINCT CASE WHEN NOT EXISTS(SELECT 1 FROM settings WHERE key='removed:leech:'||u.id)
                AND (json_extract(r.state_json,'$.leechActive')=1 OR
                (COALESCE(json_extract(r.state_json,'$.streak'),0)<3 AND
                (SELECT count(*) FROM collection_actions c WHERE c.entry_id=e.id AND COALESCE(json_extract(c.result_json,'$.trigger'),'manual')<>'watch_pause' AND c.created_at>COALESCE(json_extract(r.state_json,'$.leechClearedAt'),0))>=3)) THEN e.id END),
            (SELECT count(*) FROM entries WHERE archived=0 AND created_at>=?2)
            FROM learning_units u JOIN entries e ON e.id=u.entry_id JOIN review_states r ON r.unit_id=u.id WHERE e.archived=0
            AND NOT EXISTS(SELECT 1 FROM settings WHERE key='removed:review:'||u.id)
            AND (u.scope_key<>'entry' OR NOT EXISTS(SELECT 1 FROM meanings m WHERE m.entry_id=u.entry_id))",
            [now.timestamp_millis(),today.timestamp_millis()], |r|Ok(StudyCounts{due:r.get(0)?,leech:r.get(1)?,added:r.get(2)?}))?)
    }
}

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LibrarySource {
    pub id: String,
    pub title: String,
    pub video: bool,
}

impl Store {
    pub fn library_sources(&self) -> Result<Vec<LibrarySource>, AppError> {
        let db = self.connection()?;
        let mut statement = db.prepare("SELECT DISTINCT s.id,s.title,s.kind='video' AND COALESCE(s.path_hint,'')<>'' FROM sources s JOIN examples x ON s.id=x.source_id JOIN entry_examples a ON a.example_id=x.id JOIN entries e ON e.id=a.entry_id AND e.archived=0 ORDER BY s.title,s.id")?;
        let rows = statement.query_map([], |r| {
            Ok(LibrarySource {
                id: r.get(0)?,
                title: r.get(1)?,
                video: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }
}

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudyResume {
    pub episodes: Vec<LibrarySource>,
    pub reading: Option<String>,
    pub chapter: usize,
    pub sentence: usize,
}

impl Store {
    pub fn study_resume(&self) -> Result<StudyResume, AppError> {
        let db = self.connection()?;
        let episodes=db.prepare("SELECT id,title,kind='video' AND COALESCE(path_hint,'')<>'' FROM sources WHERE corpus_path IS NOT NULL ORDER BY imported_at DESC,id LIMIT 4")?
            .query_map([],|r|Ok(LibrarySource{id:r.get(0)?,title:r.get(1)?,video:r.get(2)?}))?
            .collect::<Result<Vec<_>,_>>()?;
        Ok(db.query_row("SELECT s.title,COALESCE(json_extract(p.value_json,'$.chapterIndex'),0)+1,COALESCE(json_extract(p.value_json,'$.sentenceIndex'),0)+1 FROM (SELECT 1) LEFT JOIN settings p ON p.key='practice_progress' LEFT JOIN sources s ON s.id=json_extract(p.value_json,'$.documentId')",[],|r|Ok(StudyResume{episodes,reading:r.get(0)?,chapter:r.get(1)?,sentence:r.get(2)?}))?)
    }
}
