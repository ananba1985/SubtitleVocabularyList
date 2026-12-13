mod progress;
mod queue;
mod worker;
use progress::PreparationFailure;
pub use progress::{PreparationProgress, SourceProgress};
use queue::{PreparationBatch, group_batches};

use crate::{
    application::Application,
    error::AppError,
    store::Store,
    tasks::{TaskContext, TaskSnapshot},
};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::json;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};
use uuid::Uuid;

fn retry_delay(attempt: u32) -> Duration {
    Duration::from_secs(2u64.pow(attempt.min(6)).min(60))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparationInput {
    pub source_id: String,
    pub title: String,
    pub kind: String,
    pub text: String,
    pub context: String,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PreparationReply {
    pub task: Option<TaskSnapshot>,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
pub struct PreparationStatus {
    pub state: &'static str,
}

struct ActivePreparation {
    batch: PreparationBatch,
    stage: &'static str,
}

enum PreparationEvent {
    Progress {
        id: usize,
        stage: &'static str,
        message: String,
    },
    Finished {
        id: usize,
        result: Result<Vec<Result<Option<bool>, AppError>>, AppError>,
    },
}

impl Application {
    pub fn preparation_status(&self) -> Result<PreparationStatus, AppError> {
        let state = if !self.store.preparation_enabled()? {
            "paused"
        } else if self.preparation_paused.load(Ordering::Relaxed) {
            "failed"
        } else if self.preparation_requested.load(Ordering::Relaxed)
            || self.preparation_guard.try_lock().is_err()
            || self
                .tasks
                .active()?
                .iter()
                .any(|task| task.kind == "explanation_batch")
        {
            "running"
        } else {
            "idle"
        };
        Ok(PreparationStatus { state })
    }
    pub fn start_preparation_scheduler(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        std::thread::spawn(move || {
            loop {
                let Some(app) = weak.upgrade() else {
                    break;
                };
                if app.preparation_shutdown.load(Ordering::Relaxed) {
                    break;
                }
                if app.preparation_requested.load(Ordering::Relaxed)
                    && !app.preparation_paused.load(Ordering::Relaxed)
                    && app.store.preparation_enabled().unwrap_or(false)
                    && app.tasks.active().is_ok_and(|tasks| {
                        !tasks.iter().any(|task| task.kind == "explanation_batch")
                    })
                {
                    app.preparation_requested.store(false, Ordering::Relaxed);
                    if let Err(error) = app.prepare_explanations(None, false) {
                        eprintln!("[preparation] {}", error.code);
                        app.preparation_paused.store(true, Ordering::Relaxed);
                    }
                }
                drop(app);
                std::thread::sleep(Duration::from_secs(1));
            }
        });
    }

    pub fn stop_preparation_scheduler(&self) {
        self.preparation_shutdown.store(true, Ordering::Relaxed);
    }

    pub fn pause_preparation(&self) -> Result<(), AppError> {
        let _guard = self
            .preparation_guard
            .lock()
            .map_err(|_| AppError::new("internal_error", "中文资料准备状态不可用。"))?;
        self.store.set_preparation_enabled(false)?;
        self.preparation_paused.store(true, Ordering::Relaxed);
        for task in self
            .tasks
            .active()?
            .into_iter()
            .filter(|task| task.kind == "explanation_batch")
        {
            self.tasks.cancel(&task.id)?;
        }
        Ok(())
    }

    pub fn prepare_explanations(
        self: &Arc<Self>,
        source_id: Option<String>,
        explicit: bool,
    ) -> Result<PreparationReply, AppError> {
        let _guard = self
            .preparation_guard
            .lock()
            .map_err(|_| AppError::new("internal_error", "中文资料准备状态不可用。"))?;
        if self.preparation_shutdown.load(Ordering::Relaxed) {
            return Err(AppError::new("cancelled", "应用正在退出。"));
        }
        if !explicit
            && (self.preparation_paused.load(Ordering::Relaxed)
                || !self.store.preparation_enabled()?)
        {
            return Ok(PreparationReply { task: None });
        }
        let scoped = source_id
            .as_deref()
            .map(|id| self.store.explanation_work(Some(id)))
            .transpose()?;
        if explicit && let Some(id) = source_id.as_deref() {
            self.store.use_local_translation(id)?;
        }
        if scoped.as_ref().is_some_and(|inputs| inputs.is_empty()) {
            return Ok(PreparationReply { task: None });
        }
        if explicit {
            self.store.set_preparation_enabled(true)?;
            self.preparation_paused.store(false, Ordering::Relaxed);
            self.preparation_requested.store(true, Ordering::Relaxed);
            *self
                .preparation_priority
                .lock()
                .map_err(|_| AppError::new("internal_error", "剧集优先级不可用。"))? =
                source_id.clone();
        }
        if let Some(task) = self
            .tasks
            .active()?
            .into_iter()
            .find(|task| task.kind == "explanation_batch")
        {
            if explicit {
                self.preparation_retry_epoch.fetch_add(1, Ordering::Relaxed);
            }
            return Ok(PreparationReply { task: Some(task) });
        }
        let inputs = match scoped {
            Some(inputs) => inputs,
            None => self.store.explanation_work(None)?,
        };
        if inputs.is_empty() {
            return Ok(PreparationReply { task: None });
        }
        let hash = crate::vocabulary::digest(&serde_json::to_vec(&inputs)?);
        let app = Arc::clone(self);
        let task = self.tasks.start(
            "explanation_batch",
            &Uuid::new_v4().to_string(),
            &hash,
            move |context| app.run_preparation(inputs, context),
        )?;
        Ok(PreparationReply { task: Some(task) })
    }

    fn publish_preparation(
        &self,
        context: &TaskContext,
        current: usize,
        total: usize,
        progress: &mut PreparationProgress,
        active: &HashMap<usize, ActivePreparation>,
        message: &str,
    ) {
        progress.concurrency = self.model_gate.limit();
        progress.in_flight = active.values().map(|job| job.batch.inputs.len()).sum();
        progress.waiting = active
            .values()
            .filter(|job| job.stage == "retry_wait")
            .map(|job| job.batch.inputs.len())
            .sum();
        progress.batches_in_flight = active.len();
        let stage = if !active.is_empty() && progress.waiting == progress.in_flight {
            "retry_wait"
        } else {
            "translations"
        };
        context.partial_result(json!({"preparation":progress}));
        context.progress(
            stage,
            current,
            total,
            &format!(
                "并发上限 {} · 执行中 {} 批/{} 项 · 等待重试 {} 项 · {}",
                progress.concurrency,
                progress.batches_in_flight,
                progress.in_flight,
                progress.waiting,
                message
            ),
        );
    }

    fn run_preparation(
        &self,
        inputs: Vec<PreparationInput>,
        context: TaskContext,
    ) -> Result<serde_json::Value, AppError> {
        let mut total = inputs.len();
        let mut progress = PreparationProgress {
            unit: "words_and_sentences",
            batch_size: self.model_batch_size.load(Ordering::Relaxed).clamp(1, 64),
            ..Default::default()
        };
        let mut indexes = HashMap::new();
        for input in &inputs {
            let index = *indexes.entry(input.source_id.clone()).or_insert_with(|| {
                let index = progress.sources.len();
                progress.sources.push(SourceProgress {
                    source_id: input.source_id.clone(),
                    title: input.title.clone(),
                    ..Default::default()
                });
                index
            });
            progress.sources[index].total += 1;
            if input.kind == "sentence" {
                progress.sentences_total += 1;
            } else {
                progress.words_total += 1;
            }
        }
        let mut seen = inputs
            .iter()
            .map(|input| {
                (
                    input.kind.clone(),
                    input.text.clone(),
                    input.context.clone(),
                )
            })
            .collect::<HashSet<_>>();
        let mut queue = group_batches(inputs, progress.batch_size);
        let mut priority_keys: Option<(String, HashSet<(String, String, String)>)> = None;
        let mut active = HashMap::<usize, ActivePreparation>::new();
        let (mut current, mut next_id, mut workers) = (0, 0, 0);
        let (work_sender, work_receiver) = mpsc::channel::<(usize, PreparationBatch)>();
        let work_receiver = Arc::new(Mutex::new(work_receiver));
        let (events, receiver) = mpsc::channel::<PreparationEvent>();
        let stopped = Arc::new(AtomicBool::new(false));
        context.subject(&format!("中文资料准备 · {} 份剧集", progress.sources.len()));
        self.publish_preparation(
            &context,
            current,
            total,
            &mut progress,
            &active,
            "正在安排中文资料",
        );
        std::thread::scope(|scope| {
            let result = (|| {
                loop {
                    context.check_cancelled()?;
                    if self.preparation_shutdown.load(Ordering::Relaxed) {
                        return Err(AppError::new("cancelled", "应用正在退出。"));
                    }
                    let batch_size = self.model_batch_size.load(Ordering::Relaxed).clamp(1, 64);
                    if progress.batch_size != batch_size {
                        queue = group_batches(
                            queue.drain(..).flat_map(|batch| batch.inputs).collect(),
                            batch_size,
                        );
                        progress.batch_size = batch_size;
                        self.publish_preparation(
                            &context,
                            current,
                            total,
                            &mut progress,
                            &active,
                            "已应用新的每次请求词数",
                        );
                    }
                    if self.preparation_requested.swap(false, Ordering::Relaxed) {
                        priority_keys = None;
                        let mut added = Vec::new();
                        for input in self.store.explanation_work(None)? {
                            let key = (
                                input.kind.clone(),
                                input.text.clone(),
                                input.context.clone(),
                            );
                            if seen.insert(key) {
                                let index =
                                    *indexes.entry(input.source_id.clone()).or_insert_with(|| {
                                        let index = progress.sources.len();
                                        progress.sources.push(SourceProgress {
                                            source_id: input.source_id.clone(),
                                            title: input.title.clone(),
                                            ..Default::default()
                                        });
                                        index
                                    });
                                progress.sources[index].total += 1;
                                if input.kind == "sentence" {
                                    progress.sentences_total += 1;
                                } else {
                                    progress.words_total += 1;
                                }
                                total += 1;
                                added.push(input);
                            }
                        }
                        queue.extend(group_batches(added, progress.batch_size));
                        context
                            .subject(&format!("中文资料准备 · {} 份剧集", progress.sources.len()));
                    }
                    let concurrency = self.model_gate.limit();
                    while workers < concurrency {
                        let work = Arc::clone(&work_receiver);
                        let events = events.clone();
                        let mut worker_context = context.clone();
                        worker_context.cancelled = Arc::clone(&stopped);
                        scope.spawn(move || {
                            while !worker_context.cancelled.load(Ordering::Relaxed) {
                                let next = {
                                    let work = work.lock().expect("preparation receiver lock");
                                    if worker_context.cancelled.load(Ordering::Relaxed) {
                                        break;
                                    }
                                    work.recv_timeout(Duration::from_millis(100))
                                };
                                let (id, batch) = match next {
                                    Ok(value) => value,
                                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                                };
                                let output = self.explain_prepared_batch(
                                    &batch,
                                    &worker_context,
                                    |stage, message| {
                                        let _ = events.send(PreparationEvent::Progress {
                                            id,
                                            stage,
                                            message,
                                        });
                                    },
                                );
                                let _ =
                                    events.send(PreparationEvent::Finished { id, result: output });
                            }
                        });
                        workers += 1;
                    }
                    while active.len() < concurrency && !queue.is_empty() {
                        let index = {
                            let mut priority = self.preparation_priority.lock().map_err(|_| {
                                AppError::new("internal_error", "剧集优先级不可用。")
                            })?;
                            if let Some(id) = priority.as_ref() {
                                if priority_keys.as_ref().map(|v| &v.0) != Some(id) {
                                    let keys = self
                                        .store
                                        .explanation_work(Some(id))?
                                        .into_iter()
                                        .map(|v| (v.kind, v.text, v.context))
                                        .collect();
                                    priority_keys = Some((id.clone(), keys));
                                }
                            }
                            // Shared words can be credited to a different episode.
                            let index = priority
                                .as_ref()
                                .and_then(|_| priority_keys.as_ref())
                                .and_then(|(_, keys)| {
                                    queue.iter().position(|batch| {
                                        batch.inputs.iter().any(|input| {
                                            keys.contains(&(
                                                input.kind.clone(),
                                                input.text.clone(),
                                                input.context.clone(),
                                            ))
                                        })
                                    })
                                });
                            if index.is_none() {
                                *priority = None;
                            }
                            index.unwrap_or(0)
                        };
                        let batch = queue.remove(index).unwrap();
                        next_id += 1;
                        active.insert(
                            next_id,
                            ActivePreparation {
                                batch: batch.clone(),
                                stage: "translations",
                            },
                        );
                        work_sender
                            .send((next_id, batch))
                            .map_err(|_| AppError::new("internal_error", "中文准备队列不可用。"))?;
                    }
                    if active.is_empty() && queue.is_empty() {
                        break;
                    }
                    let event = match receiver.recv_timeout(Duration::from_millis(100)) {
                        Ok(event) => event,
                        Err(mpsc::RecvTimeoutError::Timeout) => {
                            if progress.concurrency != concurrency {
                                self.publish_preparation(
                                    &context,
                                    current,
                                    total,
                                    &mut progress,
                                    &active,
                                    "已应用新的并发上限",
                                );
                            }
                            continue;
                        }
                        Err(mpsc::RecvTimeoutError::Disconnected) => {
                            return Err(AppError::new("internal_error", "中文准备结果不可用。"));
                        }
                    };
                    let message = match event {
                        PreparationEvent::Progress { id, stage, message } => {
                            let Some(job) = active.get_mut(&id) else {
                                continue;
                            };
                            job.stage = stage;
                            let source = &progress.sources[indexes[&job.batch.inputs[0].source_id]];
                            format!("{} · 本集 {}/{}", message, source.current, source.total)
                        }
                        PreparationEvent::Finished { id, result } => {
                            let job = active.remove(&id).unwrap();
                            let results = result.unwrap_or_else(|error| {
                                job.batch
                                    .inputs
                                    .iter()
                                    .map(|_| Err(error.clone()))
                                    .collect()
                            });
                            for (input, result) in job.batch.inputs.iter().zip(results) {
                                match result {
                                    Ok(None) => progress.skipped += 1,
                                    Ok(Some(true)) => progress.generated += 1,
                                    Ok(Some(false)) => progress.reused += 1,
                                    Err(error)
                                        if matches!(
                                            error.code.as_str(),
                                            "invalid_data" | "invalid_input"
                                        ) =>
                                    {
                                        progress.failed += 1;
                                        if progress.failures.len() < 20 {
                                            progress.failures.push(PreparationFailure {
                                                source: input.title.clone(),
                                                text: input.text.clone(),
                                                message: error.message.clone(),
                                            });
                                        }
                                    }
                                    Err(error) => {
                                        if error.code != "cancelled" {
                                            self.preparation_paused.store(true, Ordering::Relaxed);
                                        }
                                        return Err(error);
                                    }
                                }
                                current += 1;
                                if input.kind == "sentence" {
                                    progress.sentences_current += 1;
                                } else {
                                    progress.words_current += 1;
                                }
                                progress.sources[indexes[&input.source_id]].current += 1;
                            }
                            let source = &progress.sources[indexes[&job.batch.inputs[0].source_id]];
                            format!(
                                "{} · 本集 {}/{}",
                                source.title, source.current, source.total
                            )
                        }
                    };
                    self.publish_preparation(
                        &context,
                        current,
                        total,
                        &mut progress,
                        &active,
                        &message,
                    );
                }
                progress.in_flight = 0;
                progress.waiting = 0;
                progress.batches_in_flight = 0;
                Ok(json!({"preparation":progress}))
            })();
            stopped.store(true, Ordering::Relaxed);
            drop(work_sender);
            result
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{application::Settings, explanations::Explanation, tasks::TaskManager};
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::mpsc,
        thread::JoinHandle,
        time::Instant,
    };

    // These existing retry/concurrency fixtures exercise word preparation only.
    // The integration test covers the complete word + sentence pipeline.
    trait PreparedTestRead {
        fn prepared_value(
            &self,
            text: &str,
            context: &str,
        ) -> Result<Option<Explanation>, AppError>;
    }
    impl PreparedTestRead for Store {
        fn prepared_value(
            &self,
            text: &str,
            context: &str,
        ) -> Result<Option<Explanation>, AppError> {
            self.prepared_explanation(text, context).map(|value| {
                value
                    .map(|value| value.value)
                    .filter(|value| !value.meaning.is_empty())
            })
        }
    }

    fn seed(store: &Store, id: &str, words: &[(&str, &str)]) {
        let connection = store.connection().unwrap();
        connection.execute("INSERT INTO sources(id,kind,title,fingerprint,duration_ms,corpus_path,audio_path,text_source,imported_at,created_at) VALUES (?,'video',?,?,1000,'fixture.json','fixture.wav','embedded_text',1,1)", params![id,format!("Synthetic Drama S01E01 {id}"),id]).unwrap();
        for (index, (text, context)) in words.iter().enumerate() {
            let example = format!("{id}-example-{index}");
            connection.execute("INSERT INTO examples(id,source_id,location_key,identity_key,text,start_ms,end_ms,created_at) VALUES (?,?,?,?,?,0,1000,1)", params![example,id,example,example,context]).unwrap();
            connection.execute("INSERT INTO occurrences(id,source_id,example_id,candidate_key,raw_text,token_start,token_end,kind) VALUES (?,?,?,?,?,0,1,'word')", params![format!("{id}-occurrence-{index}"),id,example,crate::vocabulary::normalize(text),text]).unwrap();
        }
        drop(connection);
        for (_, sentence) in words {
            store
                .save_sentence_translation(sentence, &value().translation, "fixture", "fixture")
                .unwrap();
        }
    }
    fn value() -> Explanation {
        Explanation {
            meaning: "合成中文词义".into(),
            translation: "合成原句译文。".into(),
            notes: "合成中文用法说明。".into(),
        }
    }
    fn response(stream: &mut std::net::TcpStream, valid: bool) {
        response_with_status(stream, valid, 200);
    }
    fn response_with_status(stream: &mut std::net::TcpStream, valid: bool, status: u16) {
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut data = Vec::new();
        loop {
            let mut buffer = [0; 4096];
            let size = stream.read(&mut buffer).unwrap();
            assert!(size > 0);
            data.extend_from_slice(&buffer[..size]);
            if let Some(end) = data.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                let header = String::from_utf8_lossy(&data[..end]);
                let length: usize = header
                    .lines()
                    .find_map(|line| {
                        line.to_lowercase()
                            .strip_prefix("content-length:")
                            .map(|value| value.trim().parse().unwrap())
                    })
                    .unwrap();
                if data.len() >= end + 4 + length {
                    break;
                }
            }
        }
        let content = if valid {
            serde_json::to_string(&value()).unwrap()
        } else {
            "invalid model json".into()
        };
        let body = json!({"choices":[{"message":{"content":content}}]}).to_string();
        write!(stream,"HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
    }
    fn model_server(valid: Vec<bool>) -> (String, JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            for flag in valid {
                let (mut stream, _) = listener.accept().unwrap();
                response(&mut stream, flag);
            }
        });
        (url, handle)
    }
    fn application(store: Arc<Store>, url: String) -> Arc<Application> {
        Arc::new(Application::new(
            Arc::clone(&store),
            TaskManager::new(store, Arc::new(|_| {})),
            Settings {
                model_url: url,
                model_batch_size: 1,
                offline_mode: true,
                ..Default::default()
            },
        ))
    }
    fn wait_until(mut ready: impl FnMut() -> bool) {
        let started = Instant::now();
        while !ready() {
            assert!(started.elapsed() < Duration::from_secs(8));
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn finish(app: &Application, task: &TaskSnapshot) -> TaskSnapshot {
        wait_until(|| app.tasks.get(&task.id).unwrap().terminal());
        app.tasks.get(&task.id).unwrap()
    }

    #[test]
    fn same_sentence_targets_share_one_request_and_keep_cached_explanations() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        let sentence =
            "Initially, the reluctant apprentice carefully adjusted the unfamiliar apparatus.";
        let words = [
            "initially",
            "the",
            "reluctant",
            "apprentice",
            "carefully",
            "adjusted",
            "unfamiliar",
            "apparatus",
        ];
        seed(
            &store,
            "episode",
            &words
                .iter()
                .map(|word| (*word, sentence))
                .collect::<Vec<_>>(),
        );
        let cached = value();
        store
            .save_explanation("initially", sentence, &cached, "cached", "cached")
            .unwrap();
        store
            .save_explanation("initially", "", &cached, "cached", "cached")
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let real_model = std::env::var("SVL_VALIDATE_BATCH_MODEL_URL").ok();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut data = Vec::new();
            let (body_start, body_length) = loop {
                let mut buffer = [0; 4096];
                let size = stream.read(&mut buffer).unwrap();
                assert!(size > 0);
                data.extend_from_slice(&buffer[..size]);
                if let Some(end) = data.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                    let length = String::from_utf8_lossy(&data[..end])
                        .lines()
                        .find_map(|line| {
                            line.to_lowercase()
                                .strip_prefix("content-length:")
                                .map(|value| value.trim().parse::<usize>().unwrap())
                        })
                        .unwrap();
                    if data.len() >= end + 4 + length {
                        break (end + 4, length);
                    }
                }
            };
            let request: serde_json::Value =
                serde_json::from_slice(&data[body_start..body_start + body_length]).unwrap();
            let input: serde_json::Value =
                serde_json::from_str(request["messages"][1]["content"].as_str().unwrap()).unwrap();
            assert_eq!(input["context"], "");
            assert_eq!(input["targets"].as_array().unwrap().len(), 7);
            let body = if let Some(model_url) = real_model {
                reqwest::blocking::Client::builder()
                    .no_proxy()
                    .timeout(Duration::from_secs(65))
                    .build()
                    .unwrap()
                    .post(format!(
                        "{}/v1/chat/completions",
                        model_url.trim_end_matches('/')
                    ))
                    .json(&request)
                    .send()
                    .unwrap()
                    .error_for_status()
                    .unwrap()
                    .bytes()
                    .unwrap()
                    .to_vec()
            } else {
                let items = input["targets"].as_array().unwrap().iter().map(|target| json!({"id":target["id"],"meaning":format!("合成释义 {}",target["text"].as_str().unwrap()),"notes":"合成中文用法。"})).collect::<Vec<_>>();
                let content = json!({"translation":"合成原句译文。","items":items}).to_string();
                json!({"choices":[{"message":{"content":content}}]})
                    .to_string()
                    .into_bytes()
            };
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();
            stream.write_all(&body).unwrap();
        });
        let app = application(Arc::clone(&store), url);
        let mut settings = app.settings().unwrap();
        settings.model_batch_size = 8;
        app.save_settings(settings).unwrap();
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        let started = Instant::now();
        let ended = loop {
            let snapshot = app.tasks.get(&task.id).unwrap();
            if snapshot.terminal() {
                break snapshot;
            }
            if started.elapsed() > Duration::from_secs(90) {
                app.pause_preparation().unwrap();
                panic!("normal batch request did not complete");
            }
            std::thread::sleep(Duration::from_millis(100));
        };
        assert_eq!(ended.state, "succeeded");
        assert_eq!(ended.current, 7);
        assert_eq!(ended.total, 7);
        assert_eq!(ended.result.unwrap()["preparation"]["generated"], 7);
        assert_eq!(
            store
                .prepared_value("initially", sentence)
                .unwrap()
                .unwrap(),
            cached
        );
        let translations = words[1..]
            .iter()
            .map(|word| {
                store
                    .prepared_value(word, sentence)
                    .unwrap()
                    .unwrap()
                    .translation
            })
            .collect::<HashSet<_>>();
        assert_eq!(translations.len(), 1);
        assert!(store.explanation_work(None).unwrap().is_empty());
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
        server.join().unwrap();
        println!(
            "Shared-context normal path: one HTTP request, seven saved explanations, cached entry preserved."
        );
    }

    #[test]
    fn saved_batch_size_regroups_pending_requests_when_changed() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        let sentence =
            "The reluctant apprentice carefully adjusted unfamiliar equipment yesterday.";
        let words = [
            "reluctant",
            "apprentice",
            "carefully",
            "adjusted",
            "unfamiliar",
            "equipment",
            "yesterday",
        ];
        seed(
            &store,
            "episode",
            &words
                .iter()
                .map(|word| (*word, sentence))
                .collect::<Vec<_>>(),
        );
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = application(Arc::clone(&store), url.clone());
        let mut defaults = app.settings().unwrap();
        defaults.model_batch_size = 8;
        app.save_settings(defaults).unwrap();
        assert_eq!(app.settings().unwrap().model_batch_size, 8);
        let mut settings = app.settings().unwrap();
        settings.model_batch_size = 3;
        assert_eq!(app.save_settings(settings).unwrap().model_batch_size, 3);
        drop(app);
        drop(store);
        let store = Arc::new(Store::open(directory.path()).unwrap());
        let app = application(Arc::clone(&store), url);
        assert_eq!(app.settings().unwrap().model_batch_size, 3);
        let (reached, boundary) = mpsc::channel();
        let (release, gate) = mpsc::channel();
        let server = std::thread::spawn(move || {
            let mut counts = Vec::new();
            for index in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut data = Vec::new();
                let body_start = loop {
                    let mut buffer = [0; 4096];
                    let size = stream.read(&mut buffer).unwrap();
                    assert!(size > 0);
                    data.extend_from_slice(&buffer[..size]);
                    if let Some(end) = data.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                        let length = String::from_utf8_lossy(&data[..end])
                            .lines()
                            .find_map(|line| {
                                line.to_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|value| value.trim().parse::<usize>().unwrap())
                            })
                            .unwrap();
                        if data.len() >= end + 4 + length {
                            break end + 4;
                        }
                    }
                };
                let request: serde_json::Value =
                    serde_json::from_slice(&data[body_start..]).unwrap();
                let input: serde_json::Value =
                    serde_json::from_str(request["messages"][1]["content"].as_str().unwrap())
                        .unwrap();
                assert_eq!(input["context"], sentence);
                let targets = input["targets"].as_array().unwrap();
                counts.push(targets.len());
                if index == 0 {
                    reached.send(()).unwrap();
                    gate.recv_timeout(Duration::from_secs(5)).unwrap();
                }
                let items = targets
                    .iter()
                    .map(|target| {
                        json!({
                            "id":target["id"],"meaning":"合成中文词义","notes":"合成中文用法。"
                        })
                    })
                    .collect::<Vec<_>>();
                let content = json!({"translation":"合成原句译文。","items":items}).to_string();
                let body = json!({"choices":[{"message":{"content":content}}]}).to_string();
                write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
            }
            counts
        });
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        boundary.recv_timeout(Duration::from_secs(5)).unwrap();
        let mut settings = app.settings().unwrap();
        settings.model_batch_size = 4;
        app.save_settings(settings).unwrap();
        release.send(()).unwrap();
        let ended = finish(&app, &task);
        assert_eq!(ended.state, "succeeded");
        assert_eq!((ended.current, ended.total), (7, 7));
        let progress = &ended.result.unwrap()["preparation"];
        assert_eq!(progress["generated"], 7);
        assert_eq!(progress["batchSize"], 4);
        assert_eq!(server.join().unwrap(), vec![3, 4]);
        assert!(store.explanation_work(None).unwrap().is_empty());
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
        println!(
            "Batch setting normal path: saved 3 survives reopen; changing to 4 produces requests of 3 and 4; seven explanations saved."
        );
    }

    #[test]
    fn saved_concurrency_runs_two_preparation_requests_in_parallel() {
        use std::sync::{Barrier, atomic::AtomicUsize};
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(
            &store,
            "episode",
            &[
                ("reluctant", "She is reluctant."),
                ("patient", "Stay patient."),
            ],
        );
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let together = Arc::new(Barrier::new(2));
        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let observed = Arc::clone(&peak);
        let server = std::thread::spawn(move || {
            let mut handlers = Vec::new();
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let together = Arc::clone(&together);
                let active = Arc::clone(&active);
                let peak = Arc::clone(&peak);
                handlers.push(std::thread::spawn(move || {
                    let count = active.fetch_add(1, Ordering::Relaxed) + 1;
                    peak.fetch_max(count, Ordering::Relaxed);
                    together.wait();
                    response(&mut stream, true);
                    active.fetch_sub(1, Ordering::Relaxed);
                }));
            }
            for handler in handlers {
                handler.join().unwrap();
            }
        });
        let app = application(Arc::clone(&store), url.clone());
        assert_eq!(app.settings().unwrap().model_concurrency, 1);
        let mut settings = app.settings().unwrap();
        settings.model_concurrency = 2;
        assert_eq!(app.save_settings(settings).unwrap().model_concurrency, 2);
        drop(app);
        drop(store);
        let store = Arc::new(Store::open(directory.path()).unwrap());
        let app = application(Arc::clone(&store), url);
        assert_eq!(app.settings().unwrap().model_concurrency, 2);
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        let task = finish(&app, &task);
        assert_eq!(task.state, "succeeded");
        assert_eq!(task.current, 2);
        assert_eq!(task.total, 2);
        assert_eq!(observed.load(Ordering::Relaxed), 2);
        let result = task.result.unwrap();
        assert_eq!(result["preparation"]["generated"], 2);
        assert_eq!(result["preparation"]["concurrency"], 2);
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
        assert!(store.explanation_work(None).unwrap().is_empty());
        server.join().unwrap();
    }

    #[test]
    fn batch_skips_saved_and_known_material_and_keeps_partial_invalid_results_in_one_record() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(
            &store,
            "episode",
            &[
                ("reluctant", "She is reluctant."),
                ("reluctant", "Remain reluctant."),
                ("patient", "Stay patient."),
                ("ready", "I am ready."),
            ],
        );
        store.set_known_target("word", "ready", true).unwrap();
        store
            .save_explanation(
                "reluctant",
                "She is reluctant.",
                &value(),
                "legacy",
                "old model",
            )
            .unwrap();
        assert_eq!(store.explanation_work(None).unwrap().len(), 2);
        let (url, server) = model_server(vec![true, false, false]);
        let app = application(Arc::clone(&store), url);
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        let final_task = finish(&app, &task);
        assert_eq!(final_task.state, "succeeded");
        assert_eq!(final_task.current, 2);
        let result = final_task.result.unwrap();
        assert_eq!(result["preparation"]["generated"], 1);
        assert_eq!(result["preparation"]["failed"], 1);
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
        assert_eq!(store.explanation_work(None).unwrap().len(), 1);
        assert!(store.list_entries("", 0, 20).unwrap().is_empty());
        assert_eq!(
            store
                .connection()
                .unwrap()
                .query_row(
                    "SELECT COUNT(*) FROM tasks WHERE kind='explanation'",
                    [],
                    |row| row.get::<_, i64>(0)
                )
                .unwrap(),
            0
        );
        server.join().unwrap();
    }

    #[test]
    fn cancel_and_reopen_keep_completed_material_and_explicit_continue_only_fills_missing_items() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(
            &store,
            "episode",
            &[
                ("reluctant", "She is reluctant."),
                ("patient", "Stay patient."),
                ("ready", "I am ready."),
            ],
        );
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let (reached, boundary) = mpsc::channel();
        let (release, gate) = mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut first, _) = listener.accept().unwrap();
            response(&mut first, true);
            let (mut second, _) = listener.accept().unwrap();
            reached.send(()).unwrap();
            gate.recv_timeout(Duration::from_secs(5)).unwrap();
            response(&mut second, true);
        });
        let app = application(Arc::clone(&store), url);
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        boundary.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(
            store
                .prepared_value("reluctant", "She is reluctant.")
                .unwrap()
                .is_some()
        );
        app.pause_preparation().unwrap();
        assert_eq!(app.tasks.get(&task.id).unwrap().state, "cancel_requested");
        app.tasks.cancel(&task.id).unwrap();
        release.send(()).unwrap();
        assert_eq!(finish(&app, &task).state, "cancelled");
        assert_eq!(app.preparation_status().unwrap().state, "paused");
        server.join().unwrap();
        drop(app);
        drop(store);
        let store = Arc::new(Store::open(directory.path()).unwrap());
        assert_eq!(store.explanation_work(None).unwrap().len(), 2);
        assert!(!store.preparation_enabled().unwrap());
        let (url, server) = model_server(vec![true, true]);
        let app = application(Arc::clone(&store), url);
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        assert_eq!(finish(&app, &task).current, 2);
        assert!(store.explanation_work(None).unwrap().is_empty());
        assert!(app.prepare_explanations(None, true).unwrap().task.is_none());
        server.join().unwrap();
    }

    #[test]
    fn scheduler_prepares_existing_and_newly_imported_sources_without_opening_preview() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(&store, "first", &[("reluctant", "She is reluctant.")]);
        let (url, server) = model_server(vec![true, true]);
        let app = application(Arc::clone(&store), url);
        app.start_preparation_scheduler();
        wait_until(|| {
            store
                .prepared_value("reluctant", "She is reluctant.")
                .unwrap()
                .is_some()
        });
        seed(&store, "next", &[("fresh", "A fresh start.")]);
        app.preparation_requested.store(true, Ordering::Relaxed);
        wait_until(|| {
            store
                .prepared_value("fresh", "A fresh start.")
                .unwrap()
                .is_some()
        });
        wait_until(|| app.tasks.active().unwrap().is_empty());
        app.stop_preparation_scheduler();
        assert!(store.explanation_work(None).unwrap().is_empty());
        assert!(
            app.tasks
                .history(0, 10)
                .unwrap()
                .items
                .iter()
                .all(|task| task.kind == "explanation_batch")
        );
        server.join().unwrap();
    }

    #[test]
    fn connection_failure_waits_in_one_task_and_manual_pause_cancels_retries() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(&store, "episode", &[("reluctant", "She is reluctant.")]);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);
        let app = application(Arc::clone(&store), url);
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        wait_until(|| app.tasks.get(&task.id).unwrap().stage == "retry_wait");
        let waiting = app.tasks.get(&task.id).unwrap();
        assert_eq!(waiting.state, "running");
        assert!(waiting.error.is_none());
        assert!(waiting.message.contains("2 秒后自动重试"));
        assert_eq!(waiting.current, 0);
        assert_eq!(waiting.total, 1);
        assert_eq!(waiting.result.unwrap()["preparation"]["failed"], 0);
        assert_eq!(app.preparation_status().unwrap().state, "running");
        assert_eq!(store.explanation_work(None).unwrap().len(), 1);
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 0);
        let cancelled_at = Instant::now();
        app.pause_preparation().unwrap();
        assert_eq!(finish(&app, &task).state, "cancelled");
        assert!(cancelled_at.elapsed() < Duration::from_secs(1));
        assert_eq!(app.preparation_status().unwrap().state, "paused");
        assert!(
            app.prepare_explanations(None, false)
                .unwrap()
                .task
                .is_none()
        );
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
    }

    #[test]
    fn busy_model_recovers_automatically_without_another_task_or_duplicate_progress() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(
            &store,
            "episode",
            &[
                ("reluctant", "She is reluctant."),
                ("patient", "Stay patient."),
            ],
        );
        store
            .save_explanation("patient", "Stay patient.", &value(), "old", "old")
            .unwrap();
        store
            .save_explanation("patient", "", &value(), "old", "old")
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for status in [503, 200] {
                let (mut stream, _) = listener.accept().unwrap();
                response_with_status(&mut stream, true, status);
            }
        });
        let app = application(Arc::clone(&store), url);
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        wait_until(|| app.tasks.get(&task.id).unwrap().stage == "retry_wait");
        let final_task = finish(&app, &task);
        assert_eq!(final_task.state, "succeeded");
        assert_eq!(final_task.current, 1);
        assert_eq!(final_task.total, 1);
        assert_eq!(final_task.result.unwrap()["preparation"]["generated"], 1);
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
        assert!(store.explanation_work(None).unwrap().is_empty());
        server.join().unwrap();
    }

    #[test]
    fn manual_retry_wakes_the_existing_task_after_connection_is_restored() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(&store, "episode", &[("reluctant", "She is reluctant.")]);
        let reserved = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = reserved.local_addr().unwrap();
        drop(reserved);
        let app = application(Arc::clone(&store), format!("http://{address}"));
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        wait_until(|| app.tasks.get(&task.id).unwrap().stage == "retry_wait");
        let listener = TcpListener::bind(address).unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            response(&mut stream, true);
        });
        let started = Instant::now();
        let retry = app.prepare_explanations(None, true).unwrap().task.unwrap();
        assert_eq!(retry.id, task.id);
        assert_eq!(finish(&app, &task).state, "succeeded");
        assert!(started.elapsed() < Duration::from_secs(1));
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
        server.join().unwrap();
    }

    #[test]
    fn invalid_output_is_retried_once_and_only_the_valid_value_is_saved() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(&store, "episode", &[("reluctant", "She is reluctant.")]);
        let (url, server) = model_server(vec![false, true]);
        let app = application(Arc::clone(&store), url);
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        let final_task = finish(&app, &task);
        assert_eq!(final_task.state, "succeeded");
        assert_eq!(final_task.current, 1);
        let result = final_task.result.unwrap();
        assert_eq!(result["preparation"]["generated"], 1);
        assert_eq!(result["preparation"]["failed"], 0);
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
        assert!(store.explanation_work(None).unwrap().is_empty());
        server.join().unwrap();
    }

    #[test]
    fn permanent_http_error_ends_the_batch_with_a_manual_retry_path() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(directory.path()).unwrap());
        seed(&store, "episode", &[("reluctant", "She is reluctant.")]);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            response_with_status(&mut stream, true, 400);
        });
        let app = application(Arc::clone(&store), url);
        let task = app.prepare_explanations(None, true).unwrap().task.unwrap();
        let final_task = finish(&app, &task);
        assert_eq!(final_task.state, "failed");
        let error = final_task.error.unwrap();
        assert_eq!(error.code, "provider_unavailable");
        assert!(!error.retryable);
        assert!(error.message.contains("HTTP 400"));
        assert_eq!(app.preparation_status().unwrap().state, "failed");
        assert_eq!(app.tasks.history(0, 10).unwrap().total, 1);
        assert_eq!(store.explanation_work(None).unwrap().len(), 1);
        server.join().unwrap();
        let (url, server) = model_server(vec![true]);
        let mut settings = app.settings().unwrap();
        settings.model_url = url;
        app.save_settings(settings).unwrap();
        let retry = app.prepare_explanations(None, true).unwrap().task.unwrap();
        assert_eq!(finish(&app, &retry).state, "succeeded");
        assert!(store.explanation_work(None).unwrap().is_empty());
        server.join().unwrap();
    }

    #[test]
    fn failed_ocr_words_and_echoed_sentences_are_repaired_with_originals_preserved() {
        // Real captures can be replayed locally without committing user media
        // or requests. CI uses the equivalent synthetic inputs below.
        let replay = std::env::var_os("SVL_PREPARATION_CONTENT_REPLAY_DIR").map(std::path::PathBuf::from);
        let words = ["ahal", "quinceariera", "snhickering"];
        let sentences: Vec<String> = if let Some(root) = &replay {
            let failures: serde_json::Value = serde_json::from_slice(&std::fs::read(root.join("failures.json")).unwrap()).unwrap();
            failures.as_array().unwrap()[3..].iter().map(|item| item["text"].as_str().unwrap().to_owned()).collect()
        } else {
            (0..10).map(|id| format!("| will open chapter {id}." )).collect()
        };
        let original_response = if let Some(root) = &replay {
            std::fs::read(root.join("sentences.response.json")).unwrap()
        } else {
            json!({"choices":[{"message":{"content":json!({"items":sentences.iter().enumerate().map(|(id,text)|json!({"id":id,"translation":text})).collect::<Vec<_>>()} ).to_string()}}]}).to_string().into_bytes()
        };
        let fixed_response = if let Some(root) = &replay {
            std::fs::read(root.join("sentences-final.response.json")).unwrap()
        } else {
            json!({"choices":[{"message":{"content":json!({"items":(0..10).map(|id|json!({"id":id,"translation":format!("我会打开第{id}章。") })).collect::<Vec<_>>()} ).to_string()}}]}).to_string().into_bytes()
        };
        if let Some(root) = &replay {
            for word in words {
                let raw: serde_json::Value = serde_json::from_slice(&std::fs::read(root.join(format!("{word}.response.json"))).unwrap()).unwrap();
                let content = raw["choices"][0]["message"]["content"].as_str().unwrap();
                let mut value: Explanation = serde_json::from_str(content).unwrap();
                value.normalize_model_fields(word);
                let error = value.validate("").unwrap_err();
                let diagnostic = crate::explanations::model_output_error(error, content);
                assert!(diagnostic.message.contains(&value.notes));
            }
        }
        let expected: serde_json::Value = serde_json::from_slice(&fixed_response).unwrap();
        let expected: serde_json::Value = serde_json::from_str(expected["choices"][0]["message"]["content"].as_str().unwrap()).unwrap();
        let directory = tempfile::tempdir().unwrap();
        std::fs::create_dir(directory.path().join("dictionaries")).unwrap();
        let dictionary = rusqlite::Connection::open(directory.path().join("dictionaries/base.sqlite3")).unwrap();
        dictionary.execute_batch("CREATE TABLE dictionary_entries(word TEXT PRIMARY KEY,meaning TEXT); CREATE TABLE dictionary_aliases(form TEXT PRIMARY KEY,lemma TEXT); CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT); INSERT INTO metadata VALUES ('source','synthetic dictionary fixture'); INSERT INTO dictionary_entries VALUES ('aha','啊哈'),('snicker','窃笑'),('quinceanera','女孩十五岁生日的成人礼');").unwrap();
        drop(dictionary);
        let store = Arc::new(Store::open(directory.path()).unwrap());
        {
            let connection = store.connection().unwrap();
            connection.execute("INSERT INTO sources(id,kind,title,fingerprint,corpus_path,text_source,imported_at,created_at) VALUES ('pgs','video','Synthetic OCR','pgs-fixture','fixture.json','pgs_ocr',1,1)", []).unwrap();
            for (index,text) in words.iter().copied().chain(sentences.iter().map(String::as_str)).enumerate() {
                let id = format!("example-{index}");
                connection.execute("INSERT INTO examples(id,source_id,location_key,identity_key,text,start_ms,end_ms,created_at) VALUES (?,'pgs',?,?,?,0,1000,1)",params![id,id,id,text]).unwrap();
                if index < words.len() {
                    connection.execute("INSERT INTO occurrences(id,source_id,example_id,candidate_key,raw_text,token_start,token_end,kind) VALUES (?,'pgs',?,?,?,0,1,'word')",params![id,id,text,text]).unwrap();
                }
            }
        }
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (attempt,response) in [original_response,fixed_response].into_iter().enumerate() {
                let (mut stream,_) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut data = Vec::new();
                let request: serde_json::Value = loop {
                    let mut buffer = [0;4096];
                    let size = stream.read(&mut buffer).unwrap();
                    assert!(size>0);
                    data.extend_from_slice(&buffer[..size]);
                    if let Some(end) = data.windows(4).position(|part|part==b"\r\n\r\n") {
                        let length: usize = String::from_utf8_lossy(&data[..end]).lines().find_map(|line|line.to_lowercase().strip_prefix("content-length:").map(|n|n.trim().parse().unwrap())).unwrap();
                        if data.len()>=end+4+length { break serde_json::from_slice(&data[end+4..end+4+length]).unwrap(); }
                    }
                };
                let input: serde_json::Value = serde_json::from_str(request["messages"][1]["content"].as_str().unwrap()).unwrap();
                assert_eq!(input["sentences"].as_array().unwrap().len(),10);
                for item in input["sentences"].as_array().unwrap() {
                    assert!(!item["text"].as_str().unwrap().split_whitespace().any(|word|word=="|"));
                }
                if attempt==1 { assert!(input["previousFailure"].as_str().unwrap().contains("translation")); }
                assert!(request["messages"][0]["content"].as_str().unwrap().contains("实际中文译文"));
                write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",response.len()).unwrap();
                stream.write_all(&response).unwrap();
            }
        });
        let app = application(Arc::clone(&store), url);
        let worker = Arc::clone(&app);
        let sentence_inputs = sentences.clone();
        let reports = Arc::new(Mutex::new(Vec::new()));
        let observed = Arc::clone(&reports);
        let task = app.tasks.start("explanation_batch", &Uuid::new_v4().to_string(), "ocr-content-replay", move |context| {
            let make_input = |text: String, kind: &str| PreparationInput { source_id:"pgs".into(),title:"Synthetic OCR".into(),kind:kind.into(),text,context:String::new() };
            let batch = PreparationBatch { inputs:words.iter().map(|word|make_input((*word).into(),"word")).collect() };
            let values = worker.explain_prepared_batch(&batch,&context,|_,_|{})?;
            assert_eq!(values.len(),3);
            assert!(values.iter().all(|value|matches!(value,Ok(Some(false)))));
            let batch = PreparationBatch { inputs:sentence_inputs.into_iter().map(|text|make_input(text,"sentence")).collect() };
            let values = worker.explain_prepared_batch(&batch,&context,|stage,message|observed.lock().unwrap().push((stage,message)))?;
            assert_eq!(values.len(),10);
            assert!(values.iter().all(|value|matches!(value,Ok(Some(true)))));
            Ok(json!({"resolvedWords":3,"savedSentences":10}))
        }).unwrap();
        let completed = finish(&app,&task);
        assert_eq!(completed.state,"succeeded");
        server.join().unwrap();
        assert!(reports.lock().unwrap().iter().any(|(stage,_)|*stage=="retry_wait"));
        for word in words {
            let prepared = store.prepared_explanation(word,"").unwrap().unwrap();
            assert!(prepared.value.notes.contains("已核对 PGS"));
            assert!(prepared.value.notes.contains("原字幕文字保留"));
        }
        for (index,sentence) in sentences.iter().enumerate() {
            assert_eq!(store.sentence_translation(sentence).unwrap().unwrap(),expected["items"][index]["translation"].as_str().unwrap());
            let original: String = store.connection().unwrap().query_row("SELECT text FROM examples WHERE id=?",[format!("example-{}",index+3)],|row|row.get(0)).unwrap();
            assert_eq!(&original,sentence);
        }
        assert!(store.list_entries("",0,40).unwrap().is_empty());
    }

    #[test]
    fn connection_retry_delay_grows_and_remains_bounded() {
        assert_eq!(retry_delay(1), Duration::from_secs(2));
        assert_eq!(retry_delay(2), Duration::from_secs(4));
        assert_eq!(retry_delay(u32::MAX), Duration::from_secs(60));
    }
}
