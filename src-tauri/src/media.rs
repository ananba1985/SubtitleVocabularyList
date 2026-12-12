use crate::{error::AppError, vocabulary::digest};
use image::{GrayImage, Luma};
use libbitsub_core::PgsParser;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MediaTools {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub tesseract: PathBuf,
    #[serde(default)]
    pub pgs_tessdata: Option<PathBuf>,
    pub whisper: PathBuf,
    pub whisper_model: PathBuf,
}

impl MediaTools {
    pub fn bundled(runtime: impl AsRef<Path>) -> Self {
        let runtime = dunce::simplified(runtime.as_ref());
        Self {
            ffmpeg: runtime.join("ffmpeg/ffmpeg.exe"),
            ffprobe: runtime.join("ffmpeg/ffprobe.exe"),
            tesseract: runtime.join("tesseract/tesseract.exe"),
            pgs_tessdata: Some(runtime.join("tesseract/tessdata")),
            whisper: runtime.join("whisper/whisper-cli.exe"),
            whisper_model: runtime.join("whisper/ggml-base.en.bin"),
        }
    }
    pub fn development(runtime: impl AsRef<Path>) -> Self {
        let runtime = runtime.as_ref();
        Self {
            ffmpeg: "ffmpeg".into(),
            ffprobe: "ffprobe".into(),
            tesseract: "tesseract".into(),
            pgs_tessdata: runtime.join("pgs-tessdata/eng.traineddata").is_file()
                .then(|| runtime.join("pgs-tessdata")),
            whisper: runtime.join("whisper/Release/whisper-cli.exe"),
            whisper_model: runtime.join("ggml-base.en.bin"),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportOptions {
    pub audio_stream: Option<usize>,
    pub subtitle_stream: Option<usize>,
    pub subtitle_mode: String,
    pub external_subtitle: Option<PathBuf>,
}
impl Default for ImportOptions {
    fn default() -> Self {
        Self {
            audio_stream: None,
            subtitle_stream: None,
            subtitle_mode: "auto".into(),
            external_subtitle: None,
        }
    }
}
impl ImportOptions {
    pub fn resolve(&self, input: &Path) -> Result<Self, AppError> {
        if !matches!(
            self.subtitle_mode.as_str(),
            "auto" | "embedded" | "external" | "speech"
        ) {
            return Err(AppError::new("invalid_input", "字幕处理方式无效。"));
        }
        let mut options = self.clone();
        if options.subtitle_mode != "embedded" {
            options.subtitle_stream = None;
        }
        if matches!(options.subtitle_mode.as_str(), "embedded" | "speech") {
            options.external_subtitle = None;
        }
        if options.subtitle_mode == "external" && options.external_subtitle.is_none() {
            return Err(AppError::new("invalid_input", "请先选择外置字幕。"));
        }
        if options.subtitle_mode == "speech" {
            options.subtitle_stream = None;
            options.external_subtitle = None;
        }
        if let Some(path) = &options.external_subtitle {
            if std::fs::metadata(path).is_ok_and(|m| m.len() > 16 * 1024 * 1024) {
                return Err(AppError::new(
                    "invalid_input",
                    format!("{}：外置字幕超过 16 MiB，请检查文件。", path.display()),
                ));
            }
            if !path.is_file()
                || !path.extension().is_some_and(|ext| {
                    matches!(
                        ext.to_string_lossy().to_ascii_lowercase().as_str(),
                        "srt" | "vtt" | "ass" | "ssa"
                    )
                })
            {
                return Err(AppError::new(
                    "invalid_input",
                    format!("{}：外置字幕不存在或格式不支持，请选择 SRT、VTT、ASS 或 SSA 文件。", path.display()),
                ));
            }
        }
        if options.subtitle_mode == "auto" && options.external_subtitle.is_none() {
            options.external_subtitle = find_external_subtitle(input);
        }
        Ok(options)
    }
}

pub fn find_external_subtitle(input: &Path) -> Option<PathBuf> {
    let parent = input.parent()?;
    let stem = input.file_stem()?.to_string_lossy();
    for language in [".en", ".eng", ""] {
        for extension in ["srt", "vtt", "ass", "ssa"] {
            let path = parent.join(format!("{stem}{language}.{extension}"));
            if std::fs::File::open(&path)
                .and_then(|file| file.metadata())
                .is_ok_and(|m| m.is_file() && m.len() <= 16 * 1024 * 1024)
            {
                return Some(path);
            }
        }
    }
    None
}

#[derive(Serialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MediaInspection {
    pub audio_tracks: Vec<Stream>,
    pub subtitle_tracks: Vec<Stream>,
    pub external_subtitle: Option<PathBuf>,
}
pub fn inspect(tools: &MediaTools, input: &Path) -> Result<MediaInspection, AppError> {
    if !input.is_file() {
        return Err(AppError::new(
            "invalid_input",
            "请先选择一个可读取的视频文件。",
        ));
    }
    let probe = probe(tools, input, &AtomicBool::new(false))?;
    Ok(MediaInspection {
        audio_tracks: probe
            .streams
            .iter()
            .filter(|s| s.codec_type == "audio")
            .cloned()
            .collect(),
        subtitle_tracks: probe
            .streams
            .into_iter()
            .filter(|s| s.codec_type == "subtitle")
            .collect(),
        external_subtitle: find_external_subtitle(input),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "ipc-types", derive(ts_rs::TS))]
pub struct Stream {
    pub index: usize,
    pub codec_type: String,
    #[serde(default)]
    pub codec_name: String,
    #[serde(default)]
    pub tags: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Probe {
    pub streams: Vec<Stream>,
    pub format: ProbeFormat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProbeFormat {
    pub duration: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub location_key: String,
    pub text: String,
    pub start_ms: i64,
    pub end_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedMedia {
    pub title: String,
    pub duration_ms: i64,
    pub audio_path: PathBuf,
    pub audio_stream: usize,
    pub subtitle_stream: Option<usize>,
    pub text_source: String,
    pub warnings: Vec<String>,
    pub segments: Vec<Segment>,
}

pub fn run_tool(
    program: &Path,
    arguments: &[String],
    cancelled: &AtomicBool,
) -> Result<Vec<u8>, AppError> {
    if cancelled.load(Ordering::Relaxed) {
        return Err(AppError::new("cancelled", "任务已取消。"));
    }
    let mut command = Command::new(program);
    command
        .args(arguments)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("OMP_THREAD_LIMIT", "2");
    if matches!(
        program.file_name().and_then(|n| n.to_str()),
        Some("tesseract" | "tesseract.exe")
    ) && let Some(parent) = program.parent()
        && parent.join("tessdata/eng.traineddata").is_file()
    {
        command.env("TESSDATA_PREFIX", parent.join("tessdata"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(|e| {
        AppError::new(
            "provider_unavailable",
            format!("无法运行 {}：{e}", program.display()),
        )
    })?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::new("internal_error", "未取得工具输出流。"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::new("internal_error", "未取得工具诊断流。"))?;
    let output_thread = thread::spawn(move || {
        let mut output = Vec::new();
        stdout
            .take(64 * 1024 * 1024)
            .read_to_end(&mut output)
            .map(|_| output)
    });
    let error_thread = thread::spawn(move || {
        let mut output = Vec::new();
        stderr
            .take(8 * 1024 * 1024)
            .read_to_end(&mut output)
            .map(|_| output)
    });
    let mut was_cancelled = false;
    let status = loop {
        if cancelled.load(Ordering::Relaxed) {
            was_cancelled = true;
            let _ = child.kill();
            break child.wait()?;
        }
        if let Some(status) = child.try_wait()? {
            break status;
        }
        thread::sleep(Duration::from_millis(40));
    };
    let output = output_thread
        .join()
        .map_err(|_| AppError::new("internal_error", "工具输出读取中断。"))??;
    let errors = error_thread
        .join()
        .map_err(|_| AppError::new("internal_error", "工具诊断读取中断。"))??;
    if was_cancelled {
        return Err(AppError::new("cancelled", "任务已取消，已完成内容保留。"));
    }
    if !status.success() {
        let detail = String::from_utf8_lossy(&errors);
        let tail: String = detail
            .chars()
            .rev()
            .take(2500)
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        return Err(AppError::new(
            "provider_unavailable",
            format!("{} 执行失败：{tail}", program.display()),
        ));
    }
    Ok(output)
}

fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| (*value).to_owned()).collect()
}

pub fn probe(tools: &MediaTools, input: &Path, cancelled: &AtomicBool) -> Result<Probe, AppError> {
    let result = run_tool(
        &tools.ffprobe,
        &strings(&[
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            &input.to_string_lossy(),
        ]),
        cancelled,
    )?;
    Ok(serde_json::from_slice(&result)?)
}

fn english(stream: &Stream) -> bool {
    matches!(
        stream.tags.get("language").map(String::as_str),
        Some("en" | "eng" | "en-US" | "en-GB")
    )
}

pub fn import_media(
    tools: &MediaTools,
    input: &Path,
    directory: &Path,
    force_speech: bool,
    cancelled: &AtomicBool,
    progress: &dyn Fn(&str, usize, usize),
) -> Result<ImportedMedia, AppError> {
    let options = ImportOptions {
        subtitle_mode: if force_speech { "speech" } else { "auto" }.into(),
        ..Default::default()
    };
    import_media_with_options(tools, input, directory, &options, cancelled, progress)
}

pub fn import_media_with_options(
    tools: &MediaTools,
    input: &Path,
    directory: &Path,
    options: &ImportOptions,
    cancelled: &AtomicBool,
    progress: &dyn Fn(&str, usize, usize),
) -> Result<ImportedMedia, AppError> {
    let resolved = options.resolve(input)?;
    import_resolved_media(tools, input, directory, &resolved, cancelled, progress)
}

pub(crate) fn import_resolved_media(
    tools: &MediaTools, input: &Path, directory: &Path, options: &ImportOptions,
    cancelled: &AtomicBool, progress: &dyn Fn(&str, usize, usize),
) -> Result<ImportedMedia, AppError> {
    std::fs::create_dir_all(directory)?;
    progress("probe", 0, 1);
    let probe = probe(tools, input, cancelled)?;
    let duration = probe
        .format
        .duration
        .parse::<f64>()
        .map_err(|_| AppError::new("invalid_data", "素材时长无法读取。"))?;
    if !duration.is_finite() || duration <= 0.0 {
        return Err(AppError::new("invalid_data", "素材没有有效时长。"));
    }
    let duration_ms = (duration * 1000.0).round() as i64;
    let audio_stream = if let Some(index) = options.audio_stream {
        probe
            .streams
            .iter()
            .find(|s| s.codec_type == "audio" && s.index == index)
    } else {
        probe
            .streams
            .iter()
            .find(|s| s.codec_type == "audio" && english(s))
            .or_else(|| probe.streams.iter().find(|s| s.codec_type == "audio"))
    }
    .ok_or_else(|| AppError::new("unsupported", "素材没有所选的可用音轨，请重新检查轨道。"))?;
    let subtitles: Vec<_> = probe
        .streams
        .iter()
        .filter(|s| {
            s.codec_type == "subtitle"
                && options
                    .subtitle_stream
                    .map_or_else(|| english(s), |index| s.index == index)
        })
        .collect();
    if options.subtitle_mode == "embedded" && subtitles.is_empty() {
        return Err(AppError::new(
            "unsupported",
            "素材没有所选字幕轨，请选择其他轨道或本地转写。",
        ));
    }
    let audio = directory.join("audio.m4a");
    progress("audio", 0, 1);
    run_tool(
        &tools.ffmpeg,
        &strings(&[
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-i",
            &input.to_string_lossy(),
            "-map",
            &format!("0:{}", audio_stream.index),
            "-vn",
            "-af",
            "aresample=async=1:first_pts=0",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            &audio.to_string_lossy(),
        ]),
        cancelled,
    )?;
    progress("audio", 1, 1);
    let mut warnings = Vec::new();
    let external = if matches!(options.subtitle_mode.as_str(), "auto" | "external")
        && let Some(path) = &options.external_subtitle
    {
        match external_segments(tools, path, directory, cancelled) {
            Ok(segments) => Some(segments),
            Err(error) if options.subtitle_mode == "auto" && error.code != "cancelled" => {
                warnings.push(format!(
                    "外置字幕不可用，继续检查内嵌字幕或本地转写：{}",
                    error.message
                ));
                None
            }
            Err(error) => return Err(error),
        }
    } else {
        None
    };
    let automatic = options.subtitle_mode == "auto";
    let mut selected = external.map(|segments| (segments, "external_text", None));
    if options.subtitle_mode != "speech" && selected.is_none() {
        // Try every eligible text stream before resorting to bitmap OCR.
        for stream in subtitles.iter().filter(|s| {
            matches!(
                s.codec_name.as_str(),
                "subrip" | "ass" | "ssa" | "webvtt" | "mov_text" | "text"
            )
        }) {
            let result = (|| {
                let path = directory.join("original-subtitles.srt");
                extract_stream(tools, input, stream.index, &path, false, cancelled)?;
                let segments = parse_srt(&std::fs::read_to_string(path)?)?;
                if segments.is_empty() {
                    return Err(AppError::new("invalid_data", "文本字幕没有有效对白。"));
                }
                Ok(segments)
            })();
            match result {
                Ok(segments) => {
                    selected = Some((segments, "embedded_text", Some(stream.index)));
                    break;
                }
                Err(e) if automatic && e.code != "cancelled" => {
                    warnings.push(format!("文本字幕轨 {} 不可用：{}", stream.index, e.message));
                }
                Err(e) => return Err(e),
            }
        }
    }
    if options.subtitle_mode != "speech" && selected.is_none() {
        for stream in subtitles
            .iter()
            .filter(|s| s.codec_name == "hdmv_pgs_subtitle")
        {
            let path = directory.join("original-subtitles.sup");
            let result = extract_stream(tools, input, stream.index, &path, true, cancelled)
                .and_then(|()| scan_pgs(tools, &path, directory, duration_ms, cancelled, progress));
            match result {
                Ok(mut track) => {
                    let repaired = if automatic && !track.gaps.is_empty() {
                        track.repair(&mut warnings, progress, |start, end| {
                            recognize_speech(
                                tools,
                                &audio,
                                directory,
                                Some((start, end)),
                                cancelled,
                            )
                        })?
                    } else {
                        0
                    };
                    if repaired < track.gaps.len() {
                        warnings.push(format!(
                            "已保留识别出的图片字幕，另有 {} 个片段未取得对白。",
                            track.gaps.len() - repaired
                        ));
                    }
                    let source = if repaired > 0 {
                        "pgs_ocr_speech"
                    } else if !track.gaps.is_empty() {
                        "pgs_ocr_partial"
                    } else {
                        "pgs_ocr"
                    };
                    selected = Some((track.segments, source, Some(stream.index)));
                    break;
                }
                Err(e) if automatic && e.code != "cancelled" => {
                    warnings.push(format!("图片字幕轨 {} 不可用：{}", stream.index, e.message));
                }
                Err(e) => return Err(e),
            }
        }
    }
    let (segments, text_source, subtitle_index) = match selected {
        Some(selection) => selection,
        None if options.subtitle_mode == "embedded" => {
            return Err(AppError::new(
                "unsupported",
                "所选字幕格式无法读取，请选择本地转写。",
            ));
        }
        None => {
            let stage = if automatic {
                "speech_fallback"
            } else {
                "transcribe"
            };
            let segments =
                transcribe(tools, &audio, directory, cancelled, &|_, current, total| {
                    progress(stage, current, total)
                })?;
            (segments, "local_speech", None)
        }
    };
    if segments.is_empty() {
        return Err(AppError::new(
            "invalid_data",
            "未取得有效对白文字，请检查素材或识别资源。",
        ));
    }
    for segment in &segments {
        if segment.start_ms < 0
            || segment.end_ms <= segment.start_ms
            || segment.end_ms > duration_ms + 500
        {
            return Err(AppError::new(
                "invalid_data",
                "字幕或识别时间超出素材范围，请修正后继续。",
            ));
        }
    }
    let result = ImportedMedia {
        title: input
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string(),
        duration_ms,
        audio_path: audio,
        audio_stream: audio_stream.index,
        subtitle_stream: subtitle_index,
        text_source: text_source.into(),
        warnings,
        segments,
    };
    std::fs::write(
        directory.join("corpus.json"),
        serde_json::to_vec_pretty(&result)?,
    )?;
    progress("ready", 1, 1);
    Ok(result)
}

fn extract_stream(
    tools: &MediaTools,
    input: &Path,
    index: usize,
    output: &Path,
    bitmap: bool,
    cancelled: &AtomicBool,
) -> Result<(), AppError> {
    let (option, value) = if bitmap {
        ("-c", "copy")
    } else {
        ("-f", "srt")
    };
    run_tool(
        &tools.ffmpeg,
        &strings(&[
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-i",
            &input.to_string_lossy(),
            "-map",
            &format!("0:{index}"),
            option,
            value,
            &output.to_string_lossy(),
        ]),
        cancelled,
    )?;
    Ok(())
}

pub(crate) fn external_segments(
    tools: &MediaTools,
    input: &Path,
    directory: &Path,
    cancelled: &AtomicBool,
) -> Result<Vec<Segment>, AppError> {
    #[cfg(all(target_os="android",feature="mobile"))]
    {
        #[derive(serde::Deserialize)] struct Parsed { cues:Vec<Segment> }
        let uri=reqwest::Url::from_file_path(input.canonicalize()?).map_err(|_|AppError::new("invalid_input","字幕路径无效。"))?;
        let parsed:Parsed=crate::mobile_video::invoke("subtitleRead",serde_json::json!({"uri":uri.to_string(),"title":input.file_name().unwrap_or_default().to_string_lossy()}))?;
        if cancelled.load(std::sync::atomic::Ordering::Relaxed){return Err(AppError::new("cancelled","字幕读取已取消。"));}
        return Ok(parsed.cues);
    }
    let mut bytes = Vec::new();
    std::fs::File::open(input)?
        .take(16 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err(AppError::new(
            "invalid_data",
            "外置字幕超过 16 MiB，请检查文件。",
        ));
    }
    let text = if bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) {
        let little = bytes[0] == 0xff;
        if (bytes.len() - 2) % 2 != 0 {
            return Err(AppError::new("invalid_data", "UTF-16 字幕不完整。"));
        }
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| {
                if little {
                    u16::from_le_bytes([c[0], c[1]])
                } else {
                    u16::from_be_bytes([c[0], c[1]])
                }
            })
            .collect();
        String::from_utf16(&units)
            .map_err(|_| AppError::new("invalid_data", "字幕编码无效，请转换为 UTF-8。"))?
    } else {
        String::from_utf8(bytes)
            .map_err(|_| AppError::new("invalid_data", "字幕编码不支持，请转换为 UTF-8。"))?
    };
    let extension = input
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    let normalized = directory.join(format!("external-input.{extension}"));
    std::fs::write(&normalized, text.trim_start_matches('\u{feff}'))?;
    let output = directory.join("original-subtitles.srt");
    run_tool(
        &tools.ffmpeg,
        &strings(&[
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-i",
            &normalized.to_string_lossy(),
            "-f",
            "srt",
            &output.to_string_lossy(),
        ]),
        cancelled,
    )?;
    let segments = parse_srt(&std::fs::read_to_string(output)?)?;
    if segments.is_empty() {
        return Err(AppError::new("invalid_data", "外置字幕没有有效对白。"));
    }
    Ok(segments)
}

fn timestamp(text: &str) -> Result<i64, AppError> {
    let parts: Vec<_> = text.trim().split([':', ',', '.']).collect();
    if parts.len() != 4 {
        return Err(AppError::new("invalid_data", "字幕时间格式无效。"));
    }
    let values = parts
        .iter()
        .map(|part| part.parse::<i64>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| AppError::new("invalid_data", "字幕时间包含无效数值。"))?;
    if values[0] < 0
        || !(0..60).contains(&values[1])
        || !(0..60).contains(&values[2])
        || !(0..1000).contains(&values[3])
    {
        return Err(AppError::new("invalid_data", "字幕时间范围无效。"));
    }
    values[0]
        .checked_mul(60)
        .and_then(|value| value.checked_add(values[1]))
        .and_then(|value| value.checked_mul(60))
        .and_then(|value| value.checked_add(values[2]))
        .and_then(|value| value.checked_mul(1000))
        .and_then(|value| value.checked_add(values[3]))
        .ok_or_else(|| AppError::new("invalid_data", "字幕时间数值过大。"))
}

pub fn parse_srt(text: &str) -> Result<Vec<Segment>, AppError> {
    let normalized = text
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let tags = regex::Regex::new(r"</?(?:i|b|u|font|c)(?:\s[^>]*)?>")
        .expect("fixed subtitle markup pattern");
    let overrides = regex::Regex::new(r"\{\\[^}]*\}").expect("fixed ASS override pattern");
    let mut result = Vec::new();
    for block in normalized
        .split("\n\n")
        .filter(|block| !block.trim().is_empty())
    {
        let lines: Vec<_> = block.lines().collect();
        let position = lines.iter().position(|line| line.contains("-->"));
        let Some(position) = position else {
            return Err(AppError::new("invalid_data", "字幕片段缺少时间位置。"));
        };
        let times: Vec<_> = lines[position].split("-->").collect();
        let start = timestamp(times[0])?;
        let end = timestamp(times[1].split_whitespace().next().unwrap_or(""))?;
        if end <= start {
            return Err(AppError::new("invalid_data", "字幕结束时间早于开始时间。"));
        }
        let raw = lines[position + 1..].join("\n");
        let plain = overrides.replace_all(&raw, "");
        let content = tags.replace_all(&plain, "").trim().to_owned();
        if !content.is_empty() {
            result.push(Segment {
                location_key: format!("cue:{}", result.len()),
                text: content,
                start_ms: start,
                end_ms: end,
            });
        }
    }
    Ok(result)
}

pub fn transcribe(
    tools: &MediaTools,
    audio: &Path,
    directory: &Path,
    cancelled: &AtomicBool,
    progress: &dyn Fn(&str, usize, usize),
) -> Result<Vec<Segment>, AppError> {
    progress("transcribe", 0, 1);
    let segments = recognize_speech(tools, audio, directory, None, cancelled)?;
    progress("transcribe", 1, 1);
    Ok(segments)
}

fn recognize_speech(
    tools: &MediaTools,
    audio: &Path,
    directory: &Path,
    window: Option<(i64, i64)>,
    cancelled: &AtomicBool,
) -> Result<Vec<Segment>, AppError> {
    if !tools.whisper.is_file() || !tools.whisper_model.is_file() {
        return Err(AppError::new(
            "resource_missing",
            "本地语音识别程序或模型尚未准备完成。",
        ));
    }
    // A fresh directory prevents a previous cue's JSON being mistaken for this one.
    let scratch = tempfile::tempdir_in(directory)?;
    let wav = scratch.path().join("speech-16k.wav");
    let mut args = strings(&["-nostdin", "-y", "-v", "error"]);
    if let Some((start, _)) = window {
        args.extend(["-ss".into(), format!("{start}ms")]);
    }
    args.extend(["-i".into(), audio.to_string_lossy().into_owned()]);
    if let Some((start, end)) = window {
        args.extend(["-t".into(), format!("{}ms", end - start)]);
    }
    args.extend(strings(&[
        "-ar",
        "16000",
        "-ac",
        "1",
        &wav.to_string_lossy(),
    ]));
    run_tool(&tools.ffmpeg, &args, cancelled)?;
    let base = scratch.path().join("transcribed");
    run_tool(
        &tools.whisper,
        &strings(&[
            "-m",
            &tools.whisper_model.to_string_lossy(),
            "-f",
            &wav.to_string_lossy(),
            "-l",
            "en",
            "-t",
            "2",
            // Full JSON includes token fragments which can split a UTF-8 character (e.g. ♪).
            // Segment JSON supplies the complete text and all offsets used below.
            "-oj",
            "-of",
            &base.to_string_lossy(),
        ]),
        cancelled,
    )?;
    let json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(base.with_extension("json"))?)?;
    let entries = json["transcription"]
        .as_array()
        .ok_or_else(|| AppError::new("invalid_data", "转写结果缺少对白列表。"))?;
    let mut result = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let content = entry["text"].as_str().unwrap_or("").trim();
        let start = entry["offsets"]["from"]
            .as_i64()
            .ok_or_else(|| AppError::new("invalid_data", "转写结果缺少开始时间。"))?;
        let end = entry["offsets"]["to"]
            .as_i64()
            .ok_or_else(|| AppError::new("invalid_data", "转写结果缺少结束时间。"))?;
        if !content.is_empty() && end > start {
            result.push(Segment {
                location_key: format!("speech:{index}"),
                text: content.to_owned(),
                start_ms: start,
                end_ms: end,
            });
        }
    }
    Ok(result)
}

struct PgsGap {
    index: usize,
    start_ms: i64,
    end_ms: i64,
}

#[derive(Default)]
struct PgsTrack {
    segments: Vec<Segment>,
    gaps: Vec<PgsGap>,
}

impl PgsTrack {
    fn repair(
        &mut self,
        warnings: &mut Vec<String>,
        progress: &dyn Fn(&str, usize, usize),
        recognize: impl Fn(i64, i64) -> Result<Vec<Segment>, AppError>,
    ) -> Result<usize, AppError> {
        let total = self.gaps.len();
        let mut repaired = 0;
        let mut reported_error = false;
        for (position, gap) in self.gaps.iter().enumerate() {
            progress("pgs_repair", position, total);
            // Never overlay a second transcription on dialogue already present.
            if self
                .segments
                .iter()
                .any(|s| s.start_ms < gap.end_ms && gap.start_ms < s.end_ms)
            {
                continue;
            }
            let lines = match recognize(gap.start_ms, gap.end_ms) {
                Ok(lines) => lines,
                Err(e) if e.code == "cancelled" => return Err(e),
                Err(e) => {
                    if !reported_error {
                        reported_error = true;
                        warnings.push(format!("片段语音补识失败：{}", e.message));
                    }
                    if e.code == "resource_missing" {
                        break;
                    }
                    continue;
                }
            };
            // Whisper offsets are relative to the clip. Keep the original cue boundaries.
            let text = lines
                .iter()
                .map(|line| line.text.trim())
                .filter(|s| s.chars().any(|c| c.is_ascii_alphabetic()))
                .filter(|s| {
                    !(s.starts_with('[') && s.ends_with(']')
                        || s.starts_with('(') && s.ends_with(')'))
                })
                .collect::<Vec<_>>()
                .join(" ");
            if !text.is_empty() {
                self.segments.push(Segment {
                    location_key: format!("speech:pgs:{}", gap.index),
                    text,
                    start_ms: gap.start_ms,
                    end_ms: gap.end_ms,
                });
                repaired += 1;
            }
        }
        self.segments.sort_by_key(|s| s.start_ms);
        progress("pgs_repair", total, total);
        Ok(repaired)
    }
}

pub fn ocr_pgs(
    tools: &MediaTools,
    sup: &Path,
    directory: &Path,
    duration_ms: i64,
    cancelled: &AtomicBool,
    progress: &dyn Fn(&str, usize, usize),
) -> Result<Vec<Segment>, AppError> {
    Ok(scan_pgs(tools, sup, directory, duration_ms, cancelled, progress)?.segments)
}

fn scan_pgs(
    tools: &MediaTools,
    sup: &Path,
    directory: &Path,
    duration_ms: i64,
    cancelled: &AtomicBool,
    progress: &dyn Fn(&str, usize, usize),
) -> Result<PgsTrack, AppError> {
    let bytes = std::fs::read(sup)?;
    let mut parser = PgsParser::new();
    let count = parser.parse(&bytes);
    if count == 0 {
        return Err(AppError::new(
            "invalid_data",
            "PGS 字幕没有有效的显示片段。",
        ));
    }
    let mut track = PgsTrack::default();
    let mut recognized = HashMap::new();
    let mut first_error = None;
    for index in 0..count {
        if cancelled.load(Ordering::Relaxed) {
            return Err(AppError::new("cancelled", "图片字幕识别已取消。"));
        }
        if parser.get_cue_composition_count(index) == 0 {
            continue;
        }
        let start = parser.get_cue_start_time(index).round() as i64;
        let end = (parser.get_cue_end_time(index).round() as i64).min(duration_ms);
        if end <= start || start < 0 {
            continue;
        }
        let cue = recognize_pgs_cue(
            tools,
            &mut parser,
            index,
            directory,
            &mut recognized,
            cancelled,
        );
        progress("pgs_ocr", index + 1, count);
        let text = match cue {
            Ok(None) => continue, // A clear frame has no dialogue to recover.
            Ok(Some(text)) => text,
            Err(e) if e.code == "cancelled" => return Err(e),
            Err(e) => {
                first_error.get_or_insert(e);
                String::new()
            }
        };
        if text.is_empty() {
            track.gaps.push(PgsGap {
                index,
                start_ms: start,
                end_ms: end,
            });
            continue;
        }
        if !text.chars().any(char::is_alphanumeric) {
            continue;
        }
        if let Some(previous) = track.segments.last_mut()
            && previous.text == text
            && start <= previous.end_ms + 50
        {
            previous.end_ms = previous.end_ms.max(end);
            continue;
        }
        track.segments.push(Segment {
            location_key: format!("pgs:{index}"),
            text,
            start_ms: start,
            end_ms: end,
        });
    }
    if track.segments.is_empty() {
        return Err(first_error
            .unwrap_or_else(|| AppError::new("invalid_data", "图片字幕没有识别出可用对白。")));
    }
    progress("pgs_ocr", count, count);
    Ok(track)
}

fn recognize_pgs_cue(
    tools: &MediaTools,
    parser: &mut PgsParser,
    index: usize,
    directory: &Path,
    recognized: &mut HashMap<String, String>,
    cancelled: &AtomicBool,
) -> Result<Option<String>, AppError> {
    let frame = parser.render_at_index(index).ok_or_else(|| {
        AppError::new(
            "invalid_data",
            format!("PGS 片段 {index} 解码失败：{}", parser.last_render_issue()),
        )
    })?;
    if frame.compositions.is_empty() {
        return Err(AppError::new("invalid_data", "PGS 可见片段没有图像。"));
    }
    let min_x = frame
        .compositions
        .iter()
        .map(|c| c.x as u32)
        .min()
        .unwrap_or(0);
    let min_y = frame
        .compositions
        .iter()
        .map(|c| c.y as u32)
        .min()
        .unwrap_or(0);
    let max_x = frame
        .compositions
        .iter()
        .map(|c| c.x as u32 + c.width as u32)
        .max()
        .unwrap_or(0);
    let max_y = frame
        .compositions
        .iter()
        .map(|c| c.y as u32 + c.height as u32)
        .max()
        .unwrap_or(0);
    if max_x <= min_x
        || max_y <= min_y
        || (max_x - min_x) as u64 * (max_y - min_y) as u64 > 16_777_216
    {
        return Err(AppError::new("invalid_data", "PGS 图像尺寸无效。"));
    }
    let mut image = GrayImage::from_pixel(max_x - min_x + 40, max_y - min_y + 40, Luma([255]));
    for composition in frame.compositions {
        if composition.rgba.len() != composition.width as usize * composition.height as usize * 4 {
            return Err(AppError::new("invalid_data", "PGS 图像数据长度无效。"));
        }
        for y in 0..composition.height as u32 {
            for x in 0..composition.width as u32 {
                let pos = ((y * composition.width as u32 + x) * 4) as usize;
                let pixel = &composition.rgba[pos..pos + 4];
                if pixel[3] < 24 {
                    continue;
                }
                let luminance = ((pixel[0] as u32 * 299
                    + pixel[1] as u32 * 587
                    + pixel[2] as u32 * 114)
                    / 1000) as u8;
                if luminance > 128 {
                    image.put_pixel(
                        composition.x as u32 - min_x + x + 20,
                        composition.y as u32 - min_y + y + 20,
                        Luma([255 - luminance]),
                    );
                }
            }
        }
    }
    if !image.as_raw().iter().any(|&pixel| pixel < 128) {
        return Ok(None);
    }
    let key = format!(
        "{}x{}:{}",
        image.width(),
        image.height(),
        digest(image.as_raw())
    );
    let text = if let Some(text) = recognized.get(&key) {
        text.clone()
    } else {
        // PGS contains small italic glyphs. Keep spacing at a useful OCR
        // resolution, and treat a single printed line as a line, not a block.
        let mut line_count = 0;
        let mut in_line = false;
        for row in image.rows() {
            let ink = row.into_iter().any(|pixel| pixel[0] < 128);
            if ink && !in_line {
                line_count += 1;
            }
            in_line = ink;
        }
        let image = if image.height() <= 300 && image.width() <= 4096 {
            image::imageops::resize(
                &image,
                image.width() * 2,
                image.height() * 2,
                image::imageops::FilterType::Lanczos3,
            )
        } else {
            image
        };
        let path = directory.join(format!("pgs-{index}.png"));
        image
            .save(&path)
            .map_err(|e| AppError::new("io_error", e.to_string()))?;
        let mut arguments = strings(&[
            &path.to_string_lossy(),
            "stdout",
            "-l",
            "eng",
            "--psm",
            if line_count == 1 { "7" } else { "6" },
            "--oem",
            "1",
            "--dpi",
            "300",
        ]);
        if let Some(data) = &tools.pgs_tessdata {
            arguments.extend(["--tessdata-dir".into(), data.to_string_lossy().into_owned()]);
        }
        let output = run_tool(&tools.tesseract, &arguments, cancelled);
        let _ = std::fs::remove_file(&path);
        let text = String::from_utf8_lossy(&output?).trim().to_owned();
        recognized.insert(key, text.clone());
        text
    };
    Ok(Some(text))
}

pub fn extract_clip(
    tools: &MediaTools,
    audio: &Path,
    output: &Path,
    start_ms: i64,
    end_ms: i64,
    cancelled: &AtomicBool,
) -> Result<i64, AppError> {
    extract_clip_stream(tools, audio, output, start_ms, end_ms, None, cancelled)
}

pub fn extract_clip_stream(
    tools: &MediaTools, audio: &Path, output: &Path, start_ms: i64, end_ms: i64,
    stream: Option<usize>, cancelled: &AtomicBool,
) -> Result<i64, AppError> {
    if start_ms < 0 || end_ms <= start_ms {
        return Err(AppError::new("invalid_input", "对白截取范围无效。"));
    }
    let parent = output
        .parent()
        .ok_or_else(|| AppError::new("invalid_input", "音频目标位置无效。"))?;
    std::fs::create_dir_all(parent)?;
    run_tool(
        &tools.ffmpeg,
        &strings(&[
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-ss",
            &format!("{:.3}", start_ms as f64 / 1000.0),
            "-i",
            &audio.to_string_lossy(),
            "-t",
            &format!("{:.3}", (end_ms - start_ms) as f64 / 1000.0),
            "-map",
            &stream.map(|n| format!("0:{n}")).unwrap_or_else(|| "0:a:0".into()),
            "-vn",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            &output.to_string_lossy(),
        ]),
        cancelled,
    )?;
    let inspected = probe(tools, output, cancelled)?;
    let duration = inspected
        .format
        .duration
        .parse::<f64>()
        .map_err(|_| AppError::new("invalid_data", "截取的音频时长无效。"))?;
    if !duration.is_finite()
        || duration <= 0.0
        || inspected.streams.iter().all(|s| s.codec_type != "audio")
    {
        return Err(AppError::new("invalid_data", "截取结果没有有效音频。"));
    }
    Ok((duration * 1000.0).round() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn srt_keeps_original_times_and_overlapping_dialogue() {
        let data = "1\r\n00:00:01,000 --> 00:00:03,000\r\n<i>Hello.</i>\r\n\r\n2\r\n00:00:02,900 --> 00:00:04,000\r\nYes.\r\n";
        let segments = parse_srt(data).unwrap();
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[0].text, "Hello.");
        assert_eq!(segments[1].start_ms, 2900);
    }
    #[test]
    fn malformed_times_are_not_successful_subtitles() {
        assert!(parse_srt("1\n00:00:03,000 --> 00:00:01,000\nHello.").is_err());
        assert!(parse_srt("1\n00:70:03,000 --> 00:70:05,000\nHello.").is_err());
        assert!(parse_srt("1\nHello.").is_err());
        assert!(
            parse_srt("1\n9223372036854775807:00:00,000 --> 9223372036854775807:00:01,000\nHello.")
                .is_err()
        );
    }
}
