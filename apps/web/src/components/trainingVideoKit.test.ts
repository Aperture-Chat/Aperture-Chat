import { createElement } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ADMIN_FOCUS_REGIONS, ADMIN_TRAINING_VIDEOS } from "./trainingDecks/admin";
import { OWNER_FOCUS_REGIONS } from "./trainingDecks/owner";
import { USER_FOCUS_REGIONS } from "./trainingDecks/user";
import { activeCardStep, trainingCamera, TrainingCaptionTarget, TrainingComposition, TRAINING_HEIGHT, TRAINING_WIDTH, type FocusRegion, type TrainingVideoBase } from "./trainingVideoKit";

const playback = vi.hoisted(() => ({ frame: 30 }));
vi.mock("remotion", async (importOriginal) => {
  const original = await importOriginal<typeof import("remotion")>();
  const { createElement } = await import("react");
  return {
    ...original,
    useCurrentFrame: () => playback.frame,
    useVideoConfig: () => ({ fps: 30 }),
    AbsoluteFill: ({ children, ...props }: import("react").HTMLAttributes<HTMLDivElement>) => createElement("div", props, children),
    Img: ({ pauseWhenLoading, ...props }: import("remotion").ImgProps) => createElement("img", { ...props, "data-wait": pauseWhenLoading }),
    Audio: () => null,
    staticFile: (file: string) => file,
  };
});

describe("recorded image fit", () => {
  const video: TrainingVideoBase = {
    id: "fit-regression", title: "Image fit", description: "", outcomes: [],
    scenes: [
      { title: "Portrait", caption: "", narration: "", durationSeconds: 2, focus: "portrait" },
      { title: "Desktop", caption: "", narration: "", durationSeconds: 2, focus: "desktop" },
    ],
  };

  it("aligns normalized phone focus to the centered contained image without stretching or double scaling", () => {
    playback.frame = 30;
    // A 390 × 844 CSS viewport captured at 2x produces a 780 × 1688 image.
    // Its menu occupies x=20,y=242,w=350,h=359 in the source viewport.
    const scale = TRAINING_HEIGHT / 844;
    const imageLeft = (TRAINING_WIDTH - 390 * scale) / 2;
    const rect = { x: imageLeft + 20 * scale, y: 242 * scale, w: 350 * scale, h: 359 * scale };
    const regions: Record<string, FocusRegion> = {
      portrait: { frame: "phone.png", rect, fit: "contain" },
      desktop: { frame: "desktop.png", rect: { x: 300, y: 300, w: 300, h: 100 } },
    };
    const { container } = render(createElement(TrainingComposition, { video, regions, badge: "Guide" }));
    const image = container.querySelector<HTMLImageElement>(".training-recorded-image")!;
    expect(image.style.objectFit).toBe("contain");
    expect(image.style.objectPosition).toBe("center");
    expect(image.style.transform).toBe("scale(1)");
    const highlight = container.querySelector<HTMLDivElement>(".training-highlight")!;
    const left = Number.parseFloat(highlight.style.left);
    const top = Number.parseFloat(highlight.style.top);
    const width = Number.parseFloat(highlight.style.width);
    const height = Number.parseFloat(highlight.style.height);
    expect(imageLeft).toBeCloseTo(394.95853, 5);
    expect((left - imageLeft) / scale).toBeCloseTo(20, 5);
    expect(top / scale).toBeCloseTo(242, 5);
    expect(width / scale).toBeCloseTo(350, 5);
    expect(height / scale).toBeCloseTo(359, 5);
    expect(left + width).toBeLessThan(imageLeft + 390 * scale);
    expect(USER_FOCUS_REGIONS.mobileNavigation.fit).toBe("contain");
    expect(USER_FOCUS_REGIONS.mobileInstall.fit).toBe("contain");
  });

  it("includes both speakers when the learner follows the line between avatars", () => {
    const overview = USER_FOCUS_REGIONS.chatEdited.rect;
    const pencil = USER_FOCUS_REGIONS.chatPencil.rect;
    expect(overview.y).toBeLessThan(pencil.y);
    expect(overview.y + overview.h).toBeGreaterThan(pencil.y + pencil.h);
  });

  it("keeps the whole focus in the picture and clear of the caption throughout the zoom", () => {
    for (const regions of [USER_FOCUS_REGIONS, ADMIN_FOCUS_REGIONS, OWNER_FOCUS_REGIONS]) {
      for (const { rect } of Object.values(regions)) {
        for (const seconds of [0, 1.15, 2.5]) {
          const { scale, x, y } = trainingCamera(rect, seconds);
          expect(x + rect.x * scale).toBeGreaterThanOrEqual(-0.01);
          expect(y + rect.y * scale).toBeGreaterThanOrEqual(-0.01);
          expect(x + (rect.x + rect.w) * scale).toBeLessThanOrEqual(TRAINING_WIDTH + 0.01);
          expect(y + (rect.y + rect.h) * scale).toBeLessThanOrEqual(707.01);
        }
      }
    }
  });
});

describe("instruction cards", () => {
  const video: TrainingVideoBase = {
    id: "card-regression", title: "Cards", description: "", outcomes: [],
    scenes: [
      { title: "Copy the redirect URI", caption: "", narration: "", durationSeconds: 4, focus: "panel" },
      {
        title: "Register the app", caption: "Steps in the identity provider", narration: "", durationSeconds: 10,
        card: {
          where: "Okta Admin Console",
          steps: ["Open Applications.", "Choose Create App Integration.", "Paste the sign-in redirect URI."],
          values: [{ label: "Redirect URI", value: "https://chat.example.com/api/auth/sso/callback" }],
        },
      },
    ],
  };
  const regions: Record<string, FocusRegion> = { panel: { frame: "panel.png", rect: { x: 300, y: 300, w: 300, h: 100 } } };

  it("draws the card instead of a capture highlight and labels where the steps happen", () => {
    playback.frame = 30 * 10;
    const { container } = render(createElement(TrainingComposition, { video, regions, badge: "Owner guide" }));
    const card = container.querySelector(".training-step-card")!;
    expect(card.textContent).toContain("Do this in");
    expect(card.textContent).toContain("Okta Admin Console");
    expect(card.querySelector("dd")?.textContent).toBe("https://chat.example.com/api/auth/sso/callback");
    expect(container.querySelector(".training-highlight")).toBeNull();
    expect(container.querySelector(".training-title-card")?.textContent ?? "").not.toContain("Register the app");
  });

  it("walks the active step through the list as the scene plays", () => {
    const steps = video.scenes[1].card!.steps;
    expect(activeCardStep(steps, 0, 10)).toBe(0);
    expect(activeCardStep(steps, 5, 10)).toBe(1);
    expect(activeCardStep(steps, 9.9, 10)).toBe(2);
  });
});

describe("measured console targets", () => {
  it("keeps every close-up policy outline inside the readable console viewport", () => {
    const ownerRegions = [
      OWNER_FOCUS_REGIONS.policyCollapsed,
      OWNER_FOCUS_REGIONS.policyFloor,
      OWNER_FOCUS_REGIONS.policyToggles,
      OWNER_FOCUS_REGIONS.budgetControls,
    ];
    const adminRegions = [
      ADMIN_FOCUS_REGIONS.policyCollapsed,
      ADMIN_FOCUS_REGIONS.policyServiceAvailability,
      ADMIN_FOCUS_REGIONS.policyDefaults,
      ADMIN_FOCUS_REGIONS.policyMemory,
      ADMIN_FOCUS_REGIONS.policyCounts,
    ];

    for (const { rect, zoom } of ownerRegions) {
      expect(zoom).toBeUndefined();
      expect(rect.x).toBeGreaterThanOrEqual(260);
      expect(rect.x + rect.w).toBeLessThanOrEqual(TRAINING_WIDTH);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.h).toBeLessThanOrEqual(TRAINING_HEIGHT);
      expect(rect.w).toBeLessThanOrEqual(900);
      expect(rect.h).toBeLessThanOrEqual(600);
    }

    // Shared connector controls use the full unzoomed capture; the visible
    // part of a tall scrolled panel must remain inside the composition.
    const connectors = OWNER_FOCUS_REGIONS.sharedConnectors;
    expect(connectors.zoom).toBeUndefined();
    expect(connectors.rect.x).toBeGreaterThanOrEqual(0);
    expect(connectors.rect.y).toBeGreaterThanOrEqual(0);
    expect(connectors.rect.x + connectors.rect.w).toBeLessThanOrEqual(TRAINING_WIDTH);
    expect(connectors.rect.y + connectors.rect.h).toBeLessThanOrEqual(TRAINING_HEIGHT);

    for (const { rect, zoom } of adminRegions) {
      expect(zoom).toBeUndefined();
      expect(rect.x).toBeGreaterThanOrEqual(260);
      expect(rect.x + rect.w).toBeLessThanOrEqual(TRAINING_WIDTH);
      // Expanded policy controls have their own scrolled capture. Its top
      // need not retain the console header, but every outline must stay in
      // the actual composition instead of extending below a stale crop.
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.h).toBeLessThanOrEqual(TRAINING_HEIGHT);
      expect(rect.w).toBeLessThanOrEqual(900);
      expect(rect.h).toBeLessThanOrEqual(600);
    }
  });

  it("keeps the hidden service-operator role out of every admin video surface", () => {
    expect(JSON.stringify(ADMIN_TRAINING_VIDEOS)).not.toMatch(/platform[- ]owner|owner[- ]only|owner ceiling|owner boundary/i);
  });

});

describe("walkthrough playback", () => {
  const regions = {
    top: { frame: "start.png", rect: { x: 50, y: 30, w: 140, h: 40 } },
    bottom: { frame: "start.png", rect: { x: 940, y: 720, w: 120, h: 36 } },
  };
  const video = {
    id: "switch", title: "Switch", description: "", outcomes: [],
    scenes: ["top", "bottom"].map((focus) => ({ title: focus, focus, durationSeconds: 4, caption: "Choose this control.", narration: "" })),
  };
  it("keeps zoom and pan in sync even on the first and last controls on screen", () => {
    for (const { rect } of Object.values(regions)) {
      const path = Array.from({ length: 91 }, (_, f) => trainingCamera(rect, f / 30));
      const first = path[0];
      const last = path[90];
      for (const [i, point] of path.entries()) {
        const progress = (point.scale - first.scale) / (last.scale - first.scale);
        expect(point.x).toBeCloseTo(first.x + progress * (last.x - first.x), 6);
        expect(point.y).toBeCloseTo(first.y + progress * (last.y - first.y), 6);
        if (i) {
          expect(point.scale).toBeGreaterThanOrEqual(path[i - 1].scale);
          expect(point.scale - path[i - 1].scale).toBeLessThan(0.03);
        }
      }
    }
  });

  it("eases back to the overview before the next scene instead of snapping at the cut", () => {
    playback.frame = 119;
    const { container, rerender } = render(createElement(TrainingComposition, { video, regions, badge: "Guide" }));
    const shot = () => container.querySelector<HTMLElement>(".training-recorded-frame")!.style.transform;
    const end = shot();
    playback.frame = 120;
    rerender(createElement(TrainingComposition, { video, regions, badge: "Guide" }));
    expect(shot()).toBe(end);
  });

  it("centers a small control, preserves context around a panel and clamps to the edges", () => {
    const centered = trainingCamera({ x: 500, y: 320, w: 100, h: 60 }, 3);
    expect(centered.scale).toBe(1.65);
    expect(centered.x + 550 * centered.scale).toBeCloseTo(1185 / 2);
    expect(centered.y + 350 * centered.scale).toBeCloseTo(707 / 2);
    expect(trainingCamera({ x: 0, y: 0, w: 1000, h: 100 }, 3).scale).toBeCloseTo(1185 / 1096);
    expect(trainingCamera({ x: 0, y: 0, w: 100, h: 600 }, 3).scale).toBeCloseTo(707 / 688);
    expect(trainingCamera(regions.top.rect, 3)).toEqual({ x: 0, y: 0, scale: 1.65 });
  });

  it("renders one synchronized, unscaled caption in the player when the picture is shrunk", () => {
    const outside = document.createElement("div");
    const content = () => createElement(TrainingCaptionTarget.Provider, { value: outside },
      createElement(TrainingComposition, { video, regions, badge: "Guide" }));
    playback.frame = 0;
    const { container, rerender } = render(content());
    expect(container.querySelector(".training-caption")).toBeNull();
    expect(outside.querySelector("strong")).toHaveTextContent("top");
    playback.frame = 120;
    rerender(content());
    expect(outside.querySelector("strong")).toHaveTextContent("bottom");
    expect(outside.querySelectorAll(".training-caption")).toHaveLength(1);
  });

  it("resets the view at a cut, preloads the next image and serves versioned media", () => {
    playback.frame = 15;
    const { container, rerender } = render(createElement(TrainingComposition, { video, regions, badge: "Guide" }));
    const shot = () => container.querySelector<HTMLElement>(".training-recorded-frame")!.style.transform;
    const first = shot();
    expect(container.querySelector(".training-step-heading span")).toHaveTextContent("1 / 2");
    expect(document.querySelector('link[as="image"]')?.getAttribute("href")).toMatch(/^start.png\?v=/);
    expect(container.querySelector("img")?.getAttribute("src")).toMatch(/^start.png\?v=/);
    playback.frame = 120;
    rerender(createElement(TrainingComposition, { video, regions, badge: "Guide" }));
    expect(shot()).toBe(first);
    expect(container.querySelector(".training-step-heading span")).toHaveTextContent("2 / 2");
    playback.frame = 180;
    rerender(createElement(TrainingComposition, { video, regions, badge: "Guide" }));
    expect(shot()).not.toBe(first);
  });

  it.each([[0, 50], [120, 940]])("points only at the named control from frame %i", (frame, left) => {
    playback.frame = frame;
    const { container } = render(createElement(TrainingComposition, { video, regions, badge: "Guide" }));
    const highlight = container.querySelector<HTMLElement>(".training-highlight")!;
    expect(highlight.style.left).toBe(left + "px");
    expect(container.querySelector("img")?.getAttribute("data-wait")).toBe("true");
    expect(highlight.style.opacity).not.toBe("0");
    expect(container.querySelectorAll(".training-caption")).toHaveLength(1);
    expect(container.querySelectorAll(".training-title-card")).toHaveLength(0);
  });
});
