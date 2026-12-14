import { useEffect, useRef, useState } from "react";
import { useLocalExplanation } from "../localExplanations";
import { call } from "../api";
import type { Candidate } from "../types";

export function CandidateMeaning({
  candidate,
  sourceId,
  model,
}: {
  candidate: Candidate;
  sourceId: string;
  model: string;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [context, setContext] = useState<{
    candidate: Candidate;
    sourceId: string;
    text: string;
  } | null>(null);
  useEffect(() => {
    if (!visible) return;
    let disposed = false;
    call("candidate_examples", {
      sourceId,
      key: candidate.key,
    })
      .then((values) => {
        if (!disposed)
          setContext({ candidate, sourceId, text: values[0]?.text ?? "" });
      })
      .catch(() => {
        if (!disposed) setContext({ candidate, sourceId, text: "" });
      });
    return () => {
      disposed = true;
    };
  }, [candidate, sourceId, visible]);
  useEffect(() => {
    const target = element.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (values) => setVisible(values.some((value) => value.isIntersecting)),
      {
        rootMargin: "60px",
      },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  const result = useLocalExplanation(
    candidate.text,
    context?.candidate === candidate && context.sourceId === sourceId
      ? context.text
      : "",
    model,
    visible && context?.candidate === candidate && context.sourceId === sourceId,
    false,
  );
  const value = result.value?.meaning;
  return (
    <span
      ref={element}
      className={`definition candidate-meaning${value ? "" : " muted"}`}
      title={value}
    >
      {value || (visible && (result.state === "idle" || result.state === "loading")
        ? "读取中…" : "暂无中文释义")}
    </span>
  );
}
