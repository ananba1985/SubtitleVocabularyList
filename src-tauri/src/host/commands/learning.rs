use super::{AppState, background};
use crate::error::AppError;
use crate::{
    corpus::CandidateExample,
    reviews::{AnswerInput, Attempt, CorrectionInput, Question, ReviewUnit},
};
#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
use crate::speech::SystemVoice;
use std::sync::Arc;

#[svl_ipc_macros::command]
pub(crate) async fn speech_settings_open() -> Result<(), AppError> {
    #[cfg(all(target_os = "android", feature = "mobile"))]
    return background(crate::mobile_platform::speech_settings_open).await;
    #[cfg(not(all(target_os = "android", feature = "mobile")))]
    Err(AppError::new("provider_unavailable", "请在系统设置中管理本地英语声音。"))
}

#[svl_ipc_macros::command]
pub(crate) async fn audio_open(app: AppState<'_>, path: String, start_ms: Option<u64>, end_ms: Option<u64>, speed: Option<f64>) -> Result<crate::clip_audio::ClipAudioState, AppError> {
    let app = Arc::clone(app.inner());
    background(move || crate::clip_audio::open(&app.store, &path, start_ms, end_ms, speed)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn audio_state(session_id: String) -> Result<crate::clip_audio::ClipAudioState, AppError> {
    background(move || crate::clip_audio::state(&session_id)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn audio_control(session_id: String, action: crate::clip_audio::ClipAudioAction, position_ms: Option<u64>) -> Result<crate::clip_audio::ClipAudioState, AppError> {
    background(move || crate::clip_audio::control(&session_id, action, position_ms)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn review_units(
    app: AppState<'_>,
    mode: String,
    dimension: String,
    entry_id: Option<String>,
    offset: u32,
    limit: u32,
) -> Result<Vec<ReviewUnit>, AppError> {
    let app = app.inner().clone();
    background(move || match entry_id {
        Some(id) => app.store.review_for_entry(&mode, &dimension, offset, limit, &id),
        None => app.store.review_units(&mode, &dimension, offset, limit),
    }).await
}

#[svl_ipc_macros::command]
pub(crate) async fn review_question(
    app: AppState<'_>,
    unit_id: String,
    expected_revision: i64,
) -> Result<Question, AppError> {
    let app = app.inner().clone();
    background(move || app.store.review_question(&unit_id, expected_revision)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn review_hint(
    app: AppState<'_>,
    question_id: String,
) -> Result<String, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.store.review_hint(&question_id)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn review_submit(
    app: AppState<'_>,
    input: AnswerInput,
) -> Result<Attempt, AppError> {
    let app = app.inner().clone();
    background(move || app.store.review_submit(&input)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn review_correct(
    app: AppState<'_>,
    input: CorrectionInput,
) -> Result<Attempt, AppError> {
    let app = app.inner().clone();
    background(move || app.store.review_correct(&input)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn review_history(
    app: AppState<'_>,
    unit_id: Option<String>,
    offset: u32,
    limit: u32,
) -> Result<Vec<Attempt>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.review_history(unit_id.as_deref(), offset, limit)).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn review_audio_start(
    app: AppState<'_>,
    question_id: String,
    operation_id: String,
) -> Result<crate::tasks::TaskHandle<crate::tasks::results::ReviewAudio>, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.review_audio_start(question_id, operation_id)).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn practice_get(
    app: AppState<'_>,
) -> Result<Option<crate::practice::PracticeState>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.practice_get()).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn practice_import(
    app: AppState<'_>,
    document: crate::practice::PracticeDocument,
) -> Result<crate::practice::PracticeState, AppError> {
    let app = app.inner().clone();
    background(move || app.store.practice_import(document)).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn practice_episode(
    app: AppState<'_>,
    source_id: Option<String>,
) -> Result<crate::practice::PracticeState, AppError> {
    let app = app.inner().clone();
    background(move || app.store.practice_episode(source_id)).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn practice_progress_save(
    app: AppState<'_>,
    document_id: String,
    progress: crate::practice::PracticeProgress,
) -> Result<(), AppError> {
    let app = app.inner().clone();
    background(move || app.store.practice_progress_save(&document_id, progress)).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn practice_audio_save(
    app: AppState<'_>,
    bytes: Vec<u8>,
) -> Result<String, AppError> {
    let app = app.inner().clone();
    background(move || app.store.practice_audio_save(&bytes)).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn practice_example(
    app: AppState<'_>,
    document_id: String,
    chapter: usize,
    sentence: usize,
) -> Result<CandidateExample, AppError> {
    let app = app.inner().clone();
    background(move || app.store.practice_example(&document_id, chapter, sentence)).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn speech_voices() -> Result<Vec<SystemVoice>, AppError> {
    background(crate::speech::voices).await
}

#[cfg(any(all(windows, feature = "desktop"), all(target_os = "android", feature = "mobile")))]
#[svl_ipc_macros::command]
pub(crate) async fn speech_start(
    app: AppState<'_>,
    text: String,
    operation_id: String,
    voice_id: Option<String>,
) -> Result<crate::tasks::TaskHandle<crate::tasks::results::SpeechAudio>, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.speech_start(text, operation_id, voice_id)).await
}

#[derive(serde::Serialize,serde::Deserialize)]
#[cfg_attr(feature="ipc-types",derive(ts_rs::TS))]
#[serde(rename_all="camelCase")]
pub(crate) struct PracticeFile {name:String,data:String}
#[svl_ipc_macros::command]
pub(crate) async fn practice_file_pick()->Result<PracticeFile,AppError>{
    background(||{
        #[derive(serde::Deserialize)]struct Picked{files:Vec<crate::mobile_video::MediaRef>}
        let picked:Picked=crate::mobile_video::invoke("pickDocuments",serde_json::json!({"kind":"course"}))?;
        let file=picked.files.into_iter().next().ok_or_else(||AppError::new("cancelled","已取消选择阅读文件。"))?;
        crate::mobile_video::invoke("readPracticeFile",serde_json::json!({"uri":file.uri,"title":file.title}))
    }).await
}
