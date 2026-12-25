"use client";
import { useId } from "react";
import { cn } from "@/components/ui";

/**
 * Algojua's own teacher character, drawn in SVG.
 * look "a" = the tutor (short curls, round glasses, mint shirt);
 * look "b" = a second speaker for audio recaps (hair puff, sky top, lime earrings).
 */
export function Avatar({
  speaking,
  size = 96,
  mood = "neutral",
  look = "a",
  className,
  label,
}: {
  speaking: boolean;
  size?: number;
  mood?: "neutral" | "happy" | "thinking";
  look?: "a" | "b";
  className?: string;
  label?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const clip = `av-clip-${uid}`;
  const skin = look === "a" ? "#8a5636" : "#6f4128";
  const skinShade = look === "a" ? "#784a2e" : "#5f3721";
  const hair = "#102b2b";
  const shirt = look === "a" ? "#a5e2be" : "#9cc9e6";
  const thinking = mood === "thinking";
  const happy = mood === "happy";
  // eyes look up-right while thinking
  const look_dx = thinking ? 1.6 : 0;
  const look_dy = thinking ? -1.6 : 0;

  return (
    <span
      role="img"
      aria-label={label ?? (look === "a" ? "Algojua tutor" : "Guest speaker")}
      className={cn("relative inline-block shrink-0 select-none", className)}
      style={{ width: size, height: size }}
    >
      <style href="elimora-avatar" precedence="default">{AVATAR_CSS}</style>
      <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" className="block">
        <defs>
          <clipPath id={clip}>
            <circle cx="60" cy="60" r="58" />
          </clipPath>
        </defs>
        <circle cx="60" cy="60" r="58" fill="#f6f5ed" />
        <circle cx="60" cy="60" r="57" fill="none" stroke="#d6e2cd" strokeWidth="2" />
        <g clipPath={`url(#${clip})`}>
          {/* body */}
          <g>
            <path d="M14 122 C16 98 36 88 60 88 C84 88 104 98 106 122 Z" fill={shirt} />
            <path d="M14 122 C16 98 36 88 60 88 C84 88 104 98 106 122 Z" fill="none" stroke="#102b2b" strokeOpacity="0.12" strokeWidth="1.5" />
            <rect x="52" y="76" width="16" height="14" rx="6" fill={skinShade} />
            {look === "a" ? (
              <>
                <path d="M47 90 L60 103 L73 90" fill="none" stroke="#fffefa" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
                {/* lime lanyard badge */}
                <path d="M50 92 L58 112" stroke="#d5f07b" strokeWidth="3" strokeLinecap="round" />
                <rect x="53" y="108" width="11" height="9" rx="2" fill="#d5f07b" stroke="#102b2b" strokeOpacity="0.25" />
              </>
            ) : (
              <path d="M48 91 Q60 100 72 91" fill="none" stroke="#fffefa" strokeWidth="3.5" strokeLinecap="round" />
            )}
          </g>
          {/* head */}
          <g className={cn("el-av-head", speaking && "el-av-nod")}>
            {/* hair puff for look b (behind the face, moves with the head) */}
            {look === "b" && (
              <g>
                <circle cx="60" cy="21" r="15" fill={hair} />
                <circle cx="51" cy="25" r="8" fill={hair} />
                <circle cx="69" cy="25" r="8" fill={hair} />
                <rect x="53" y="33" width="14" height="5" rx="2.5" fill="#d5f07b" />
              </g>
            )}
            <ellipse cx="34.5" cy="58" rx="4.5" ry="6" fill={skinShade} />
            <ellipse cx="85.5" cy="58" rx="4.5" ry="6" fill={skinShade} />
            {look === "b" && (
              <>
                <circle cx="34" cy="66" r="2.6" fill="#d5f07b" stroke="#102b2b" strokeOpacity="0.3" strokeWidth="0.8" />
                <circle cx="86" cy="66" r="2.6" fill="#d5f07b" stroke="#102b2b" strokeOpacity="0.3" strokeWidth="0.8" />
              </>
            )}
            <ellipse cx="60" cy="56" rx="26" ry="28.5" fill={skin} />
            {/* hair */}
            {look === "a" ? (
              <g fill={hair}>
                <path d="M33.5 54 C31 34 43 24 60 24 C77 24 89 34 86.5 54 C84 47 81 43 77 41 C70 44 52 44 44 40 C39 43 35.5 48 33.5 54 Z" />
                <circle cx="40" cy="36" r="6" />
                <circle cx="48" cy="29" r="6.5" />
                <circle cx="58" cy="26" r="6.5" />
                <circle cx="68" cy="27" r="6.5" />
                <circle cx="77" cy="32" r="6" />
                <circle cx="82.5" cy="40" r="5" />
                <circle cx="36.5" cy="44" r="4.5" />
              </g>
            ) : (
              <path
                d="M34 56 C31 36 44 26 60 26 C76 26 89 36 86 56 C83 46 78 40 70 38 C64 41 55 41 49 38.5 C42 41 36 47 34 56 Z"
                fill={hair}
              />
            )}
            {/* brows */}
            <g stroke={hair} strokeWidth="2.6" strokeLinecap="round" fill="none">
              {thinking ? (
                <>
                  <path d="M44 46 Q50 42.5 55 45" />
                  <path d="M65 44 Q71 41 76 44.5" />
                </>
              ) : happy ? (
                <>
                  <path d="M44 47 Q49.5 43.5 55 46" />
                  <path d="M65 46 Q70.5 43.5 76 47" />
                </>
              ) : (
                <>
                  <path d="M44.5 48 Q49.5 45.5 55 47" />
                  <path d="M65 47 Q70.5 45.5 75.5 48" />
                </>
              )}
            </g>
            {/* eyes */}
            <g fill={hair}>
              {happy && !speaking ? (
                <g stroke={hair} strokeWidth="2.6" strokeLinecap="round" fill="none">
                  <path d="M46.5 58 Q50 54.5 53.5 58" />
                  <path d="M66.5 58 Q70 54.5 73.5 58" />
                </g>
              ) : (
                <>
                  <ellipse className="el-av-eye" cx={50 + look_dx} cy={57.5 + look_dy} rx="3" ry="3.6" style={{ animationDelay: look === "a" ? "0s" : "1.3s" }} />
                  <ellipse className="el-av-eye" cx={70 + look_dx} cy={57.5 + look_dy} rx="3" ry="3.6" style={{ animationDelay: look === "a" ? "0s" : "1.3s" }} />
                  <circle cx={51 + look_dx} cy={56.2 + look_dy} r="0.9" fill="#fffefa" />
                  <circle cx={71 + look_dx} cy={56.2 + look_dy} r="0.9" fill="#fffefa" />
                </>
              )}
            </g>
            {/* glasses */}
            {look === "a" && (
              <g fill="#fffefa" fillOpacity="0.14" stroke={hair} strokeWidth="1.8">
                <circle cx="50" cy="57.5" r="8.2" />
                <circle cx="70" cy="57.5" r="8.2" />
                <path d="M58.2 57 Q60 55.5 61.8 57" fill="none" />
              </g>
            )}
            {/* cheeks */}
            <circle cx="42" cy="68" r="4.2" fill="#e06a4e" opacity={happy ? 0.38 : 0.24} />
            <circle cx="78" cy="68" r="4.2" fill="#e06a4e" opacity={happy ? 0.38 : 0.24} />
            {/* nose */}
            <path d="M58 64 Q60 67 62 64" fill="none" stroke={skinShade} strokeWidth="2" strokeLinecap="round" />
            {/* mouth */}
            {speaking ? (
              <g className="el-av-mouth-talk">
                <ellipse cx="60" cy="74.5" rx="6.4" ry="4.6" fill="#3a1d14" />
                <ellipse cx="60" cy="77" rx="3.6" ry="1.8" fill="#e06a4e" />
              </g>
            ) : thinking ? (
              <path d="M56 75.5 Q60 73.5 64 75" fill="none" stroke="#3a1d14" strokeWidth="2.4" strokeLinecap="round" />
            ) : happy ? (
              <g>
                <path d="M51 71.5 Q60 82 69 71.5 Z" fill="#3a1d14" />
                <path d="M54.5 76.8 Q60 79.6 65.5 76.8 Q60 75.2 54.5 76.8 Z" fill="#e06a4e" />
              </g>
            ) : (
              <path d="M52.5 72.5 Q60 78.5 67.5 72.5" fill="none" stroke="#3a1d14" strokeWidth="2.4" strokeLinecap="round" />
            )}
          </g>
        </g>
        {thinking && (
          <g fill="#4f784f">
            <circle className="el-av-dot" cx="94" cy="24" r="3" />
            <circle className="el-av-dot" cx="102" cy="17" r="3" style={{ animationDelay: "0.2s" }} />
            <circle className="el-av-dot" cx="110" cy="10" r="3" style={{ animationDelay: "0.4s" }} />
          </g>
        )}
      </svg>
    </span>
  );
}

const AVATAR_CSS = `
@keyframes el-av-blink { 0%, 93%, 100% { transform: scaleY(1) } 96% { transform: scaleY(0.12) } }
@keyframes el-av-breathe { 0%, 100% { transform: translateY(0) } 50% { transform: translateY(1.1px) } }
@keyframes el-av-nod { 0%, 100% { transform: translateY(0) rotate(0deg) } 30% { transform: translateY(0.8px) rotate(-1.2deg) } 65% { transform: translateY(-0.4px) rotate(1deg) } }
@keyframes el-av-talk {
  0% { transform: scaleY(0.3) } 14% { transform: scaleY(1) } 27% { transform: scaleY(0.5) } 41% { transform: scaleY(0.85) }
  55% { transform: scaleY(0.25) } 70% { transform: scaleY(0.95) } 85% { transform: scaleY(0.45) } 100% { transform: scaleY(0.3) }
}
@keyframes el-av-dot { 0%, 100% { opacity: 0.25 } 40% { opacity: 1 } }
.el-av-eye { transform-box: fill-box; transform-origin: center; animation: el-av-blink 4.8s infinite; }
.el-av-head { transform-box: view-box; transform-origin: 60px 90px; animation: el-av-breathe 3.6s ease-in-out infinite; }
.el-av-head.el-av-nod { animation: el-av-nod 1.9s ease-in-out infinite; }
.el-av-mouth-talk { transform-box: fill-box; transform-origin: 50% 30%; animation: el-av-talk 0.46s linear infinite; }
.el-av-dot { animation: el-av-dot 1.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .el-av-eye, .el-av-head, .el-av-head.el-av-nod, .el-av-dot { animation: none !important; }
  .el-av-mouth-talk { animation: none !important; transform: scaleY(0.7); }
}
`;
