use super::{AppState, background, background_project};
use crate::error::AppError;
use crate::site_connection::ConnectionStatus;
use std::sync::Arc;

#[svl_ipc_macros::command]
pub(crate) async fn device_sync_get(app: AppState<'_>) -> Result<crate::device_sync::DeviceSyncState, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.device_sync_state()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn device_sync_update(app: AppState<'_>, input: crate::device_sync::DeviceSyncPreferences) -> Result<crate::device_sync::DeviceSyncPreferences, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.device_sync_update(input)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn device_sync_bind(app: AppState<'_>, expected_account: String) -> Result<crate::device_sync::DeviceSyncState, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.device_sync_bind(expected_account)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn connection_disconnect(app: AppState<'_>) -> Result<(), AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.connection_disconnect()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn connection_status(app: AppState<'_>) -> Result<ConnectionStatus, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.connection_status()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn connection_start(
    app: AppState<'_>,
    operation_id: String,
    replace: bool,
) -> Result<crate::tasks::TaskHandle<crate::site_connection::ConnectionStatus>, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.connection_start(operation_id, replace)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn connection_check(
    app: AppState<'_>,
    operation_id: String,
) -> Result<crate::tasks::TaskHandle<crate::site_connection::ConnectionStatus>, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.connection_check(operation_id)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn connection_open(app: AppState<'_>) -> Result<(), AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.connection_open()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn sync_status(
    app: AppState<'_>,
) -> Result<crate::synchronization::SyncStatus, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.sync_status()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn sync_conflicts(
    app: AppState<'_>,
) -> Result<Vec<crate::ipc_dto::SyncConflictView>, AppError> {
    let app = Arc::clone(app.inner());
    background_project(move || app.sync_conflicts()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn sync_metered_start(app:AppState<'_>,operation_id:String,include_episodes:Option<bool>)->Result<crate::tasks::TaskHandle<crate::tasks::results::SyncTaskResult>,AppError> {
    let app=Arc::clone(app.inner());background(move||app.sync_start_with_metered(operation_id,true,include_episodes.unwrap_or(false))).await
}

#[svl_ipc_macros::command]
pub(crate) async fn sync_start(
    app: AppState<'_>,
    operation_id: String,
    include_episodes: Option<bool>,
) -> Result<crate::tasks::TaskHandle<crate::tasks::results::SyncTaskResult>, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.sync_start_with_metered(operation_id, false, include_episodes.unwrap_or(false))).await
}

#[svl_ipc_macros::command]
pub(crate) async fn sync_resolve(
    app: AppState<'_>,
    input: crate::synchronization::ResolutionInput,
    operation_id: String,
) -> Result<crate::tasks::TaskHandle<crate::tasks::results::SyncResolution>, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.sync_resolve(input, operation_id)).await
}
