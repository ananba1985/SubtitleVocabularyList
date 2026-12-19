//! Explicit opt-in normal path using the real actor, an invisible HWND and isolated storage.
use super::*;
use crate::{application::Settings, store::Store, tasks::TaskManager};
use std::{path::PathBuf, sync::mpsc::Receiver, thread};

struct HiddenWindow(HWND);
impl HiddenWindow {
    fn new() -> Self {
        unsafe {
            let instance = GetModuleHandleW(None).unwrap();
            let class = WNDCLASSW {
                style: CS_OWNDC,
                lpfnWndProc: Some(procedure),
                hInstance: instance.into(),
                lpszClassName: w!("SVL_BackgroundPlaybackTest"),
                ..Default::default()
            };
            assert_ne!(RegisterClassW(&class), 0);
            let window = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                class.lpszClassName,
                w!("SVL invisible playback test"),
                WS_POPUP,
                0,
                0,
                960,
                600,
                None,
                None,
                Some(instance.into()),
                None,
            )
            .unwrap();
            assert!(!IsWindowVisible(window).as_bool());
            Self(window)
        }
    }
}
unsafe extern "system" fn procedure(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}
impl Drop for HiddenWindow {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.0).unwrap();
        }
    }
}

fn wait(actor: &mut Actor, messages: &Receiver<Message>, ready: impl Fn(&Actor) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline {
        while let Ok(message) = messages.try_recv() {
            actor.receive(message);
        }
        actor.tick();
        if ready(actor) {
            return;
        }
        thread::sleep(Duration::from_millis(8));
    }
    panic!(
        "Normal playback did not reach expected state: {}",
        serde_json::to_string(&actor.state).unwrap()
    );
}
fn control(actor: &mut Actor, action: &str, value: Option<f64>, text: Option<&str>) {
    actor
        .control(WatchControl {
            action: action.into(),
            value,
            text: text.map(String::from),
            expected_revision: None,
        })
        .unwrap();
}
fn select(actor: &mut Actor, action: &str) {
    actor
        .playlist(
            PlaylistChange {
                action: action.into(),
                paths: vec![],
                index: Some(0),
                destination: None,
            },
            vec![],
        )
        .unwrap();
}

#[test]
#[ignore = "requires an explicit fresh output directory and silent bilingual fixture"]
fn normal_background_flow() {
    let root = PathBuf::from(
        std::env::var_os("SVL_PLAYER_TEST_OUTPUT").expect("SVL_PLAYER_TEST_OUTPUT required"),
    );
    let fixture = PathBuf::from(
        std::env::var_os("SVL_PLAYER_TEST_VIDEO").expect("SVL_PLAYER_TEST_VIDEO required"),
    );
    assert!(
        !root.exists(),
        "Preserve old acceptance data; choose a fresh directory"
    );
    std::fs::create_dir_all(root.join("Series")).unwrap();
    let root = dunce::canonicalize(root).unwrap();
    for name in ["Episode2.mkv", "Episode10.mkv"] {
        std::fs::copy(&fixture, root.join("Series").join(name)).unwrap();
    }
    let english = root.join("External English.srt");
    let chinese = root.join("External Chinese.srt");
    std::fs::write(
        &english,
        "1\n00:00:00,000 --> 00:01:00,000\nWe are ready.\n",
    )
    .unwrap();
    std::fs::write(
        &chinese,
        "1\n00:00:00,000 --> 00:01:00,000\n我们准备好了。\n",
    )
    .unwrap();
    let store = Arc::new(Store::open(root.join("Data")).unwrap());
    let mut playback = PlaybackState::default();
    playback.preferences.muted = true;
    store.save_playback_state(&playback).unwrap();
    let tasks = TaskManager::new(store.clone(), Arc::new(|_| {}));
    let application = Arc::new(Application::new(
        store.clone(),
        tasks,
        Settings {
            watch_auto_collect: false,
            offline_mode: true,
            ..Default::default()
        },
    ));
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .any_thread()
        .build(context)
        .unwrap();
    assert!(app.webview_windows().is_empty());
    let window = HiddenWindow::new();
    let dll = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.tools/runtime/mpv/libmpv-2.dll");
    let engine = mpv::Engine::new(window.0, &dll, &root.join("cache")).unwrap();
    engine
        .command(json!(["set_property", "aid", "no"]))
        .unwrap();
    let (sender, receiver) = mpsc::channel();
    let mut actor = Actor::new(
        engine,
        application,
        app.handle().clone(),
        Arc::default(),
        sender,
        window.0.0 as isize,
    );
    let inbox = files::FileInbox::default();
    inbox.push(
        vec![root.join("Series").to_string_lossy().into_owned()],
        false,
    );
    inbox.push(vec![english.to_string_lossy().into_owned()], false);
    inbox.push(vec![chinese.to_string_lossy().into_owned()], false);
    while let Some(request) = inbox.take().unwrap() {
        actor
            .files(
                store
                    .playback_files(&request.paths, request.activate)
                    .unwrap(),
            )
            .unwrap();
    }
    wait(&mut actor, &receiver, |a| {
        a.state.loaded && a.engine.property("secondary-sub-text") == json!("我们准备好了。")
    });
    assert_eq!(actor.state.playback.playlist.len(), 2);
    assert_eq!(actor.state.playback.playlist[0].title, "Episode2");
    assert_eq!(actor.state.playback.playlist[1].title, "Episode10");
    let first_path = actor.state.path.clone();
    let first_session = actor.state.session_id.clone();
    assert!(!actor.engine.flag("pause"));
    control(&mut actor, "pause", None, None);
    assert_eq!(actor.engine.property("sub-text"), json!("We are ready."));

    control(&mut actor, "subtitle", Some(1.0), None);
    control(&mut actor, "subtitle_delay", Some(0.25), None);
    select(&mut actor, "next");
    wait(&mut actor, &receiver, |a| {
        a.state.loaded && a.state.path != first_path
    });
    let saved = store.watch_progress_for(&first_path).unwrap().unwrap();
    assert_eq!(
        saved.subtitle_id,
        Some(1),
        "Switching files must preserve the just-selected subtitle"
    );
    assert_eq!(saved.subtitle_delay, 0.25);
    assert_eq!(saved.external_subtitles.len(), 2);
    assert_ne!(actor.state.session_id, first_session);
    assert!(actor.state.context.is_none());
    assert!(actor.state.remaining_seconds.is_none());
    assert!(
        actor
            .engine
            .number("secondary-sid")
            .is_none_or(|id| id <= 0.0),
        "New file secondary track: {}",
        actor.engine.property("secondary-sid")
    );

    select(&mut actor, "previous");
    wait(&mut actor, &receiver, |a| {
        a.state.loaded && a.state.path == first_path
    });
    assert_eq!(actor.engine.number("sid"), Some(1.0));
    assert_eq!(actor.engine.number("sub-delay"), Some(0.25));
    assert_eq!(
        actor.engine.property("secondary-sub-text"),
        json!("我们准备好了。")
    );
    control(&mut actor, "speed", Some(1.25), None);
    let end = actor.engine.number("duration").unwrap() - 0.15;
    control(&mut actor, "seek", Some(end), None);
    control(&mut actor, "play", None, None);
    wait(&mut actor, &receiver, |a| {
        a.state.loaded && a.state.path != first_path && !a.engine.flag("pause")
    });
    assert!(!actor.user_pause);
    assert!(actor.state.context.is_none());
    assert!(actor.state.remaining_seconds.is_none());
    assert_eq!(actor.engine.number("speed"), Some(1.25));
    let second_path = actor.state.path.clone();
    actor
        .files(
            store
                .playback_files(&[chinese.to_string_lossy().into_owned()], false)
                .unwrap(),
        )
        .unwrap();
    assert_eq!(actor.state.path, second_path);
    assert!(!actor.engine.flag("pause"));
    assert_eq!(actor.state.status, "playing");
    control(&mut actor, "pause", None, None);
    wait(&mut actor, &receiver, |a| {
        a.engine.property("sub-text") == json!("我们准备好了。")
    });
    let saved = store.watch_progress_for(&second_path).unwrap().unwrap();
    assert_eq!(
        saved.external_subtitles,
        vec![chinese.to_string_lossy().into_owned()]
    );
    assert_eq!(actor.state.playback.playlist.len(), 2);
    actor.save_progress();
    assert!(!unsafe { IsWindowVisible(window.0) }.as_bool());
    assert!(app.webview_windows().is_empty());
    std::fs::write(
        root.join("result.json"),
        serde_json::to_vec_pretty(&json!({
            "nativeActor": true, "windowVisible": false, "audioOutput": false,
            "directoryAndDualSubtitles": true, "recentSubtitleRestored": true,
            "autoNext": true, "speed": 1.25, "subtitleDropWhilePlaying": true,
            "firstProgress": store.watch_progress_for(&first_path).unwrap(),
            "secondProgress": store.watch_progress_for(&second_path).unwrap(),
            "playback": store.playback_state().unwrap()
        }))
        .unwrap(),
    )
    .unwrap();
    println!(
        "PASS: real actor subtitle restore, file batches and EOF auto-next; isolated output {}",
        root.display()
    );
}

fn with_isolated_player(
    check: impl FnOnce(&mut Actor, &Receiver<Message>, &Store, &std::path::Path, &str),
) {
    let root = PathBuf::from(
        std::env::var_os("SVL_PLAYER_TEST_OUTPUT").expect("SVL_PLAYER_TEST_OUTPUT required"),
    );
    let fixture = PathBuf::from(
        std::env::var_os("SVL_PLAYER_TEST_VIDEO").expect("SVL_PLAYER_TEST_VIDEO required"),
    );
    assert!(!root.exists(), "Choose a fresh output directory");
    std::fs::create_dir_all(&root).unwrap();
    let root = dunce::canonicalize(root).unwrap();
    let path = root.join("Episode1.mkv");
    std::fs::copy(fixture, &path).unwrap();
    let path = path.to_string_lossy().into_owned();
    let store = Arc::new(Store::open(root.join("Data")).unwrap());
    let mut playback = PlaybackState::default();
    playback.preferences.muted = true;
    store.save_playback_state(&playback).unwrap();
    let tasks = TaskManager::new(store.clone(), Arc::new(|_| {}));
    let application = Arc::new(Application::new(
        store.clone(),
        tasks,
        Settings {
            watch_auto_collect: false,
            offline_mode: true,
            ..Default::default()
        },
    ));
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .any_thread()
        .build(context)
        .unwrap();
    let window = HiddenWindow::new();
    let dll = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.tools/runtime/mpv/libmpv-2.dll");
    let engine = mpv::Engine::new(window.0, &dll, &root.join("cache")).unwrap();
    engine
        .command(json!(["set_property", "aid", "no"]))
        .unwrap();
    let (sender, receiver) = mpsc::channel();
    let mut actor = Actor::new(
        engine,
        application,
        app.handle().clone(),
        Arc::default(),
        sender,
        window.0.0 as isize,
    );
    check(&mut actor, &receiver, &store, &root, &path);
    control(&mut actor, "close", None, None);
    assert!(!unsafe { IsWindowVisible(window.0) }.as_bool());
    assert!(app.webview_windows().is_empty());
}

#[test]
#[ignore = "requires isolated output and a silent video with an English subtitle track"]
fn playing_with_local_translation() {
    with_isolated_player(|actor, receiver, store, root, path| {
        let line = "We will arrive tomorrow.";
        let translation = "我们明天会到。";
        store.save_sentence_translation(line, translation, "local", "fixture").unwrap();
        actor.receive(Message::Viewport(960, 600, true));
        actor.open(store.watch_target(Some(path), None).unwrap()).unwrap();
        wait(actor, receiver, |a| a.state.loaded && a.state.playing && a.media.is_some());
        control(actor, "playback_translation", Some(1.0), None);
        wait(actor, receiver, |a| a.live_translation.displayed == translation);
        assert!(store.playback_state().unwrap().preferences.show_translation_while_playing);
        assert!(actor.state.playing && actor.state.context.is_none());
        assert_eq!(actor.engine.property("sub-text").as_str(), Some(line));
        actor.engine.capture(&root.join("playing.png")).unwrap();
        control(actor, "pause", None, None);
        wait(actor, receiver, |a| a.overlay == translation);
        actor.engine.capture(&root.join("paused.png")).unwrap();
    });
}

#[test]
#[ignore = "requires adjacent English cues First. (0.5–1.1s) and Second. (1.1–4s)"]
fn delayed_translation_across_cues() {
    with_isolated_player(|actor, receiver, store, _, path| {
        for (line, translation) in [("First.", "第一句。"), ("Second.", "第二句。")] {
            store.save_sentence_translation(line, translation, "local", "fixture").unwrap();
        }
        actor.receive(Message::Viewport(960, 600, true));
        control(actor, "translation_delay", Some(1000.0), None);
        control(actor, "playback_translation", Some(1.0), None);
        actor.open(store.watch_target(Some(path), None).unwrap()).unwrap();
        wait(actor, receiver, |a| a.engine.property("sub-text") == "First.");
        assert!(actor.live_translation.displayed.is_empty());
        wait(actor, receiver, |a| a.live_translation.displayed == "第一句。");
        assert_eq!(actor.engine.property("sub-text"), "Second.");
        assert!(actor.engine.number("time-pos").unwrap() >= 1.4);
        wait(actor, receiver, |a| a.live_translation.displayed == "第二句。");
        assert!(actor.engine.number("time-pos").unwrap() >= 2.0);
        assert_eq!(store.playback_state().unwrap().preferences.translation_delay_ms, 1000);
    });
}

#[test]
#[ignore = "requires isolated output and a moving clip with a lower-left bitmap subtitle"]
fn playing_bitmap_translation_position() {
    with_isolated_player(|actor, receiver, store, root, path| {
        let line = "Sample dialogue.";
        let translation = "这是第一行译文。\n这是第二行译文。";
        store.save_sentence_translation(line, translation, "local", "fixture").unwrap();
        actor.receive(Message::Viewport(960, 600, true));
        actor.open(store.watch_target(Some(path), None).unwrap()).unwrap();
        wait(actor, receiver, |a| a.state.loaded && a.state.playing && a.media.is_some());
        actor.media.as_mut().unwrap().examples.push(crate::corpus::CandidateExample {
            id: "fixture".into(), text: line.into(), start_ms: 6924, end_ms: 9135,
            decision: None, revision: 1,
        });
        control(actor, "playback_translation", Some(1.0), None);
        wait(actor, receiver, |a| a.live_translation.displayed == translation);
        assert!(actor.state.playing);
        assert!(!actor.subtitle_bounds().is_empty(), "PGS coordinates unavailable: {}", actor.engine.property("track-list"));
        actor.engine.capture(&root.join("playing.png")).unwrap();
        control(actor, "pause", None, None);
        wait(actor, receiver, |a| a.overlay == translation);
        actor.engine.capture(&root.join("paused.png")).unwrap();
    });
}

#[test]
#[ignore = "requires a fresh output directory and silent video with burned-in English"]
fn paused_translation_over_burned_in_english() {
    with_isolated_player(|actor, receiver, store, root, path| {
        let original = "We will arrive tomorrow.";
        let translation = "我们明天会到。";
        store
            .save_sentence_translation(original, translation, "local", "fixture")
            .unwrap();
        actor.receive(Message::Viewport(960, 600, true));
        actor.open(store.watch_target(Some(path), None).unwrap()).unwrap();
        wait(actor, receiver, |a| a.state.loaded && a.media.is_some());
        control(actor, "pause", None, None);
        wait(actor, receiver, |a| a.state.frame.as_ref().is_some_and(|f| !f.busy));
        control(actor, "confirm_ocr", None, Some(original));
        assert_eq!(actor.state.context.as_ref().unwrap().text, original);
        assert_eq!(actor.overlay, translation);
        wait(actor, receiver, |a| a.engine.translation_presented(960, 600).unwrap());
        actor.engine.capture(&root.join("paused.png")).unwrap();
    });
}

#[test]
#[ignore = "requires a fresh output directory and a silent synthetic video"]
fn pause_collection_preferences() {
    with_isolated_player(|actor, _, _, _, _| {
        let mut settings = actor.application.settings().unwrap();
        settings.watch_auto_collect = true;
        settings.watch_collect_delay_seconds = 12;
        actor.application.save_settings(settings.clone()).unwrap();
        control(actor, "configure", None, None);
        assert!(actor.enabled);
        actor.clock.arm(actor.state.revision, Instant::now());
        actor.state.status = "counting".into();
        actor.state.remaining_seconds =
            actor.clock.remaining(actor.state.revision, Instant::now(), actor.delay);
        assert_eq!(actor.state.remaining_seconds.unwrap().ceil(), 12.0);

        settings.watch_auto_collect = false;
        actor.application.save_settings(settings).unwrap();
        control(actor, "configure", None, None);
        assert!(!actor.enabled);
        assert_eq!(actor.state.status, "cancelled");
        assert!(actor.state.remaining_seconds.is_none());
        let saved = actor.application.settings().unwrap();
        assert!(!saved.watch_auto_collect);
        assert_eq!(saved.watch_collect_delay_seconds, 12);
    });
}

#[test]
#[ignore = "requires a fresh output directory and a silent synthetic video"]
fn episode_shortcuts() {
    with_isolated_player(|actor, receiver, store, root, sample| {
        let first = root.join("Demo S01E01.mkv");
        let next = root.join("Demo S01E02.mkv");
        std::fs::copy(sample, &first).unwrap();
        std::fs::copy(sample, &next).unwrap();
        actor.open(store.watch_target(first.to_str(), None).unwrap()).unwrap();
        wait(actor, receiver, |a| a.state.loaded && a.state.playing && a.state.path == first.to_string_lossy());
        for (key, target) in [("n", next), ("b", first)] {
            actor.receive(Message::Key(Some(key.into())));
            wait(actor, receiver, |a| a.state.loaded && a.state.playing && a.state.path == target.to_string_lossy());
        }
    });
}

#[test]
#[ignore = "requires a fresh output directory and a silent synthetic video"]
fn series_queue_and_manual_order() {
    with_isolated_player(|actor, receiver, store, root, sample| {
        let paths = ["Demo Show S01E9", "Demo Show S01E10", "Demo.Show.S01E11"].map(|stem| {
            let file = root.join(format!("{stem}.mkv"));
            std::fs::copy(sample, &file).unwrap();
            file.to_string_lossy().into_owned()
        });
        actor
            .open(store.watch_target(Some(&paths[1]), None).unwrap())
            .unwrap();
        wait(actor, receiver, |a| {
            a.state.loaded && a.state.path == paths[1]
        });
        let queue = &actor.state.playback;
        assert_eq!(
            queue.playlist.iter().map(|i| &i.path).collect::<Vec<_>>(),
            paths.iter().collect::<Vec<_>>()
        );
        assert_eq!(actor.state.playlist_index, Some(1));
        assert!(!queue.is_manual_playlist());

        control(actor, "playlist_next", None, None);
        wait(actor, receiver, |a| {
            a.state.loaded && a.state.path == paths[2]
        });

        // Move episode 9 to the end. The manual successor of 11 is now 9.
        actor
            .playlist(
                PlaylistChange {
                    action: "move".into(),
                    paths: vec![],
                    index: Some(0),
                    destination: Some(2),
                },
                vec![],
            )
            .unwrap();
        assert!(store.playback_state().unwrap().is_manual_playlist());
        control(actor, "playlist_next", None, None);
        wait(actor, receiver, |a| {
            a.state.loaded && a.state.path == paths[0]
        });
        let session = actor.state.session_id.clone();
        control(actor, "playlist_next", None, None);
        assert!(actor.state.error.is_none());
        assert_eq!(actor.state.session_id, session);
        assert_eq!(actor.engine.property("path"), json!(paths[0]));
        println!("PASS: S01E10 -> S01E11 -> manual S01E9 -> finished");
    });
}

#[test]
#[ignore = "requires a fresh output directory and synthetic Chinese/English subtitle fixture"]
fn english_default_and_manual_resume() {
    with_isolated_player(|actor, receiver, store, root, path| {
        // Old automatic 'no subtitles' records must not suppress the new default.
        store
            .save_watch_progress(&WatchProgress {
                path: path.into(),
                subtitle_id: Some(0),
                ..Default::default()
            })
            .unwrap();
        let mut media = store.watch_target(Some(path), None).unwrap();
        media.subtitle_stream = Some(2); // Imported metadata points at the first, Chinese track.
        actor.open(media).unwrap();
        wait(actor, receiver, |a| {
            a.state.loaded && a.engine.property("sub-text") == json!("We will arrive tomorrow.")
        });
        let tracks = actor.engine.property("track-list");
        let tracks = tracks.as_array().unwrap();
        let english = tracks
            .iter()
            .find(|t| t["type"] == "sub" && t["lang"] == "eng")
            .unwrap()["id"]
            .as_i64()
            .unwrap();
        let chinese = tracks
            .iter()
            .find(|t| t["type"] == "sub" && t["lang"] == "chi")
            .unwrap()["id"]
            .as_i64()
            .unwrap();
        assert_eq!(actor.engine.number("sid"), Some(english as f64));
        assert!(actor.engine.flag("sub-visibility"));
        assert_eq!(
            actor.current_progress().unwrap().subtitle_selection_manual,
            Some(false)
        );
        let first = actor.current_progress().unwrap();

        // Native OSC and shortcuts use this same mpv property, outside WatchControl.
        actor
            .engine
            .command(json!(["set_property", "sid", chinese]))
            .unwrap();
        wait(actor, receiver, |a| a.subtitle_manual);
        control(actor, "close", None, None);
        let chosen = store.watch_progress_for(path).unwrap().unwrap();
        assert_eq!(chosen.subtitle_selection_manual, Some(true));
        actor
            .open(store.watch_target(Some(path), None).unwrap())
            .unwrap();
        wait(actor, receiver, |a| {
            a.state.loaded && a.engine.number("sid") == Some(chinese as f64)
        });
        assert!(actor.subtitle_manual);

        control(actor, "subtitle", None, None);
        control(actor, "close", None, None);
        let disabled = store.watch_progress_for(path).unwrap().unwrap();
        assert_eq!(disabled.subtitle_id, Some(0));
        assert_eq!(disabled.subtitle_selection_manual, Some(true));
        actor
            .open(store.watch_target(Some(path), None).unwrap())
            .unwrap();
        wait(actor, receiver, |a| a.state.loaded);
        assert!(actor.engine.number("sid").is_none());
        assert!(actor.subtitle_manual);
        std::fs::write(root.join("result.json"), serde_json::to_vec_pretty(&json!({
            "englishId":english,"chineseId":chinese,"automatic":first,"manualChinese":chosen,
            "manualOff":disabled,"reopened":actor.current_progress(),"windowVisible":false,"audioOutput":false
        })).unwrap()).unwrap();
        println!(
            "PASS: English default, legacy automatic-off recovery and explicit subtitle choices restored; {}",
            root.display()
        );
    });
}

#[test]
#[ignore = "requires a fresh output directory and synthetic video with a silent audio track"]
fn episode_import_follows_playback() {
    with_isolated_player(|actor, receiver, store, root, path| {
        let second = root.join("Episode2.mkv");
        std::fs::copy(path, &second).unwrap();
        let second = second.to_string_lossy().into_owned();
        for (stem, english, chinese) in [
            ("Episode1", "We will arrive tomorrow.", "我们明天到。"),
            ("Episode2", "Please wait for me.", "请等我。"),
        ] {
            for (language, text) in [("en", english), ("zh", chinese)] {
                std::fs::write(
                    root.join(format!("{stem}.{language}.srt")),
                    format!("1\n00:00:00,000 --> 00:01:00,000\n{text}\n"),
                )
                .unwrap();
            }
        }
        // The first episode already has complete imported data.
        let task = actor
            .application
            .import_start(vec![path.into()], uuid::Uuid::new_v4().to_string())
            .unwrap();
        wait(actor, receiver, |a| {
            a.application.tasks.get(&task.id).unwrap().terminal()
        });
        assert_eq!(
            actor.application.tasks.get(&task.id).unwrap().state,
            "succeeded"
        );
        // Existing Windows imports can contain the native extended-length prefix.
        store
            .connection()
            .unwrap()
            .execute(
                "UPDATE sources SET path_hint=?",
                [std::fs::canonicalize(path)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()],
            )
            .unwrap();
        actor
            .open(store.watch_target(Some(path), None).unwrap())
            .unwrap();
        wait(actor, receiver, |a| a.state.loaded && a.imports.is_empty());
        let first_source = actor.state.source_id.clone().unwrap();
        assert!(actor.state.playing);
        let first_session = actor.state.session_id.clone();

        // Resource-open switches to a new file; its background import must not reload mpv.
        actor
            .files(store.playback_files(&[second.clone()], true).unwrap())
            .unwrap();
        wait(actor, receiver, |a| {
            a.state.loaded && a.state.path == second
        });
        let second_session = actor.state.session_id.clone();
        assert_ne!(second_session, first_session);
        assert_ne!(actor.state.source_id, Some(first_source.clone()));
        assert!(actor.state.playing);
        wait(actor, receiver, |a| {
            a.imports.is_empty() && a.state.source_id.is_some()
        });
        let second_source = actor.state.source_id.clone().unwrap();
        assert_ne!(second_source, first_source);
        assert_eq!(actor.state.session_id, second_session);
        assert_eq!(actor.engine.property("path"), json!(second));
        assert!(actor.state.playing);
        assert!(actor.state.title.starts_with("Episode2"));
        assert!(actor.state.import_status.is_none());
        assert!(store.watch_import_ready(Some(&second_source)).unwrap());
        let import_count: i64 = store
            .connection()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM tasks WHERE kind='import'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(import_count, 2);
        assert_eq!(
            actor
                .state
                .playback
                .playlist
                .iter()
                .find(|i| i.path == second)
                .unwrap()
                .source_id,
            Some(second_source.clone())
        );

        control(actor, "pause", None, None);
        wait(actor, receiver, |a| a.state.context.is_some());
        let context = actor.state.context.as_ref().unwrap();
        assert_eq!(context.source_id, second_source);
        assert_eq!(context.text, "Please wait for me.");
        assert_eq!(context.translation, "请等我。");
        let saved = store.watch_collect(context, None).unwrap();
        std::fs::write(
            root.join("result.json"),
            serde_json::to_vec_pretty(&json!({
                "firstSource":first_source,"secondSource":second_source,"current":actor.state,
                "saved":saved,"importCount":import_count,
                "windowVisible":false,"audioOutput":false
            }))
            .unwrap(),
        )
        .unwrap();
        println!(
            "PASS: switched episode, background import, unchanged playback session and current-source collection; {}",
            root.display()
        );
    });
}

#[test]
#[ignore = "requires an explicit fresh output directory and silent video fixture"]
fn open_autoplays() {
    with_isolated_player(|actor, receiver, store, root, path| {
        let mut results = Vec::new();
        for action in ["open", "select", "append", "file-open", "restore"] {
            let previous_session = actor.state.session_id.clone();
            if actor.state.loaded {
                control(actor, "pause", None, None);
                if action != "select" {
                    control(actor, "close", None, None);
                }
            }
            match action {
                "open" => actor
                    .open(store.watch_target(Some(&path), None).unwrap())
                    .unwrap(),
                "select" | "restore" => select(actor, action),
                _ => actor
                    .files(
                        store
                            .playback_files(&[path.to_owned()], action == "file-open")
                            .unwrap(),
                    )
                    .unwrap(),
            }
            wait(actor, receiver, |a| {
                a.state.session_id != previous_session
                    && a.state.loaded
                    && a.state.playing
                    && !a.engine.flag("pause")
                    && a.engine.number("time-pos").unwrap_or(0.0) > 0.1
            });
            assert!(!actor.user_pause);
            results.push(
                json!({"action":action,"playing":true,"position":actor.engine.number("time-pos")}),
            );
        }
        std::fs::write(
            root.join("result.json"),
            serde_json::to_vec_pretty(&json!({
                "nativeActor":true,"windowVisible":false,"audioOutput":false,"opens":results
            }))
            .unwrap(),
        )
        .unwrap();
        println!(
            "PASS: opening starts real mpv playback without a second play action; {}",
            root.display()
        );
    });
}

#[test]
#[ignore = "requires an explicit fresh output directory and silent video fixture"]
fn mouse_stop() {
    with_isolated_player(|actor, receiver, store, root, path| {
        actor
            .open(store.watch_target(Some(path), None).unwrap())
            .unwrap();
        wait(actor, receiver, |a| {
            a.state.loaded && a.state.playing && a.state.position > 0.1
        });
        let playlist = actor.state.playback.playlist.clone();
        actor
            .engine
            .command(json!([
                "script-message-to",
                "osc",
                "osc-visibility",
                "always"
            ]))
            .unwrap();
        wait(actor, receiver, |a| {
            a.engine.number("user-data/osc/margins/b").unwrap_or(0.0) > 0.0
        });
        let dimensions = actor.engine.property("osd-dimensions");
        let width = dimensions["w"].as_f64().unwrap();
        let height = dimensions["h"].as_f64().unwrap();
        // Coordinates of the built-in bottombar's rightmost custom button, scaled
        // using the native OSC's own margin. This never moves the OS cursor.
        let scale = height * actor.engine.number("user-data/osc/margins/b").unwrap() / 56.0;
        let x = (width - 16.0 * scale).round() as i32;
        let y = (height - 42.0 * scale).round() as i32;
        actor.engine.command(json!(["mouse", x, y])).unwrap();
        actor.engine.capture(&root.join("stop-button.png")).unwrap();
        actor
            .engine
            .command(json!(["keydown", "MBTN_LEFT"]))
            .unwrap();
        thread::sleep(Duration::from_millis(30));
        actor.engine.command(json!(["keyup", "MBTN_LEFT"])).unwrap();
        wait(actor, receiver, |a| {
            !a.state.loaded && !a.state.playing && a.state.path.is_empty()
        });
        assert_eq!(actor.state.playback.playlist, playlist);
        let progress = store.watch_progress_for(path).unwrap().unwrap();
        assert!(progress.position > 0.1);
        assert!(!actor.fullscreen);
        assert!(!actor.engine.flag("fullscreen"));
        assert!(actor.state.context.is_none());
        assert!(actor.state.remaining_seconds.is_none());
        std::fs::write(
            root.join("result.json"),
            serde_json::to_vec_pretty(&json!({
                "nativeOscMouseClick":true,"windowVisible":false,"audioOutput":false,
                "buttonPosition":{"x":x,"y":y},"playlistPreserved":true,
                "savedPosition":progress.position,"playing":actor.state.playing,
                "path":actor.state.path,"fullscreen":actor.fullscreen
            }))
            .unwrap(),
        )
        .unwrap();
        println!(
            "PASS: native OSC mouse stop preserves progress and playlist; {}",
            root.display()
        );
    });
}

#[test]
#[ignore = "requires an explicit fresh output directory and silent video fixture"]
fn native_settings_button() {
    with_isolated_player(|actor, receiver, store, root, path| {
        actor
            .open(store.watch_target(Some(path), None).unwrap())
            .unwrap();
        wait(actor, receiver, |a| a.state.loaded && a.state.playing);
        actor
            .engine
            .command(json!([
                "script-message-to",
                "osc",
                "osc-visibility",
                "always"
            ]))
            .unwrap();
        wait(actor, receiver, |a| {
            a.engine.number("user-data/osc/margins/b").unwrap_or(0.0) > 0.0
        });
        let dimensions = actor.engine.property("osd-dimensions");
        let width = dimensions["w"].as_f64().unwrap();
        let height = dimensions["h"].as_f64().unwrap();
        let scale = height * actor.engine.number("user-data/osc/margins/b").unwrap() / 56.0;
        let x = (width - 43.0 * scale).round() as i32;
        let y = (height - 42.0 * scale).round() as i32;
        actor.engine.command(json!(["mouse", x, y])).unwrap();
        actor
            .engine
            .capture(&root.join("settings-button.png"))
            .unwrap();
        actor
            .engine
            .command(json!(["keydown", "MBTN_LEFT"]))
            .unwrap();
        thread::sleep(Duration::from_millis(30));
        actor.engine.command(json!(["keyup", "MBTN_LEFT"])).unwrap();
        // Read the native button event without executing a desktop popup.
        let until = Instant::now() + Duration::from_secs(8);
        let mut received = false;
        while !received && Instant::now() < until {
            while let Some(event) = actor.engine.event() {
                if event
                    .messages
                    .first()
                    .is_some_and(|name| name == "svl-settings")
                {
                    received = true;
                    break;
                }
            }
            if !received {
                thread::sleep(Duration::from_millis(8));
            }
        }
        assert!(
            received,
            "Native settings button must emit its menu request"
        );
        std::fs::write(
            root.join("result.json"),
            serde_json::to_vec_pretty(&json!({
                "nativeOscMouseClick":true,"settingsMessage":"svl-settings",
                "windowVisible":false,"audioOutput":false,"desktopPopupOpened":false,
                "buttonPosition":{"x":x,"y":y}
            }))
            .unwrap(),
        )
        .unwrap();
        println!(
            "PASS: native settings button emits its menu request; {}",
            root.display()
        );
    });
}
