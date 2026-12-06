"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { InstagramMedia } from "@/lib/instagram-shared";

export type MediaLabels = {
  prev: string;
  next: string;
  /** Template with {n} and {total}. */
  slide: string;
  playVideo: string;
};

export const slideLabel = (template: string, n: number, total: number) =>
  template.replace("{n}", String(n)).replace("{total}", String(total));

const FALLBACK_RATIO = 4 / 5;

function reducedMotion() {
  return (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.classList.contains("reduce-motion")
  );
}

/**
 * The stage is as tall as the tallest slide, so a carousel never changes height while you swipe.
 * Every slide is shown whole (object-fit: contain), so nothing is ever cropped.
 */
function stageRatio(media: InstagramMedia[], measured: Record<number, number>) {
  const ratios = media.map((item, index) =>
    item.width && item.height ? item.width / item.height : (measured[index] ?? FALLBACK_RATIO),
  );
  return Math.min(...ratios);
}

export function MediaStage({
  media,
  labels,
  mode,
  alt,
  playing = true,
  onOpen,
  startAt = 0,
}: {
  media: InstagramMedia[];
  labels: MediaLabels;
  mode: "rail" | "lightbox";
  alt: string;
  /** Rail: the card is on screen. Lightbox: always true. */
  playing?: boolean;
  onOpen?: (index: number) => void;
  startAt?: number;
}) {
  const track = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const [index, setIndex] = useState(startAt);
  const [measured, setMeasured] = useState<Record<number, number>>({});
  const many = media.length > 1;
  const ratio = stageRatio(media, measured);

  const measure = useCallback((slide: number, width: number, height: number) => {
    if (!width || !height) return;
    setMeasured((current) => (current[slide] ? current : { ...current, [slide]: width / height }));
  }, []);

  const goTo = useCallback((next: number, smooth = true) => {
    const node = track.current;
    if (!node) return;
    const count = node.children.length;
    const target = Math.max(0, Math.min(count - 1, next));
    node.scrollTo({ left: target * node.clientWidth, behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
    setIndex(target);
  }, []);

  useEffect(() => {
    if (startAt > 0) goTo(startAt, false);
  }, [startAt, goTo]);

  useEffect(() => {
    const node = track.current;
    if (!node || !many) return;
    const onScroll = () => {
      window.cancelAnimationFrame(frame.current);
      frame.current = window.requestAnimationFrame(() => {
        const width = node.clientWidth;
        if (width > 0) setIndex(Math.round(node.scrollLeft / width));
      });
    };
    // Sideways trackpad scrolling moves the slides, not the rail behind them.
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) event.stopPropagation();
    };
    const onResize = () => node.scrollTo({ left: index * node.clientWidth, behavior: "auto" });
    node.addEventListener("scroll", onScroll, { passive: true });
    node.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      window.cancelAnimationFrame(frame.current);
      node.removeEventListener("scroll", onScroll);
      node.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", onResize);
    };
  }, [many, index]);

  useEffect(() => {
    if (mode !== "lightbox" || !many) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") goTo(index + 1);
      if (event.key === "ArrowLeft") goTo(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, many, index, goTo]);

  return (
    <div className="ig-area" data-mode={mode} >
      <div className="ig-box" style={{ "--r": ratio } as CSSProperties}>
        <div
          ref={track}
          className="ig-track"
          // A carousel keeps its own sideways swipe. A single image still drags the rail.
          onPointerDown={many ? (event) => event.stopPropagation() : undefined}
        >
          {media.map((item, i) => (
            <div
              key={`${item.src}-${i}`}
              className="ig-slide"
              role="group"
              aria-roledescription="slide"
              aria-label={slideLabel(labels.slide, i + 1, media.length)}
            >
              <Slide
                item={item}
                mode={mode}
                alt={alt}
                playing={playing && i === index}
                labels={labels}
                onOpen={onOpen ? () => onOpen(i) : undefined}
                onSize={(w, h) => measure(i, w, h)}
              />
            </div>
          ))}
        </div>
        {many ? (
          <>
            <button
              type="button"
              className="ig-arrow ig-arrow-prev"
              aria-label={labels.prev}
              disabled={index === 0}
              onClick={() => goTo(index - 1)}
            >
              <svg viewBox="0 0 12 12" className="size-3 stroke-current" aria-hidden="true">
                <path d="M7.5 1.5L3 6l4.5 4.5" fill="none" strokeWidth="1.6" />
              </svg>
            </button>
            <button
              type="button"
              className="ig-arrow ig-arrow-next"
              aria-label={labels.next}
              disabled={index === media.length - 1}
              onClick={() => goTo(index + 1)}
            >
              <svg viewBox="0 0 12 12" className="size-3 stroke-current" aria-hidden="true">
                <path d="M4.5 1.5L9 6l-4.5 4.5" fill="none" strokeWidth="1.6" />
              </svg>
            </button>
            <div className="ig-dots" role="tablist">
              {media.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  role="tab"
                  aria-selected={i === index}
                  aria-label={slideLabel(labels.slide, i + 1, media.length)}
                  className="ig-dot"
                  data-on={i === index}
                  onClick={() => goTo(i)}
                />
              ))}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function Slide({
  item,
  mode,
  alt,
  playing,
  labels,
  onOpen,
  onSize,
}: {
  item: InstagramMedia;
  mode: "rail" | "lightbox";
  alt: string;
  playing: boolean;
  labels: MediaLabels;
  onOpen?: () => void;
  onSize: (width: number, height: number) => void;
}) {
  const inner =
    item.type === "video" ? (
      <SlideVideo item={item} mode={mode} alt={alt} playing={playing} labels={labels} onSize={onSize} />
    ) : (
      <SlideImage item={item} alt={alt} onSize={onSize} />
    );
  if (!onOpen) return inner;
  return (
    <button type="button" className="ig-open" aria-label={alt || labels.playVideo} onClick={onOpen}>
      {inner}
    </button>
  );
}

function SlideImage({
  item,
  alt,
  onSize,
}: {
  item: InstagramMedia;
  alt: string;
  onSize: (width: number, height: number) => void;
}) {
  const [broken, setBroken] = useState(false);
  if (broken) return <div className="ig-fill" aria-hidden="true" />;
  const srcSet = item.src640 && item.src640 !== item.src ? `${item.src640} 640w, ${item.src} 1080w` : undefined;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={item.src}
      srcSet={srcSet}
      sizes="(min-width: 768px) 520px, 90vw"
      alt={alt}
      draggable={false}
      decoding="async"
      className="ig-fill"
      onLoad={(event) => onSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
      onError={() => setBroken(true)}
    />
  );
}

function SlideVideo({
  item,
  mode,
  alt,
  playing,
  labels,
  onSize,
}: {
  item: InstagramMedia;
  mode: "rail" | "lightbox";
  alt: string;
  playing: boolean;
  labels: MediaLabels;
  onSize: (width: number, height: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [running, setRunning] = useState(false);
  const poster = (mode === "rail" ? item.poster640 : null) || item.poster || undefined;

  useEffect(() => {
    const node = video.current;
    if (!node || failed) return;
    if (!playing) {
      node.pause();
      return;
    }
    if (mode === "rail") {
      if (reducedMotion()) return;
      node.muted = true;
      void node.play().catch(() => undefined);
      return;
    }
    // Lightbox: the tap that opened it allows sound. If the browser refuses, start muted.
    node.muted = false;
    void node.play().catch(() => {
      node.muted = true;
      void node.play().catch(() => undefined);
    });
  }, [playing, mode, failed]);

  // A video that cannot load shows its poster frame. No error is shown.
  if (failed) {
    return poster ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={poster} alt={alt} draggable={false} className="ig-fill" />
    ) : (
      <div className="ig-fill" aria-hidden="true" />
    );
  }

  return (
    <>
      <video
        ref={video}
        src={item.src}
        poster={poster}
        playsInline
        loop={mode === "rail"}
        muted={mode === "rail"}
        controls={mode === "lightbox"}
        preload={mode === "rail" ? "none" : "metadata"}
        aria-label={alt}
        className="ig-fill"
        onLoadedMetadata={(event) => onSize(event.currentTarget.videoWidth, event.currentTarget.videoHeight)}
        onPlaying={() => setRunning(true)}
        onPause={() => setRunning(false)}
        onError={() => setFailed(true)}
      />
      {mode === "rail" && !running ? (
        <span className="ig-play" aria-hidden="true" title={labels.playVideo}>
          <svg viewBox="0 0 12 12" className="size-4 fill-current">
            <path d="M3 1.4v9.2l7.4-4.6z" />
          </svg>
        </span>
      ) : null}
    </>
  );
}
