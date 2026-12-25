import type { SVGProps } from "react";
import { normalizePresetId } from "@/lib/persona";

export const PERSONA_ART: Record<string, string> = {
  home: "/personas/home.jpg",
  beauty: "/personas/beauty.jpg",
  auto: "/personas/auto.jpg",
  resign: "/personas/resign.jpg",
  "career-daily": "/personas/career-daily.jpg",
  "life-journal": "/personas/life-journal.jpg",
};

export function personaArtFor(presetId?: string | null): string {
  if (!presetId) return "/app-icon-96.png";
  const key = normalizePresetId(presetId);
  return PERSONA_ART[key] ?? "/app-icon-96.png";
}

export function PersonaStamp({
  presetId,
  size = "md",
  tape = false,
  className = "",
}: {
  presetId?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  tape?: boolean;
  className?: string;
}) {
  const box =
    size === "xs"
      ? "size-6 rounded-full"
      : size === "sm"
        ? "size-9 rounded-xl"
        : size === "lg"
          ? "size-16 rounded-2xl"
          : "size-12 rounded-2xl";
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center border border-[var(--line-strong)] bg-[#fffaf4] p-0.5 shadow-[0_2px_0_rgba(106,76,58,0.1)] ${box} ${className}`}
      aria-hidden
    >
      {tape ? (
        <span className="pointer-events-none absolute -top-1.5 left-1/2 h-2.5 w-7 -translate-x-1/2 -rotate-3 rounded-[2px] border border-[#5f8164]/25 bg-[#bfd6b5]/70" />
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={personaArtFor(presetId)}
        alt=""
        decoding="async"
        className="size-full rounded-[inherit] object-cover"
      />
    </span>
  );
}

/** Hand-drawn espresso-ink & watercolor wash spot illustration: notebook + coral pen. */
export function AssistantSpotArt(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 136 96" fill="none" aria-hidden {...props}>
      {/* Soft gouache background wash */}
      <ellipse cx="66" cy="54" rx="48" ry="30" fill="#E1EBD8" fillOpacity="0.6" />
      <ellipse cx="86" cy="44" rx="28" ry="20" fill="#F7E5B7" fillOpacity="0.45" />
      {/* Tilted washi tape */}
      <rect
        x="48"
        y="14"
        width="28"
        height="8"
        rx="2"
        transform="rotate(-5 48 14)"
        fill="#A9C4A0"
        fillOpacity="0.65"
        stroke="#4A362D"
        strokeWidth="1.1"
        strokeDasharray="2 1.5"
      />
      {/* Open pocket sketchbook */}
      <path
        d="M28 26C40 24 54 25 65 29V74C54 70 40 69 28 71V26Z"
        fill="#FFFDF9"
        stroke="#4A362D"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M102 26C90 24 76 25 65 29V74C76 70 90 69 102 71V26Z"
        fill="#FFF9F1"
        stroke="#4A362D"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Coral cover edge + ribbon */}
      <path
        d="M26 29V73C39 71 53 72 65 76C77 72 91 71 104 73V29"
        stroke="#5F8164"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M65 74V85L68.5 82L72 85V73.5"
        fill="#5F8164"
        stroke="#4A362D"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Hand-drawn ruled lines on left & right pages */}
      <path
        d="M35 37H57M35 45H55M35 53H58M35 61H50"
        stroke="#B59F90"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M73 38H94M73 46H92M73 54H88"
        stroke="#5F8164"
        strokeOpacity="0.65"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Coral fountain pen resting diagonally */}
      <g transform="rotate(-28 88 52)">
        <rect
          x="70"
          y="48"
          width="42"
          height="8"
          rx="4"
          fill="#6E9373"
          stroke="#4A362D"
          strokeWidth="1.4"
        />
        <path
          d="M70 49L60 52L70 55V49Z"
          fill="#F4D599"
          stroke="#4A362D"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M60 52L64 52" stroke="#4A362D" strokeWidth="1.3" strokeLinecap="round" />
        <line x1="98" y1="48" x2="98" y2="56" stroke="#F6DFB3" strokeWidth="2" />
      </g>
      {/* Four-point gold sparkles */}
      <path
        d="M111 20L113 25L118 27L113 29L111 34L109 29L104 27L109 25L111 20Z"
        fill="#E6B44C"
        stroke="#4A362D"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M21 38L22.2 41L25.2 42.2L22.2 43.4L21 46.4L19.8 43.4L16.8 42.2L19.8 41L21 38Z"
        fill="#E6B44C"
      />
    </svg>
  );
}

/** Hand-drawn espresso-ink & watercolor wash spot illustration: instant photo + brush. */
export function CoverCanvasSpotArt(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 136 96" fill="none" aria-hidden {...props}>
      <ellipse cx="68" cy="54" rx="46" ry="29" fill="#E6EFE2" fillOpacity="0.65" />
      <ellipse cx="52" cy="48" rx="28" ry="22" fill="#E1EBD8" fillOpacity="0.5" />
      {/* Tilted polaroid frame */}
      <g transform="rotate(-4 64 50)">
        <rect
          x="38"
          y="18"
          width="52"
          height="62"
          rx="4"
          fill="#FFFDF9"
          stroke="#4A362D"
          strokeWidth="1.5"
        />
        <rect
          x="44"
          y="24"
          width="40"
          height="40"
          rx="2"
          fill="#F7EFE2"
          stroke="#4A362D"
          strokeWidth="1.2"
        />
        {/* Sun + little leafy plant inside frame */}
        <circle cx="55" cy="34" r="5" fill="#F3C969" fillOpacity="0.8" />
        <path
          d="M65 63V48M65 54C60 53 57 49 58 45C62 45 65 49 65 54ZM65 51C70 50 73 46 72 42C68 42 65 46 65 51Z"
          stroke="#4E7A5B"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M58 45C62 45 65 49 65 54C60 53 57 49 58 45Z"
          fill="#9DC4A2"
          fillOpacity="0.7"
        />
        <path
          d="M72 42C68 42 65 46 65 51C70 50 73 46 72 42Z"
          fill="#9DC4A2"
          fillOpacity="0.7"
        />
        {/* Washi tape */}
        <rect
          x="53"
          y="13"
          width="22"
          height="7"
          rx="1.5"
          transform="rotate(4 53 13)"
          fill="#5F8164"
          fillOpacity="0.65"
        />
      </g>
      {/* Paintbrush */}
      <g transform="rotate(24 98 54)">
        <rect
          x="95"
          y="30"
          width="5"
          height="36"
          rx="2.5"
          fill="#D9A66B"
          stroke="#4A362D"
          strokeWidth="1.3"
        />
        <path
          d="M94.5 29C94.5 24 97.5 20 97.5 18C97.5 20 100.5 24 100.5 29H94.5Z"
          fill="#5F8164"
          stroke="#4A362D"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      </g>
      <circle cx="106" cy="70" r="4.5" fill="#BFD6B5" fillOpacity="0.75" />
      <circle cx="115" cy="64" r="3" fill="#F3C969" fillOpacity="0.8" />
    </svg>
  );
}

/** Hand-drawn espresso-ink & watercolor wash spot illustration: clipped memo + daisy. */
export function InsightSpotArt(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 120 88" fill="none" aria-hidden {...props}>
      <ellipse cx="60" cy="48" rx="42" ry="26" fill="#F7E5B7" fillOpacity="0.45" />
      <ellipse cx="48" cy="52" rx="28" ry="20" fill="#E1EBD8" fillOpacity="0.55" />
      {/* Memo sheet */}
      <rect
        x="34"
        y="20"
        width="48"
        height="54"
        rx="4"
        transform="rotate(-3 34 20)"
        fill="#FFFDF9"
        stroke="#4A362D"
        strokeWidth="1.5"
      />
      {/* Brass clip */}
      <rect
        x="50"
        y="14"
        width="16"
        height="9"
        rx="2.5"
        fill="#E5B96E"
        stroke="#4A362D"
        strokeWidth="1.3"
      />
      <path
        d="M42 35H70M42 44H68M42 53H60"
        stroke="#B59F90"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Little chamomile flower */}
      <g transform="translate(82 52)">
        <path d="M0 6C-2 14 -5 20 -9 24" stroke="#5E8361" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="-5" cy="0" r="3.5" fill="#FFFDF9" stroke="#4A362D" strokeWidth="1.1" />
        <circle cx="5" cy="0" r="3.5" fill="#FFFDF9" stroke="#4A362D" strokeWidth="1.1" />
        <circle cx="0" cy="-5" r="3.5" fill="#FFFDF9" stroke="#4A362D" strokeWidth="1.1" />
        <circle cx="0" cy="5" r="3.5" fill="#FFFDF9" stroke="#4A362D" strokeWidth="1.1" />
        <circle cx="0" cy="0" r="3" fill="#EAB84B" stroke="#4A362D" strokeWidth="1.1" />
      </g>
      <path
        d="M93 20L94.6 24L98.6 25.6L94.6 27.2L93 31.2L91.4 27.2L87.4 25.6L91.4 24L93 20Z"
        fill="#E6B44C"
      />
    </svg>
  );
}
