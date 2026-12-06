"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MediaStage, type MediaLabels } from "@/components/instagram-media";
import { Marquee } from "@/components/marquee";
import { Button } from "@/components/ui/button";
import { postMedia, type InstagramPost } from "@/lib/instagram-shared";

export function ProfileTicker({
  posts,
  previous,
  next,
  pause,
  play,
  region,
  close,
  thePost,
  postLabel,
  clipLabel,
  slidePrev,
  slideNext,
  slide,
  playVideo,
  fill = false,
}: {
  posts: InstagramPost[];
  previous: string;
  next: string;
  pause: string;
  play: string;
  region: string;
  close: string;
  thePost: string;
  postLabel: string;
  clipLabel: string;
  slidePrev: string;
  slideNext: string;
  slide: string;
  playVideo: string;
  fill?: boolean;
}) {
  const [open, setOpen] = useState<{ post: InstagramPost; at: number } | null>(null);
  const labels: MediaLabels = { prev: slidePrev, next: slideNext, slide, playVideo };

  return (
    <div className={fill ? "flex min-h-0 w-full min-w-0 max-w-full flex-1 flex-col" : undefined}>
      <Marquee label={region} previous={previous} next={next} pause={pause} play={play} fill={fill} pages>
        {posts.map((post) => (
          <Tile
            key={post.id}
            post={post}
            labels={labels}
            postLabel={postLabel}
            clipLabel={clipLabel}
            suspended={open !== null}
            onOpen={(at) => setOpen({ post, at })}
          />
        ))}
      </Marquee>
      {/* In a portal: the card behind has a backdrop filter, which would trap a fixed layer inside it. */}
      {open
        ? createPortal(
        <PostView
          post={open.post}
          at={open.at}
          labels={labels}
          close={close}
          thePost={thePost}
          onClose={() => setOpen(null)}
        />,
            document.body,
          )
        : null}
    </div>
  );
}

function Tile({
  post,
  labels,
  postLabel,
  clipLabel,
  suspended,
  onOpen,
}: {
  post: InstagramPost;
  labels: MediaLabels;
  postLabel: string;
  clipLabel: string;
  suspended: boolean;
  onOpen: (at: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [pageShown, setPageShown] = useState(true);
  const media = postMedia(post);
  const alt = post.caption ? post.caption.slice(0, 140) : "";

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.5 });
    observer.observe(node);
    const onVisibility = () => setPageShown(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <div
      ref={root}
      role="listitem"
      data-post={post.id}
      className="profile-tile flex w-full flex-col"
    >
      <MediaStage
        media={media}
        labels={labels}
        mode="rail"
        alt={alt}
        playing={visible && pageShown && !suspended}
        onOpen={onOpen}
      />
      <button
        type="button"
        className="mt-2 block shrink-0 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-chalk"
        onClick={() => onOpen(0)}
      >
        <span className="block font-ui text-[0.66rem] uppercase tracking-[0.16em] text-quiet">
          {post.kind === "clip" ? clipLabel : postLabel}
        </span>
        {post.caption ? (
          <span className="mt-2 line-clamp-3 block pr-14 font-serif text-base leading-snug break-words sm:pr-0">
            {post.caption}
          </span>
        ) : null}
      </button>
    </div>
  );
}

function PostView({
  post,
  at,
  labels,
  close,
  thePost,
  onClose,
}: {
  post: InstagramPost;
  at: number;
  labels: MediaLabels;
  close: string;
  thePost: string;
  onClose: () => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const media = postMedia(post);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={post.caption?.slice(0, 80) || thePost}
      className="watch-layer ig-lightbox is-open fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-8"
    >
      <button type="button" className="watch-backdrop absolute inset-0" aria-label={close} onClick={onClose} />
      <div className="watch-panel relative z-[1] flex max-h-full w-full max-w-3xl flex-col">
        <div className="mb-3 flex items-center justify-end gap-2">
          <Button ref={closeButton} type="button" variant="outline" size="icon" aria-label={close} onClick={onClose}>
            <CloseIcon />
          </Button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col items-center gap-4 overflow-y-auto px-1 pb-6 sm:px-6">
          <div className="w-full">
            <MediaStage
              media={media}
              labels={labels}
              mode="lightbox"
              alt={post.caption ? post.caption.slice(0, 140) : ""}
              startAt={at}
            />
          </div>
          {post.caption ? (
            <p className="max-w-xl text-center font-serif text-base leading-snug break-words">{post.caption}</p>
          ) : null}
          <Button asChild variant="outline">
            <a href={post.permalink}>{thePost}</a>
          </Button>
        </div>
      </div>
    </div>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 12 12" className="size-3 stroke-current" aria-hidden="true">
      <path d="M2 2l8 8M10 2L2 10" fill="none" strokeWidth="1.4" />
    </svg>
  );
}
