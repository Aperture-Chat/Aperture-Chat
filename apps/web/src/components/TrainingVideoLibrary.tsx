import { Player } from "@remotion/player";
import type { LucideIcon } from "lucide-react";
import { BookOpen, CheckCircle2, ChevronLeft, FileVideo, ListChecks, Maximize2, Minimize2, Volume2, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useModalFocus } from "../lib/useModalFocus";
import { CarvedTray, sendScrollKeysToTray } from "./CarvedTray";
import {
  GuidePdfDownload,
  TRAINING_FPS,
  STAGE_HEIGHT,
  TrainingCaptionTarget,
  TRAINING_WIDTH,
  TrainingComposition,
  formatDuration,
  getVideoDuration,
  type FocusRegion,
  type TrainingVideoBase,
} from "./trainingVideoKit";

/* Shared shell for the three training-video surfaces (user Help playlist,
 * Admin Console documentation, Platform Owner documentation). The per-audience
 * decks in ./trainingDecks/ supply the frames, scenes, icons, and copy; this
 * file owns the player, the library chrome, and the modal behavior so the
 * three surfaces stay identical without three copies of the shell. */

export type TrainingDeckVideo = TrainingVideoBase & { icon: string };

export type TrainingDeck = {
  /** Badge shown beside the step title, e.g. "Owner walkthrough". */
  badge: string;
  regions: Record<string, FocusRegion>;
  videos: TrainingDeckVideo[];
  icons: Record<string, LucideIcon>;
  /** The printable role guide paired with this deck. */
  pdf: { href: string; title: string; description: string; tooltip: string };
};

/** Native modality keeps sign-in fields out of the keyboard focus order. */
export function TrainingAccessVideo({ video, deck, onClose }: {
  video: TrainingDeckVideo;
  deck: TrainingDeck;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement as HTMLElement | null;
    element?.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      element?.close();
      document.body.style.overflow = previousOverflow;
      trigger?.focus();
    };
  }, []);

  return createPortal(
    <dialog ref={dialog} className="modal owner-doc-modal owner-video-modal auth-video-dialog"
      aria-labelledby="access-video-title" onCancel={(event) => {
        event.preventDefault();
        if (!dialog.current?.querySelector(".is-expanded")) onClose();
      }}>
      <TrainingVideoDetail
        video={video} deck={deck} openKey={0} titleId="access-video-title"
        heading={video.title}
        subtitleRest="walkthrough with narration, captions, and sign-in guidance."
        captionNoteWithAudio="Voiceover, captions, and highlights share the same timeline."
        captionNoteWithoutAudio="The transcript below has the full narration."
        setupSummary="Step by step"
        setupSummaryTooltip="Show the access and sign-in instructions"
        headStart={<button type="button" className="icon-button" aria-label="Close access walkthrough" onClick={onClose}><X size={17} /></button>}
      />
    </dialog>, document.body,
  );
}

/** Keeps the keyboard in a lesson. Escape leaves the large player before it
 * closes anything, whichever of the two listeners hears it first. */
function useLessonFocus(dialog: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useModalFocus(dialog, open, () => {
    if (!dialog.current?.querySelector(".is-expanded")) onClose();
  });
}

/** Detail view shared by all three surfaces: head, Remotion player, caption
 * note, outcomes, transcript, and the optional setup/quick-reference list.
 * The head buttons come in as slots so each surface keeps its exact chrome. */
function TrainingVideoDetail({
  video,
  deck,
  openKey,
  titleId,
  heading,
  subtitleRest,
  captionNoteWithAudio,
  captionNoteWithoutAudio,
  setupSummary,
  setupSummaryTooltip,
  headStart,
  headEnd,
}: {
  video: TrainingDeckVideo;
  deck: TrainingDeck;
  openKey: number;
  titleId: string;
  heading: string;
  subtitleRest: string;
  captionNoteWithAudio: string;
  captionNoteWithoutAudio: string;
  setupSummary: ReactNode;
  setupSummaryTooltip: string;
  headStart?: ReactNode;
  headEnd?: ReactNode;
}) {
  const durationInFrames = getVideoDuration(video) * TRAINING_FPS;
  const playerCard = useRef<HTMLDivElement>(null);
  const [captionTarget, setCaptionTarget] = useState<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const closeFullscreen = useCallback(() => {
    setExpanded(false);
    if (document.fullscreenElement === playerCard.current) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, []);
  const openFullscreen = useCallback(() => {
    setExpanded(true);
    // Mobile browsers may require a tap for native fullscreen. The expanded
    // viewport remains available when orientation changes lack user activation.
    void playerCard.current?.requestFullscreen?.().catch(() => {});
  }, []);
  useEffect(() => {
    const landscape = window.matchMedia?.("(orientation: landscape) and (max-width: 1000px) and (max-height: 500px)");
    const rotate = () => landscape?.matches ? setExpanded(true) : closeFullscreen();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !playerCard.current?.classList.contains("is-expanded")) return;
      // The first Escape is spent here; the dialog around it stays open.
      event.preventDefault();
      event.stopImmediatePropagation();
      closeFullscreen();
    };
    const fullscreen = () => { if (!document.fullscreenElement) setExpanded(false); };
    landscape?.addEventListener("change", rotate);
    document.addEventListener("keydown", escape);
    document.addEventListener("fullscreenchange", fullscreen);
    rotate();
    return () => {
      landscape?.removeEventListener("change", rotate);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("fullscreenchange", fullscreen);
    };
  }, [closeFullscreen]);
  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [expanded]);

  return (
    <>
      <div className="modal-head owner-video-head">
        {headStart}
        <div>
          <h2 id={titleId}>{heading}</h2>
          <p>
            {formatDuration(getVideoDuration(video))} {subtitleRest}
          </p>
        </div>
        {headEnd}
      </div>
      <div className="training-lesson-layout">
        <div className="training-lesson-media">
          <div ref={playerCard} className={`owner-video-player-card${expanded ? " is-expanded" : ""}`}>
            <TrainingCaptionTarget.Provider value={captionTarget}>
              <Player
                key={`${video.id}-${openKey}`}
                component={TrainingComposition}
                inputProps={{ video, regions: deck.regions, badge: deck.badge }}
                durationInFrames={durationInFrames}
                fps={TRAINING_FPS}
                compositionWidth={TRAINING_WIDTH}
                compositionHeight={STAGE_HEIGHT}
                controls
                autoPlay={false}
                clickToPlay
                initialFrame={0}
                alwaysShowControls
                overflowVisible
                allowFullscreen={false}
                className="training-player"
                renderCustomControls={() => (
                  <button
                    type="button"
                    className="training-screen-toggle"
                    aria-label={expanded ? "Exit fullscreen" : "Fullscreen video"}
                    title={expanded ? "Exit fullscreen" : "Fullscreen video"}
                    onClick={expanded ? closeFullscreen : openFullscreen}
                  >
                    {expanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                  </button>
                )}
                moveToBeginningWhenEnded
                acknowledgeRemotionLicense
                style={{ width: "100%" }}
              />
            </TrainingCaptionTarget.Provider>
            <div className="training-caption-slot" ref={setCaptionTarget} />
          </div>
          <div className="owner-video-controls">
            <span className="owner-video-caption-note">
              <Volume2 size={15} />
              {video.audioSrc ? captionNoteWithAudio : captionNoteWithoutAudio}
            </span>
          </div>
          <div className="owner-video-outcomes" aria-label={`${video.title} outcomes`}>
            {video.outcomes.map((outcome) => (
              <span key={outcome}>
                <CheckCircle2 size={14} /> {outcome}
              </span>
            ))}
          </div>
        </div>
        <TrainingLessonGuide
          key={`${video.id}-${openKey}`}
          video={video}
          stepsLabel={setupSummary}
          stepsTooltip={setupSummaryTooltip}
        />
      </div>
    </>
  );
}

type GuideTab = "steps" | "before" | "verify" | "troubleshoot" | "transcript";

/** The written half of a lesson: the same procedure the video narrates, laid
 * out to follow at the keyboard. Every tab is optional except the transcript,
 * so older lessons without structured guidance keep their existing content. */
export function TrainingLessonGuide({
  video,
  stepsLabel,
  stepsTooltip,
}: {
  video: TrainingVideoBase;
  stepsLabel: ReactNode;
  stepsTooltip: string;
}) {
  const hasSteps = Boolean(video.setupSteps?.length || video.paths?.length);
  const tabs: Array<{ id: GuideTab; label: ReactNode; tooltip: string }> = [
    ...(hasSteps ? [{ id: "steps" as const, label: stepsLabel, tooltip: stepsTooltip }] : []),
    ...(video.prerequisites?.length
      ? [{ id: "before" as const, label: "Before you begin", tooltip: "What you need in place before the first step" }]
      : []),
    ...(video.verify?.length
      ? [{ id: "verify" as const, label: "Check it worked", tooltip: "How to confirm the result end to end" }]
      : []),
    ...(video.troubleshooting?.length
      ? [{ id: "troubleshoot" as const, label: "Troubleshooting", tooltip: "Messages you may see and how to resolve them" }]
      : []),
    { id: "transcript", label: "Transcript", tooltip: "Show the full narration text for this walkthrough" },
  ];
  const [tab, setTab] = useState<GuideTab>(tabs[0].id);
  const [pathIndex, setPathIndex] = useState(0);
  const path = video.paths?.[pathIndex];

  return (
    <section className="training-lesson-guide" aria-label={`${video.title} written guide`}>
      <div className="training-guide-tabs" role="tablist" aria-label="Lesson guide sections">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`training-guide-tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls="training-guide-panel"
            data-tooltip={item.tooltip}
            className={tab === item.id ? "is-active" : undefined}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        className="training-guide-panel"
        id="training-guide-panel"
        role="tabpanel"
        aria-labelledby={`training-guide-tab-${tab}`}
      >
        {tab === "steps" ? (
          <>
            {video.setupSteps?.length ? (
              <ol>
                {video.setupSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            ) : null}
            {video.paths?.length ? (
              <div className="training-guide-paths">
                <div className="training-guide-path-picker" role="group" aria-label="Choose a path">
                  {video.paths.map((item, index) => (
                    <button
                      key={item.label}
                      type="button"
                      className={index === pathIndex ? "chip-button is-active" : "chip-button"}
                      aria-pressed={index === pathIndex}
                      data-tooltip={`Show the steps for ${item.label}`}
                      onClick={() => setPathIndex(index)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {path ? (
                  <ol aria-label={`${path.label} steps`}>
                    {path.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
        {tab === "before" ? (
          <ul>
            {video.prerequisites?.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        {tab === "verify" ? (
          <ul className="training-guide-checks">
            {video.verify?.map((item) => (
              <li key={item}>
                <CheckCircle2 size={14} /> <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {tab === "troubleshoot" ? (
          <dl className="training-guide-troubleshooting">
            {video.troubleshooting?.map((item) => (
              <div key={item.symptom}>
                <dt>{item.symptom}</dt>
                <dd>{item.fix}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {tab === "transcript" ? (
          <ol>
            {video.scenes.map((scene) => (
              <li key={scene.title}>
                <strong>{scene.title}.</strong> {scene.narration}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </section>
  );
}

/** Lessons in their curriculum order, split under track headings when the
 * deck defines tracks. A track keeps the position of its first lesson. */
export function groupByTrack<T extends { track?: string }>(videos: T[]): Array<{ track: string | null; videos: T[] }> {
  const groups: Array<{ track: string | null; videos: T[] }> = [];
  for (const video of videos) {
    const track = video.track ?? null;
    const group = groups.find((item) => item.track === track);
    if (group) group.videos.push(video);
    else groups.push({ track, videos: [video] });
  }
  return groups;
}

/** Library screen for the console documentation modals: header, guide PDF,
 * and the grid of video cards. */
function TrainingVideoGridLibrary({
  deck,
  docTitleId,
  title,
  description,
  headerLinks,
  onClose,
  onOpenVideo,
}: {
  deck: TrainingDeck;
  docTitleId: string;
  title: string;
  description: string;
  headerLinks?: ReactNode;
  onClose: () => void;
  onOpenVideo: (video: TrainingDeckVideo) => void;
}) {
  const tray = useRef<HTMLDivElement>(null);
  return (
    <>
      <div className="modal-head" onKeyDown={(event) => sendScrollKeysToTray(event, tray.current)}>
        <span className="modal-icon">
          <BookOpen size={22} />
        </span>
        <div>
          <h2 id={docTitleId}>{title}</h2>
          <p>{description}</p>
          {headerLinks}
        </div>
        <button
          className="icon-button"
          type="button"
          aria-label="Close documentation"
          data-tooltip="Close the documentation and return to the console"
          onClick={onClose}
        >
          <X size={17} />
        </button>
      </div>
      <CarvedTray ref={tray}>
        <GuidePdfDownload
          href={deck.pdf.href}
          title={deck.pdf.title}
          description={deck.pdf.description}
          tooltip={deck.pdf.tooltip}
        />
        <div className="owner-doc-grid owner-video-grid">
          {groupByTrack(deck.videos).map((group) => (
            <Fragment key={group.track ?? "untracked"}>
              {group.track ? <h3 className="training-track-heading">{group.track}</h3> : null}
              {group.videos.map((video) => {
                const Icon = deck.icons[video.icon];
                return (
                  <button
                    className="owner-doc-card owner-video-card"
                    type="button"
                    key={video.id}
                    data-lesson={video.id}
                    aria-label={`Watch ${video.title}`}
                    data-tooltip={`Play the ${video.title} walkthrough with narration, captions, and callouts`}
                    onClick={() => onOpenVideo(video)}
                  >
                    <Icon size={20} />
                    <span className="owner-video-card-copy">
                      <strong>{video.title}</strong>
                      <span>{video.description}</span>
                      <span className="owner-video-meta">
                        <FileVideo size={14} />
                        {formatDuration(getVideoDuration(video))} guided video
                      </span>
                    </span>
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>
      </CarvedTray>
      <div className="modal-foot">
        <ListChecks size={15} />
        <span>Walkthroughs use current platform screens, voiceover, synchronized captions, and UI callouts.</span>
      </div>
    </>
  );
}

/** Documentation modal used by the Admin and Platform Owner consoles: a
 * library grid that drills into the shared detail view. */
export function TrainingDocumentationModal({
  deck,
  docTitleId,
  videoTitleId,
  title,
  description,
  backTooltip,
  headerLinks,
  onClose,
}: {
  deck: TrainingDeck;
  docTitleId: string;
  videoTitleId: string;
  title: string;
  description: string;
  backTooltip: string;
  headerLinks?: ReactNode;
  onClose: () => void;
}) {
  const [selectedVideo, setSelectedVideo] = useState<TrainingDeckVideo | null>(null);
  const [openKey, setOpenKey] = useState(0);
  const dialogRef = useRef<HTMLElement>(null);
  const openedFrom = useRef<string | null>(null);
  useLessonFocus(dialogRef, true, onClose);

  const openVideo = useCallback((video: TrainingDeckVideo) => {
    openedFrom.current = video.id;
    setOpenKey((key) => key + 1);
    setSelectedVideo(video);
  }, []);

  // The list and the lesson replace each other, and the button just pressed
  // goes with them. Focus moves to Back, and from there to the same lesson.
  useEffect(() => {
    if (!openedFrom.current) return;
    const target = selectedVideo ? "button" : `[data-lesson="${CSS.escape(openedFrom.current)}"]`;
    dialogRef.current?.querySelector<HTMLElement>(target)?.focus();
  }, [selectedVideo]);

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className={`modal owner-doc-modal${selectedVideo ? " owner-video-modal" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={selectedVideo ? videoTitleId : docTitleId}
        onClick={(event) => event.stopPropagation()}
      >
        {selectedVideo ? (
          <TrainingVideoDetail
            video={selectedVideo}
            deck={deck}
            openKey={openKey}
            titleId={videoTitleId}
            heading={`${selectedVideo.title} video`}
            subtitleRest="walkthrough on current platform screens with narration and callouts."
            captionNoteWithAudio="Voiceover, captions, and highlights use the same timeline."
            captionNoteWithoutAudio="Captions and highlights use the same timeline."
            setupSummary="Step by step"
            setupSummaryTooltip="Show the step-by-step setup instructions for this topic"
            headStart={
              <button
                className="icon-button"
                type="button"
                aria-label="Back to documentation videos"
                data-tooltip={backTooltip}
                onClick={() => setSelectedVideo(null)}
              >
                <ChevronLeft size={18} />
              </button>
            }
            headEnd={
              <button
                className="icon-button"
                type="button"
                aria-label="Close documentation"
                data-tooltip="Close this video and return to the console"
                onClick={onClose}
              >
                <X size={17} />
              </button>
            }
          />
        ) : (
          <TrainingVideoGridLibrary
            deck={deck}
            docTitleId={docTitleId}
            title={title}
            description={description}
            headerLinks={headerLinks}
            onClose={onClose}
            onOpenVideo={openVideo}
          />
        )}
      </section>
    </div>
  );
}

/** Drawer playlist used by the user Help surface: a row list that opens the
 * shared detail view in a body-level modal. */
export function TrainingGuidePlaylist({
  deck,
  brandName,
  introTagline,
}: {
  deck: TrainingDeck;
  brandName?: string | null;
  introTagline: string;
}) {
  const [selectedVideo, setSelectedVideo] = useState<TrainingDeckVideo | null>(null);
  const [openKey, setOpenKey] = useState(0);
  const guideBrand = brandName?.trim() || "Aperture Chat";
  const dialogRef = useRef<HTMLElement>(null);
  useLessonFocus(dialogRef, selectedVideo !== null, () => setSelectedVideo(null));

  const openVideo = useCallback((video: TrainingDeckVideo) => {
    setOpenKey((key) => key + 1);
    setSelectedVideo(video);
  }, []);

  const totalSeconds = deck.videos.reduce((total, video) => total + getVideoDuration(video), 0);

  return (
    <>
      <div className="drawer-list user-guide-list">
        <div className="drawer-card user-guide-intro">
          <strong>Learn {guideBrand}</strong>
          <span>
            {deck.videos.length} guided walkthroughs · {formatDuration(totalSeconds)} total. {introTagline}
          </span>
        </div>
        <GuidePdfDownload
          href={deck.pdf.href}
          title={deck.pdf.title}
          description={deck.pdf.description}
          tooltip={deck.pdf.tooltip}
        />
        {groupByTrack(deck.videos).map((group) => (
          <Fragment key={group.track ?? "untracked"}>
            {group.track ? <h3 className="training-track-heading">{group.track}</h3> : null}
            {group.videos.map((video) => {
              const Icon = deck.icons[video.icon];
              return (
                <button
                  className="drawer-row user-guide-row"
                  type="button"
                  key={video.id}
                  data-tooltip={`Play the ${video.title} walkthrough with captions and highlights`}
                  onClick={() => openVideo(video)}
                >
                  <Icon size={16} />
                  <span>
                    <strong>{video.title}</strong>
                    <small>{video.description}</small>
                  </span>
                  <span className="user-guide-duration">
                    <FileVideo size={13} />
                    {formatDuration(getVideoDuration(video))}
                  </span>
                </button>
              );
            })}
          </Fragment>
        ))}
      </div>
      {selectedVideo &&
        /* Portal to the body: the utility drawer animates with a transform,
         * which would otherwise trap this fixed backdrop inside the drawer. */
        createPortal(
          <div className="modal-backdrop" role="presentation" onClick={() => setSelectedVideo(null)}>
            <section
              ref={dialogRef}
              tabIndex={-1}
              className="modal owner-doc-modal owner-video-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="user-guide-video-title"
              onClick={(event) => event.stopPropagation()}
            >
              <TrainingVideoDetail
                video={selectedVideo}
                deck={deck}
                openKey={openKey}
                titleId="user-guide-video-title"
                heading={selectedVideo.title}
                subtitleRest="walkthrough on real platform screens with callouts and captions."
                captionNoteWithAudio="Voiceover, captions, and highlights share the same timeline."
                captionNoteWithoutAudio="Captions and highlights share the same timeline; the transcript below has the full narration."
                setupSummary={
                  <>
                    <ListChecks size={14} /> Step by step
                  </>
                }
                setupSummaryTooltip="Show the step-by-step instructions for this topic"
                headStart={
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="Close the user guide video"
                    data-tooltip="Close this walkthrough and return to your workspace"
                    onClick={() => setSelectedVideo(null)}
                  >
                    <X size={17} />
                  </button>
                }
              />
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
