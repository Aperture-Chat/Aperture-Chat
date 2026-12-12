import { FileDown } from "lucide-react";
import { createContext, useContext, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  AbsoluteFill,
  Audio,
  Img,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { saveCompleteGuidePdf } from "../lib/guidePdfDownload";

export const TRAINING_FPS = 30;
export const TRAINING_WIDTH = 1185;
export const TRAINING_HEIGHT = 855;

export type FocusRect = { x: number; y: number; w: number; h: number };

export type FocusRegion = {
  frame: string;
  /** Composition pixels, including centered letterboxing when fit is contain.
   * Capture importers normalize source-viewport bounds before storing them. */
  rect: FocusRect;
  zoom?: number;
  /** Desktop captures retain their historical fill behavior by default. */
  fit?: "fill" | "contain";
};

/* Steps the learner performs in another system, such as registering an app in
 * an identity provider's console. These render as a labeled instruction card,
 * never as a screenshot: the library only shows captures of this product, so
 * another vendor's console is described, not imitated. */
export type TrainingStepCard = {
  /** Header label; defaults to "Do this in" for steps in another system. A
   * checklist card uses a label such as "Before you begin". */
  label?: string;
  /** Where the steps happen, e.g. "Microsoft Entra admin center". */
  where: string;
  steps: string[];
  /** Values carried between the two systems, shown in a monospace panel. */
  values?: Array<{ label: string; value: string }>;
};

export type TrainingScene = {
  title: string;
  caption: string;
  narration: string;
  durationSeconds: number;
  /** Measured region of a real capture. Only instruction-card scenes omit it. */
  focus?: string;
  card?: TrainingStepCard;
};

/** One complete route through a lesson's task, such as one identity provider. */
export type TrainingPath = { label: string; steps: string[] };
/** A real symptom or on-screen message and what resolves it. */
export type TrainingTroubleshoot = { symptom: string; fix: string };

export type TrainingVideoBase = {
  id: string;
  title: string;
  description: string;
  audioSrc?: string;
  scenes: TrainingScene[];
  outcomes: string[];
  setupSteps?: string[];
  /** Curriculum heading the library groups this lesson under. */
  track?: string;
  /** Role, access, outside accounts, and values needed before step one. */
  prerequisites?: string[];
  /** Alternative routes through the same task, each complete start to finish. */
  paths?: TrainingPath[];
  /** Observable results that prove the task worked end to end. */
  verify?: string[];
  troubleshooting?: TrainingTroubleshoot[];
};

export type TimedScene = TrainingScene & { startSeconds: number; endSeconds: number };

const CAPTION_HEIGHT = 148;
export const STAGE_HEIGHT = TRAINING_HEIGHT - CAPTION_HEIGHT;
const OVERVIEW = STAGE_HEIGHT / TRAINING_HEIGHT;

/** The image and its target move as one. Keep the full region in view at
 * every scale, including portrait captures with centered letterboxing. */
function cameraAxis(center: number, size: number, viewport: number, scale: number) {
  const spare = viewport - size * scale;
  if (spare >= 0) return spare / 2;
  return Math.max(spare, Math.min(0, viewport / 2 - center * scale));
}

// Plan the two camera positions once. Clamping the pan on every frame
// changes its speed abruptly when an edge of the picture reaches the stage.
export function trainingCamera(rect: FocusRect, seconds: number, duration = Infinity) {
  const closeUp = Math.max(OVERVIEW, Math.min(1.65, TRAINING_WIDTH / (rect.w + 96), STAGE_HEIGHT / (rect.h + 88)));
  const x = cameraAxis(rect.x + rect.w / 2, TRAINING_WIDTH, TRAINING_WIDTH, closeUp);
  const y = cameraAxis(rect.y + rect.h / 2, TRAINING_HEIGHT, STAGE_HEIGHT, closeUp);

  // Hold the overview briefly, ease in, then settle back before the cut.
  const enter = (seconds - 0.5) / 1.8;
  const leave = (duration - seconds - 0.1) / 1.6;
  const phase = Math.max(0, Math.min(1, enter, leave));
  const progress = (1 - Math.cos(Math.PI * phase)) / 2;
  const left = TRAINING_WIDTH * (1 - OVERVIEW) / 2;
  return {
    scale: OVERVIEW + (closeUp - OVERVIEW) * progress,
    x: left + (x - left) * progress,
    y: y * progress,
  };
}

// Stable media names are cached for an hour. Change the revision with each
// training publication so old audio cannot play against new scene timings.
function trainingMedia(file: string) {
  return staticFile(file) + "?v=20261211b";
}

function RecordedStep({ region, seconds, duration }: { region: FocusRegion; seconds: number; duration: number }) {
  const { rect } = region;
  const { x, y, scale } = trainingCamera(rect, seconds, duration);
  return (
    <div className="training-stage" style={{ height: STAGE_HEIGHT }}>
      <div
        className="training-recorded-frame"
        style={{
          width: TRAINING_WIDTH, height: TRAINING_HEIGHT,
          transformOrigin: "top left", transform: `translate(${x}px, ${y}px) scale(${scale})`,
        }}
      >
        <Img
          key={region.frame}
          pauseWhenLoading
          className="training-recorded-image"
          src={trainingMedia(region.frame)}
          style={{
            objectFit: region.fit ?? "fill", objectPosition: "center",
            transform: `scale(${region.zoom ?? 1})`, transformOrigin: "top left",
          }}
          alt=""
        />
        <div
          className="training-highlight"
          style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
        />
      </div>
    </div>
  );
}

// Let the interactive player lay out text in CSS pixels outside the scaled
// picture. A standalone frame still includes its own caption for exports.
export const TrainingCaptionTarget = createContext<HTMLElement | null>(null);

export function TrainingComposition({
  video, regions, badge,
}: {
  video: TrainingVideoBase;
  regions: Record<string, FocusRegion>;
  badge: string;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeline = getSceneTimeline(video);
  const scene = getActiveScene(timeline, frame / fps);
  const index = timeline.indexOf(scene);
  const seconds = frame / fps - scene.startSeconds;
  const region = sceneRegion(scene, regions);
  const next = timeline[index + 1];
  const upcoming = next && sceneRegion(next, regions);
  const target = useContext(TrainingCaptionTarget);
  const caption = (
    <div className="training-caption" style={target ? undefined : { height: CAPTION_HEIGHT }}>
      <div className="training-step-heading">
        <span>{index + 1} / {timeline.length}</span>
        <strong>{scene.title}</strong>
        <small>{badge}</small>
      </div>
      <p>{scene.caption}</p>
    </div>
  );
  return (
    <AbsoluteFill className="owner-training-composition">
      {video.audioSrc && <Audio src={trainingMedia(video.audioSrc)} pauseWhenBuffering />}
      {upcoming && <link rel="preload" as="image" href={trainingMedia(upcoming.frame)} />}
      {region && <RecordedStep region={region} seconds={seconds} duration={scene.durationSeconds} />}
      {scene.card && <TrainingStepCardView scene={scene} card={scene.card} seconds={seconds} />}
      {target ? createPortal(caption, target) : caption}
    </AbsoluteFill>
  );
}

/** The measured capture a scene shows, or null for an instruction card. */
export function sceneRegion(scene: TrainingScene, regions: Record<string, FocusRegion>): FocusRegion | null {
  if (scene.card) return null;
  const region = scene.focus ? regions[scene.focus] : undefined;
  if (!region) throw new Error(`Training scene "${scene.title}" has no measured focus region.`);
  return region;
}

/** Index of the step being narrated: steps share the scene in proportion to
 * their length, and the last one holds through the closing beat. */
export function activeCardStep(steps: string[], localSeconds: number, durationSeconds: number): number {
  const weights = steps.map((step) => Math.max(step.length, 24));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const progress = Math.min(1, Math.max(0, localSeconds / Math.max(1, durationSeconds * 0.94)));
  let cursor = 0;
  for (let index = 0; index < steps.length; index += 1) {
    cursor += weights[index] / total;
    if (progress < cursor) return index;
  }
  return steps.length - 1;
}

function TrainingStepCardView({ scene, card, seconds }: { scene: TimedScene; card: TrainingStepCard; seconds: number }) {
  const active = activeCardStep(card.steps, seconds, scene.durationSeconds);
  return (
    <div className="training-step-card-layer" style={{ height: STAGE_HEIGHT }}>
      <section
        className="training-step-card"
        aria-label={`${scene.title}: ${card.label ?? "Do this in"} ${card.where}`}
      >
        <header>
          <span className="training-step-card-where">{card.label ?? "Do this in"}</span>
          <strong>{card.where}</strong>
        </header>
        <h3>{scene.title}</h3>
        <ol>
          {card.steps.map((step, index) => (
            <li
              key={step}
              className={index < active ? "is-done" : index === active ? "is-active" : undefined}
            >
              <span className="training-step-number">{index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        {card.values?.length ? (
          <dl className="training-step-values">
            {card.values.map((value) => (
              <div key={value.label}>
                <dt>{value.label}</dt>
                <dd>{value.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </section>
    </div>
  );
}

export function getSceneTimeline(video: TrainingVideoBase): TimedScene[] {
  let cursor = 0;
  return video.scenes.map((scene) => {
    const startSeconds = cursor;
    cursor += scene.durationSeconds;
    return { ...scene, startSeconds, endSeconds: cursor };
  });
}

export function getActiveScene(timeline: TimedScene[], currentSeconds: number): TimedScene {
  return (
    timeline.find((scene) => currentSeconds >= scene.startSeconds && currentSeconds < scene.endSeconds) ??
    timeline[timeline.length - 1]
  );
}

export function getVideoDuration(video: TrainingVideoBase): number {
  return video.scenes.reduce((total, scene) => total + scene.durationSeconds, 0);
}

export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

type GuidePdfState = "ready" | "downloading" | "failed";

const GUIDE_PDF_BADGE: Record<GuidePdfState, string> = {
  ready: "PDF",
  downloading: "Downloading…",
  failed: "Try again",
};
const GUIDE_PDF_FAILED = "That download did not finish, so nothing was saved. Click to try again.";

/* Download row for the role guides generated by scripts/guide-pdfs/generate.cjs
 * into public/docs. Shared by the Help drawer and both console documentation
 * modals so the three surfaces stay consistent. */
export function GuidePdfDownload({
  href,
  title,
  description,
  tooltip,
}: {
  href: string;
  title: string;
  description: string;
  tooltip: string;
}) {
  const url = staticFile(href);
  const [state, setState] = useState<GuidePdfState>("ready");

  function saveWhenComplete(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (state === "downloading") return;
    setState("downloading");
    saveCompleteGuidePdf(url).then(
      () => setState("ready"),
      () => setState("failed"),
    );
  }

  return (
    <a
      className="guide-pdf-download"
      href={url}
      download
      data-tooltip={tooltip}
      aria-busy={state === "downloading"}
      onClick={saveWhenComplete}
    >
      <span className="guide-pdf-icon">
        <FileDown size={17} />
      </span>
      <span className="guide-pdf-copy">
        <strong>{title}</strong>
        <span>{state === "failed" ? GUIDE_PDF_FAILED : description}</span>
      </span>
      <span className="guide-pdf-badge" aria-live="polite">
        {GUIDE_PDF_BADGE[state]}
      </span>
    </a>
  );
}
