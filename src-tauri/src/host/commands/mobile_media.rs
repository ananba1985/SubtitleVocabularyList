use super::{AppState, background};
use crate::{error::AppError, mobile_video::{self, VideoControl, VideoState, VideoStudy, VideoViewport}, tasks::TaskHandle};

#[svl_ipc_macros::command]
pub(crate) async fn video_collection_draft(app:AppState<'_>,revision:u64,text:String,kind:String,meaning:String)->Result<crate::mobile_capture::FrameDraft,AppError> {
    let app=app.inner().clone();background(move||app.video_collection_draft(revision,text,kind,meaning)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_translation_set(app:AppState<'_>,revision:u64,translation:String)->Result<(),AppError> {
    let app=app.inner().clone();background(move||{
        let context=app.video_learning()?.context.filter(|c|c.revision==revision).ok_or_else(||AppError::new("conflict","暂停对白已变化。"))?;
        app.store.save_sentence_translation(&context.text,&translation,"manual://android","manual")?;
        let state=mobile_video::state(&app.store)?;
        mobile_video::control(&app.store,VideoControl{session_id:state.session_id,action:"pause_internal".into(),value:None,text:None,kind:None})?;
        Ok(())
    }).await
}

#[svl_ipc_macros::command]
pub(crate) async fn video_library(app: AppState<'_>) -> Result<mobile_video::VideoLibrary, AppError> {
    let app = app.inner().clone(); background(move || mobile_video::library(&app.store)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_learning_get(app: AppState<'_>) -> Result<crate::mobile_learning::VideoLearning, AppError> {
    let app = app.inner().clone(); background(move ||app.video_learning()).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_learning_visible(app: AppState<'_>, revision: u64, visible: bool) -> Result<(), AppError> {
    let app = app.inner().clone(); background(move ||app.video_learning_visible(revision,visible)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_learning_skip(app: AppState<'_>, revision: u64) -> Result<(), AppError> {
    let app = app.inner().clone(); background(move ||app.video_learning_skip(revision)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_pick(app: AppState<'_>, folder: bool) -> Result<Option<String>, AppError> {
    let app = app.inner().clone();
    background(move || mobile_video::pick(&app.store, folder)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_open(app: AppState<'_>, uri: String) -> Result<VideoState, AppError> {
    let app = app.inner().clone(); background(move || mobile_video::open(&app.store,&uri)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_state(app: AppState<'_>) -> Result<VideoState, AppError> {
    let app = app.inner().clone(); background(move || mobile_video::state(&app.store)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_context(app: AppState<'_>) -> Result<Option<crate::watch::WatchContext>, AppError> {
    let app = app.inner().clone(); background(move || mobile_video::context(&app.store,&mobile_video::state(&app.store)?)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_control(app: AppState<'_>, control: VideoControl) -> Result<VideoState, AppError> {
    let app = app.inner().clone(); background(move || mobile_video::control(&app.store,control)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_viewport(viewport: VideoViewport) -> Result<(), AppError> { background(move || mobile_video::viewport(viewport)).await }
#[svl_ipc_macros::command]
pub(crate) async fn video_study(app: AppState<'_>, uri: String) -> Result<Option<VideoStudy>, AppError> {
    let app = app.inner().clone(); background(move || mobile_video::study(&app.store,&uri)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_index_start(app: AppState<'_>, uri: String, operation_id: String) -> Result<TaskHandle<VideoStudy>, AppError> {
    let app = app.inner().clone(); background(move || app.video_index_start(uri,operation_id)).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_subtitle_add(app: AppState<'_>, uri: String, language: String, operation_id: String) -> Result<TaskHandle<VideoStudy>, AppError> {
    let app = app.inner().clone(); background(move || app.video_subtitle_add(uri,language,operation_id)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn video_folder_pick() -> Result<Vec<mobile_video::MediaRef>, AppError> {
    background(|| {
        let files = mobile_video::pick_videos(true)?;
        if files.len() > 100 {
            return Err(AppError::new("invalid_input", "批量索引最多支持 100 个视频。仅需连播时，可直接使用“打开文件夹”。"));
        }
        Ok(files)
    }).await
}
#[svl_ipc_macros::command]
pub(crate) async fn video_folder_index(app:AppState<'_>,files:Vec<crate::mobile_video::MediaRef>,operation_id:String)->Result<TaskHandle<Vec<VideoStudy>>,AppError>{
    let app=app.inner().clone();background(move||app.video_folder_index(files,operation_id)).await
}
