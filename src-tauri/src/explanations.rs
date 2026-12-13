use crate::{error::AppError, store::Store};
use chrono::Utc;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PreparedExplanation {
    #[serde(flatten)]
    pub value: Explanation,
    pub meaning_scope: &'static str,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
pub struct Explanation {
    pub meaning: String,
    pub translation: String,
    pub notes: String,
}

pub fn validate_input(text: &str, context: &str) -> Result<(), AppError> {
    if text.trim().is_empty() || text.chars().count() > 4000 || context.chars().count() > 20000 {
        return Err(AppError::new(
            "invalid_input",
            "请提供有效的词语和有限语境。",
        ));
    }
    Ok(())
}

pub(crate) fn model_output_error(mut error: AppError, content: &str) -> AppError {
    let content: String = content.chars().take(16000).collect();
    error.message.push_str(&format!("\n模型返回内容：{content}"));
    error
}

impl Explanation {
    pub(crate) fn normalize_model_fields(&mut self, original: &str) {
        self.recover_name_meaning(original);
        // Some models keep a product/name verbatim in meaning and put its
        // complete Chinese definition in notes. Preserve that explanation as
        // the meaning instead of rejecting the whole response or inventing one.
        if !Self::valid_meaning(&self.meaning)
            && crate::vocabulary::normalize(&self.meaning) == crate::vocabulary::normalize(original)
            && Self::valid_meaning(&self.notes)
        {
            self.meaning = std::mem::take(&mut self.notes).trim().to_owned();
        }
    }

    pub(crate) fn recover_name_meaning(&mut self, original: &str) {
        if !self.meaning.trim().is_empty()
            || !original.chars().next().is_some_and(char::is_uppercase)
            || ["可能", "疑似", "不确定", "无法确定", "不是人名", "并非人名", "不是姓氏", "并非姓氏"]
                .iter().any(|word| self.notes.contains(word))
        {
            return;
        }
        let category = if ["为姓氏", "是姓氏"].iter().any(|word| self.notes.contains(word)) {
            "姓氏"
        } else if ["为人名", "是人名"].iter().any(|word| self.notes.contains(word)) {
            "人名"
        } else { return; };
        self.meaning = format!("{category}：{original}（保留原拼写）");
    }

    pub(crate) fn valid_meaning(meaning: &str) -> bool {
        let meaning = meaning.trim().trim_start_matches(['"', '“']);
        meaning.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
            && !["无此单词", "没有这个单词", "该词不存在", "未找到该词", "无法识别该词", "无法识别此词", "可能为拼写错误", "请检查拼写"]
                .iter().any(|diagnosis| meaning.starts_with(diagnosis))
    }

    pub fn validate(&self, context: &str) -> Result<(), AppError> {
        let chinese = |value: &str| {
            value
                .chars()
                .any(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
        };
        if !Self::valid_meaning(&self.meaning) {
            return Err(AppError::new("invalid_data", "模型的 meaning 字段未提供有效中文释义。"));
        }
        if (!context.trim().is_empty() && !chinese(&self.translation))
            || [&self.meaning, &self.translation, &self.notes]
                .iter()
                .any(|value| value.chars().count() > 16000)
        {
            return Err(AppError::new(
                "invalid_data",
                "模型解释缺少有效中文词义或译文，请重试。",
            ));
        }
        Ok(())
    }
}

impl Store {
    pub(crate) fn ocr_dictionary_explanation(&self, text: &str) -> Result<Option<Explanation>, AppError> {
        let Some(value) = self.base_dictionary()?.ocr_explanation(text)? else { return Ok(None); };
        let witnessed: bool = self.connection()?.query_row(
            "SELECT EXISTS(SELECT 1 FROM occurrences o JOIN sources s ON s.id=o.source_id JOIN examples e ON e.id=o.example_id WHERE o.candidate_key=? AND s.text_source IN ('pgs_ocr','pgs_ocr_partial','pgs_ocr_speech') AND e.location_key NOT LIKE 'speech:%' AND e.archived=0)",
            [crate::vocabulary::normalize(text)], |row| row.get(0),
        )?;
        Ok(witnessed.then_some(value))
    }

    pub(crate) fn model_sentence_text(&self, sentence: &str) -> Result<String, AppError> {
        if !sentence.contains('|') { return Ok(sentence.to_owned()); }
        let ocr: bool = self.connection()?.query_row(
            "SELECT EXISTS(SELECT 1 FROM examples e JOIN sources s ON s.id=e.source_id WHERE e.text=? AND s.text_source IN ('pgs_ocr','pgs_ocr_partial','pgs_ocr_speech') AND e.location_key NOT LIKE 'speech:%' AND e.archived=0)",
            [sentence], |row| row.get(0),
        )?;
        if !ocr { return Ok(sentence.to_owned()); }
        let characters: Vec<_> = sentence.chars().collect();
        Ok(characters.iter().enumerate().map(|(index, &character)| {
            if character == '|'
                && (index == 0 || characters[index - 1].is_whitespace())
                && (index + 1 == characters.len() || characters[index + 1].is_whitespace())
            { 'I' } else { character }
        }).collect())
    }

    // A definition remains shared by word. One original occurrence only supplies
    // case and a usage clue, so names and deliberate spellings are not mistaken
    // for nonexistent lowercase English words.
    pub(crate) fn definition_reference(&self, text: &str) -> Result<Option<(String, String)>, AppError> {
        let connection = self.connection()?;
        let occurrence = connection.query_row(
            "SELECT o.raw_text,e.source_id,e.start_ms,e.end_ms FROM occurrences o JOIN examples e ON e.id=o.example_id JOIN sources s ON s.id=o.source_id WHERE o.candidate_key=? AND e.archived=0 ORDER BY s.imported_at DESC,e.start_ms LIMIT 1",
            [crate::vocabulary::normalize(text)], |row| Ok((row.get::<_,String>(0)?, row.get::<_,String>(1)?, row.get::<_,i64>(2)?, row.get::<_,i64>(3)?)),
        ).optional()?;
        let Some((raw, source, start, end)) = occurrence else { return Ok(None); };
        // Bitmap cues split sentences: the following cue can explicitly say
        // "a man we met...". A bounded neighboring window retains that clue.
        let mut query = connection.prepare("SELECT text FROM examples WHERE source_id=? AND archived=0 AND start_ms BETWEEN ? AND ? ORDER BY start_ms LIMIT 9")?;
        let lines = query.query_map(params![source,start.saturating_sub(10000),end.saturating_add(10000)], |row| row.get::<_,String>(0))?.collect::<Result<Vec<_>,_>>()?;
        let reference = lines.join("\n").chars().take(4000).collect();
        Ok(Some((raw, reference)))
    }

    pub fn explanation(&self, text: &str, context: &str) -> Result<Option<Explanation>, AppError> {
        validate_input(text, context)?;
        Ok(self
            .connection()?
            .query_row(
                "SELECT meaning,translation,notes FROM explanations WHERE target=? AND context=?",
                params![
                    if context.trim().is_empty() {
                        crate::vocabulary::normalize(text)
                    } else {
                        text.trim().to_owned()
                    },
                    context
                ],
                |row| {
                    Ok(Explanation {
                        meaning: row.get(0)?,
                        translation: row.get(1)?,
                        notes: row.get(2)?,
                    })
                },
            )
            .optional()?
            .filter(|value| value.validate(context).is_ok()))
    }

    pub fn prepared_explanation(
        &self,
        text: &str,
        context: &str,
    ) -> Result<Option<PreparedExplanation>, AppError> {
        if let Some(mut value) = self.explanation(text, context)? {
            // A context-specific definition stays intact when the user revises the sentence.
            if !context.trim().is_empty()
                && let Some(translation) = self.connection()?.query_row(
                    "SELECT translation FROM sentence_translations WHERE sentence=? AND (model_url='file://offline' OR model_url LIKE 'prepared://%')",
                    [context.trim()], |r| r.get(0),
                ).optional()?
            {
                value.translation = translation;
            }
            return Ok(Some(PreparedExplanation {
                value,
                meaning_scope: if context.trim().is_empty() {
                    "general"
                } else {
                    "context"
                },
            }));
        }
        let (mut value, meaning_scope) = if let Some(value) = self.explanation(text, "")? {
            (value, "general")
        } else if let Some(value) = self.dictionary_explanation(text)? {
            (value, "dictionary")
        } else if let Some(value) = self.ocr_dictionary_explanation(text)? {
            (value, "dictionary")
        } else {
            return Ok(self.sentence_translation(context)?.map(|translation| {
                PreparedExplanation {
                    value: Explanation {
                        meaning: String::new(),
                        translation,
                        notes: String::new(),
                    },
                    meaning_scope: "translation",
                }
            }));
        };
        value.translation = self.sentence_translation(context)?.unwrap_or_default();
        Ok(Some(PreparedExplanation {
            value,
            meaning_scope,
        }))
    }

    // A cached sentence alone must not masquerade as a word definition.
    pub fn available_word_explanation(
        &self,
        text: &str,
        context: &str,
    ) -> Result<Option<PreparedExplanation>, AppError> {
        Ok(self.prepared_explanation(text, context)?.filter(|value| !value.value.meaning.is_empty()))
    }

    pub fn sentence_translation(&self, sentence: &str) -> Result<Option<String>, AppError> {
        Ok(self
            .connection()?
            .query_row(
                "SELECT translation FROM sentence_translations WHERE sentence=?",
                [sentence.trim()],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn save_sentence_translation(
        &self,
        sentence: &str,
        translation: &str,
        model_url: &str,
        model_name: &str,
    ) -> Result<(), AppError> {
        let db = self.connection()?;
        Self::insert_sentence_translation(&db, sentence, translation, model_url, model_name)?;
        Ok(())
    }

    pub(crate) fn insert_sentence_translation(
        db: &rusqlite::Connection,
        sentence: &str,
        translation: &str,
        model_url: &str,
        model_name: &str,
    ) -> Result<bool, AppError> {
        validate_input(sentence, "")?;
        if !translation
            .chars()
            .any(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
            || translation.chars().count() > 16000
        {
            return Err(AppError::new("invalid_data", "未获得有效中文句子译文。"));
        }
        Ok(db.execute("INSERT INTO sentence_translations(sentence,translation,model_url,model_name,created_at) VALUES (?,?,?,?,?) ON CONFLICT(sentence) DO NOTHING", params![sentence.trim(),translation,model_url,model_name,Utc::now().timestamp_millis()])? > 0)
    }

    // Keep the first valid durable result when requests or legacy imports race.
    // Generated annotations never modify confirmed vocabulary or learning records.
    pub fn save_explanation(
        &self,
        text: &str,
        context: &str,
        value: &Explanation,
        model_url: &str,
        model_name: &str,
    ) -> Result<Explanation, AppError> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let (saved, _) = Self::insert_explanation(&transaction, text, context, value, model_url, model_name)?;
        transaction.commit()?;
        Ok(saved)
    }

    pub(crate) fn insert_explanation(
        transaction: &rusqlite::Transaction<'_>,
        text: &str,
        context: &str,
        value: &Explanation,
        model_url: &str,
        model_name: &str,
    ) -> Result<(Explanation, bool), AppError> {
        validate_input(text, context)?;
        value.validate(context)?;
        let text = if context.trim().is_empty() {
            crate::vocabulary::normalize(text)
        } else {
            text.trim().to_owned()
        };
        if model_url.len() > 4000 || model_name.len() > 1000 {
            return Err(AppError::new("invalid_input", "模型来源标识过长。"));
        }
        let mut changed = transaction.execute(
            "INSERT INTO explanations(target,context,meaning,translation,notes,model_url,model_name,created_at)
             VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(target,context) DO NOTHING",
            params![text.trim(), context, value.meaning, value.translation, value.notes, model_url, model_name, Utc::now().timestamp_millis()],
        )? > 0;
        let mut saved = transaction.query_row(
            "SELECT meaning,translation,notes FROM explanations WHERE target=? AND context=?",
            params![text.trim(), context],
            |row| {
                Ok(Explanation {
                    meaning: row.get(0)?,
                    translation: row.get(1)?,
                    notes: row.get(2)?,
                })
            },
        )?;
        // Older versions accepted spelling diagnostics as meanings. Only replace
        // such invalid generated cache rows; confirmed vocabulary lives elsewhere.
        if saved.validate(context).is_err() {
            transaction.execute("UPDATE explanations SET meaning=?,translation=?,notes=?,model_url=?,model_name=?,created_at=? WHERE target=? AND context=?", params![value.meaning,value.translation,value.notes,model_url,model_name,Utc::now().timestamp_millis(),text.trim(),context])?;
            saved = value.clone();
            changed = true;
        }
        if !context.trim().is_empty() {
            transaction.execute("INSERT INTO sentence_translations(sentence,translation,model_url,model_name,created_at) VALUES (?,?,?,?,?) ON CONFLICT(sentence) DO NOTHING", params![context.trim(),value.translation,model_url,model_name,Utc::now().timestamp_millis()])?;
        }
        Ok((saved, changed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        application::{Application, Settings},
        tasks::{TaskManager, TaskSnapshot},
    };
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::Arc,
        time::{Duration, Instant},
    };

    fn finish(app: &Application, task: crate::tasks::TaskHandle<Explanation>) -> TaskSnapshot {
        let started = Instant::now();
        loop {
            let current = app.tasks.get(&task.id).unwrap();
            if current.terminal() {
                return current;
            }
            assert!(started.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn model_result_is_durable_before_success_and_reused_after_restart_with_another_model() {
        let directory = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let model_url = format!("http://{}", listener.local_addr().unwrap());
        let expected = value("不同的");
        let response = serde_json::json!({"choices":[{"message":{"content":serde_json::to_string(&expected).unwrap()}}]}).to_string();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut request = Vec::new();
            let mut buffer = [0; 4096];
            loop {
                let count = stream.read(&mut buffer).unwrap();
                assert!(count > 0);
                request.extend_from_slice(&buffer[..count]);
                if let Some(end) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&request[..end]);
                    let length: usize = header
                        .lines()
                        .find_map(|line| {
                            line.to_lowercase()
                                .strip_prefix("content-length:")
                                .map(|value| value.trim().parse().unwrap())
                        })
                        .unwrap();
                    if request.len() >= end + 4 + length {
                        break;
                    }
                }
            }
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", response.len(), response).unwrap();
        });
        {
            let store = Arc::new(Store::open(directory.path()).unwrap());
            let app = Application::new(
                Arc::clone(&store),
                TaskManager::new(Arc::clone(&store), Arc::new(|_| {})),
                Settings {
                    model_url,
                    ..Settings::default()
                },
            );
            let task = finish(
                &app,
                app.explain_start(
                    "different".into(),
                    "Take a different route.".into(),
                    uuid::Uuid::new_v4().to_string(),
                )
                .unwrap(),
            );
            assert_eq!(task.state, "succeeded", "{:?}", task.error);
            assert_eq!(
                store
                    .explanation("different", "Take a different route.")
                    .unwrap(),
                Some(expected.clone())
            );
            assert_eq!(
                serde_json::from_value::<Explanation>(task.result.unwrap()).unwrap(),
                expected
            );
        }
        server.join().unwrap();
        let unused_model = TcpListener::bind("127.0.0.1:0").unwrap();
        unused_model.set_nonblocking(true).unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        let app = Application::new(
            Arc::clone(&store),
            TaskManager::new(Arc::clone(&store), Arc::new(|_| {})),
            Settings {
                model_url: format!("http://{}", unused_model.local_addr().unwrap()),
                model_name: "Different model".into(),
                offline_mode: true,
                ..Settings::default()
            },
        );
        let task = finish(
            &app,
            app.explain_start(
                "different".into(),
                "Take a different route.".into(),
                uuid::Uuid::new_v4().to_string(),
            )
            .unwrap(),
        );
        assert_eq!(task.state, "succeeded");
        assert_eq!(
            serde_json::from_value::<Explanation>(task.result.unwrap()).unwrap(),
            expected
        );
        assert_eq!(
            unused_model.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }

    fn value(meaning: &str) -> Explanation {
        Explanation {
            meaning: meaning.into(),
            translation: "走一条不同的路线。".into(),
            notes: "形容词，修饰路线。".into(),
        }
    }

    #[test]
    fn annotations_survive_reopen_without_eviction_or_vocabulary_side_effects() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let original = value("不同的");
        store
            .save_explanation(
                " different ",
                "Take a different route.",
                &original,
                "http://127.0.0.1:8096",
                "Qwen",
            )
            .unwrap();
        assert_eq!(
            store
                .save_explanation(
                    "different",
                    "Take a different route.",
                    &value("不同的（重复导入）"),
                    "legacy",
                    "old"
                )
                .unwrap(),
            original
        );
        store
            .save_explanation(
                "different",
                "We're very different.",
                &value("有差异的"),
                "local",
                "Qwen",
            )
            .unwrap();
        for index in 0..510 {
            store
                .save_explanation(
                    &format!("word{index}"),
                    "",
                    &value("合成词义"),
                    "local",
                    "Qwen",
                )
                .unwrap();
        }
        drop(store);
        let reopened = Store::open(directory.path()).unwrap();
        assert_eq!(
            reopened
                .explanation("different", "Take a different route.")
                .unwrap(),
            Some(original)
        );
        assert_eq!(
            reopened
                .explanation("different", "We're very different.")
                .unwrap()
                .unwrap()
                .meaning,
            "有差异的"
        );
        assert!(
            reopened
                .explanation("different", "Corrected context.")
                .unwrap()
                .is_none()
        );
        let connection = reopened.connection().unwrap();
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM explanations", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 512);
        for table in ["entries", "collection_actions", "learning_units"] {
            assert_eq!(
                connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row
                        .get::<_, i64>(0))
                    .unwrap(),
                0
            );
        }
    }

    #[test]
    fn invalid_or_non_chinese_results_are_not_persisted() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        for invalid in [
            value("different"),
            Explanation {
                translation: "English only".into(),
                ..value("不同的")
            },
        ] {
            assert_eq!(
                store
                    .save_explanation(
                        "different",
                        "Take a different route.",
                        &invalid,
                        "local",
                        "Qwen"
                    )
                    .unwrap_err()
                    .code,
                "invalid_data"
            );
        }
        assert!(
            store
                .explanation("different", "Take a different route.")
                .unwrap()
                .is_none()
        );
    }
}
