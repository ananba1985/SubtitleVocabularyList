import { useEffect, useRef, useState } from "react";
import { audioUrl } from "../api";
import { useRuntimeFeatures } from "../runtimeFeatures";
import { MobileAudioPlayer } from "../mobile/MobileAudioPlayer";

export type AudioPlayerProps = {
  path: string;
  label?: string;
  playbackKey?: number;
  speed?: number;
  onPlayed?: () => void;
  onFailed?: () => void;
  onPlaybackEvent?: (event: string, seconds: number, error?: string) => void;
};

export function AudioPlayer(props: AudioPlayerProps) {
  return useRuntimeFeatures().mobile ? (
    <MobileAudioPlayer {...props} />
  ) : (
    <DesktopAudioPlayer {...props} />
  );
}

function DesktopAudioPlayer({
  path,
  label = "原声",
  playbackKey,
  speed = 1,
  onPlayed,
  onFailed,
}: AudioPlayerProps) {
  const audio = useRef<HTMLAudioElement>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    setNotice("");
    if (audio.current) {
      audio.current.currentTime = 0;
      audio.current.playbackRate = speed;
    }
    if (path)
      audio.current
        ?.play()
        .catch((error) =>
          setNotice(
            error?.name === "NotAllowedError"
              ? "请点击播放器开始播放。"
              : "音频暂时无法播放，请检查文件或重新准备。",
          ),
        );
  }, [path, playbackKey, speed]);
  useEffect(() => {
    const stopOthers = (event: Event) => {
      if ((event as CustomEvent<HTMLAudioElement>).detail !== audio.current)
        audio.current?.pause();
    };
    window.addEventListener("svl_audio_started", stopOthers);
    return () => window.removeEventListener("svl_audio_started", stopOthers);
  }, []);
  return (
    <div className="audio-player">
      <span className="badge">{label}</span>
      <audio
        ref={audio}
        controls
        src={audioUrl(path)}
        preload="metadata"
        onPlay={() => {
          setNotice("");
          window.dispatchEvent(
            new CustomEvent("svl_audio_started", { detail: audio.current }),
          );
        }}
        onTimeUpdate={() => {
          if (audio.current && audio.current.currentTime > 0) onPlayed?.();
        }}
        onError={() => {
          setNotice("音频无法加载，请检查文件或重新准备。");
          onFailed?.();
        }}
      />
      {notice && (
        <span className="muted" role="status">
          {notice}
        </span>
      )}
    </div>
  );
}
