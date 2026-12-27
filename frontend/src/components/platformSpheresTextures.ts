import * as THREE from 'three';
import type { PlatformId } from '../types/savo';

export type SupportedSpherePlatform = Exclude<PlatformId, 'unknown'>;

export type SphereLogoPlatform =
  | SupportedSpherePlatform
  | 'facebook'
  | 'reddit'
  | 'dailymotion'
  | 'soundcloud'
  | 'spotify';

export type AccentOrbVariant =
  | 'cyan-pearl'
  | 'rose-aurora'
  | 'violet-prism'
  | 'smoked-titanium';

export interface PlatformSphereVisual {
  id: SphereLogoPlatform;
  label: string;
  baseTop: string;
  baseMid: string;
  baseBottom: string;
  poleBottom: string;
  haloInner: string;
  haloOuter: string;
  rimGlow: string;
}

/**
 * Platform logo palettes for SAVO's interactive 3D sphere ecosystem.
 * Includes SAVO's 6 parsed platforms (youtube, vimeo, tiktok, x, instagram, twitch)
 * plus the 5 additional media/social emblem spheres requested for the cluster.
 */
export const SUPPORTED_PLATFORM_VISUALS: Record<
  SphereLogoPlatform,
  PlatformSphereVisual
> = {
  youtube: {
    id: 'youtube',
    label: 'YouTube',
    baseTop: '#ffffff',
    baseMid: '#ebeef5',
    baseBottom: '#c2ccdc',
    poleBottom: '#93a2b8',
    haloInner: 'rgba(255, 42, 75, 0.24)',
    haloOuter: 'rgba(255, 92, 120, 0.08)',
    rimGlow: '#ff4d6d',
  },
  vimeo: {
    id: 'vimeo',
    label: 'Vimeo',
    baseTop: '#ffffff',
    baseMid: '#e3f0f9',
    baseBottom: '#b0cde4',
    poleBottom: '#7ea4c4',
    haloInner: 'rgba(26, 183, 234, 0.26)',
    haloOuter: 'rgba(56, 189, 248, 0.1)',
    rimGlow: '#38bdf8',
  },
  tiktok: {
    id: 'tiktok',
    label: 'TikTok',
    baseTop: '#ffffff',
    baseMid: '#e6eff6',
    baseBottom: '#b8c8db',
    poleBottom: '#8a9db5',
    haloInner: 'rgba(0, 229, 224, 0.22)',
    haloOuter: 'rgba(255, 31, 79, 0.11)',
    rimGlow: '#2dd4bf',
  },
  x: {
    id: 'x',
    label: 'X',
    baseTop: '#f8fafc',
    baseMid: '#e2e8f0',
    baseBottom: '#b4c0d0',
    poleBottom: '#7d8ca1',
    haloInner: 'rgba(100, 116, 139, 0.2)',
    haloOuter: 'rgba(148, 163, 184, 0.08)',
    rimGlow: '#94a3b8',
  },
  instagram: {
    id: 'instagram',
    label: 'Instagram',
    baseTop: '#ffffff',
    baseMid: '#f2e8f5',
    baseBottom: '#cbb7d9',
    poleBottom: '#9f87b4',
    haloInner: 'rgba(221, 42, 123, 0.23)',
    haloOuter: 'rgba(245, 133, 41, 0.1)',
    rimGlow: '#e879f9',
  },
  twitch: {
    id: 'twitch',
    label: 'Twitch',
    baseTop: '#ffffff',
    baseMid: '#ece5fa',
    baseBottom: '#c0b2e3',
    poleBottom: '#8d7bbd',
    haloInner: 'rgba(145, 70, 255, 0.26)',
    haloOuter: 'rgba(167, 139, 250, 0.1)',
    rimGlow: '#a78bfa',
  },
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    baseTop: '#ffffff',
    baseMid: '#e6effb',
    baseBottom: '#b4cbed',
    poleBottom: '#7f9fd0',
    haloInner: 'rgba(24, 119, 242, 0.26)',
    haloOuter: 'rgba(59, 130, 246, 0.09)',
    rimGlow: '#3b82f6',
  },
  reddit: {
    id: 'reddit',
    label: 'Reddit',
    baseTop: '#ffffff',
    baseMid: '#fcece6',
    baseBottom: '#e5c1b3',
    poleBottom: '#b98f7e',
    haloInner: 'rgba(255, 69, 0, 0.24)',
    haloOuter: 'rgba(251, 146, 60, 0.09)',
    rimGlow: '#fb923c',
  },
  dailymotion: {
    id: 'dailymotion',
    label: 'Dailymotion',
    baseTop: '#f8fafc',
    baseMid: '#e6ecf5',
    baseBottom: '#b7c4d6',
    poleBottom: '#7f90aa',
    haloInner: 'rgba(0, 102, 220, 0.24)',
    haloOuter: 'rgba(56, 189, 248, 0.09)',
    rimGlow: '#60a5fa',
  },
  soundcloud: {
    id: 'soundcloud',
    label: 'SoundCloud',
    baseTop: '#ffffff',
    baseMid: '#fdf0e6',
    baseBottom: '#e6c5ac',
    poleBottom: '#bd9272',
    haloInner: 'rgba(255, 85, 0, 0.25)',
    haloOuter: 'rgba(251, 146, 60, 0.1)',
    rimGlow: '#f97316',
  },
  spotify: {
    id: 'spotify',
    label: 'Spotify',
    baseTop: '#ffffff',
    baseMid: '#e6f7ec',
    baseBottom: '#b4dfc3',
    poleBottom: '#7bb590',
    haloInner: 'rgba(29, 185, 84, 0.26)',
    haloOuter: 'rgba(52, 211, 153, 0.1)',
    rimGlow: '#22c55e',
  },
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawYouTubeLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const w = s * 1.18;
  const h = s * 0.84;
  drawRoundedRect(ctx, -w / 2, -h / 2, w, h, h * 0.26);
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  grad.addColorStop(0, '#ff1744');
  grad.addColorStop(0.55, '#e60023');
  grad.addColorStop(1, '#a50019');
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle recessed inner lip for integrated crystal inlay feel
  ctx.lineWidth = Math.max(1.5, s * 0.018);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.stroke();

  // Crisp play triangle optically centered
  ctx.beginPath();
  ctx.moveTo(-s * 0.145, -s * 0.21);
  ctx.lineTo(s * 0.255, 0);
  ctx.lineTo(-s * 0.145, s * 0.21);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function drawVimeoLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = s * 0.54;
  drawRoundedRect(ctx, -r, -r, r * 2, r * 2, r * 0.42);
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(-r, -r, r, r);
  grad.addColorStop(0, '#22c7f5');
  grad.addColorStop(0.5, '#1ab7ea');
  grad.addColorStop(1, '#08729a');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, s * 0.018);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
  ctx.stroke();

  // Optically centered Vimeo "v" mark
  ctx.scale(s / 118, s / 118);
  ctx.translate(-3, 2);
  ctx.beginPath();
  ctx.moveTo(-36, -15);
  ctx.bezierCurveTo(-28, -24, -20, -28, -14, -26);
  ctx.bezierCurveTo(-8, -24, -5, -16, -3, 0);
  ctx.lineTo(0, 14);
  ctx.bezierCurveTo(2, 22, 6, 22, 11, 13);
  ctx.bezierCurveTo(16, 4, 18, -3, 18, -9);
  ctx.bezierCurveTo(18, -15, 14, -18, 7, -16);
  ctx.bezierCurveTo(10, -30, 19, -37, 30, -36);
  ctx.bezierCurveTo(38, -35, 42, -26, 37, -12);
  ctx.bezierCurveTo(32, 3, 21, 19, 7, 32);
  ctx.bezierCurveTo(-6, 44, -16, 42, -21, 26);
  ctx.bezierCurveTo(-24, 14, -27, 1, -30, -7);
  ctx.bezierCurveTo(-32, -12, -34, -12, -39, -9);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function drawTikTokGlyph(
  ctx: CanvasRenderingContext2D,
  color: string,
  ox: number,
  oy: number,
) {
  ctx.save();
  ctx.translate(ox, oy);
  ctx.fillStyle = color;

  ctx.beginPath();
  ctx.moveTo(4, -46);
  ctx.lineTo(20, -46);
  ctx.bezierCurveTo(21, -30, 31, -21, 45, -20);
  ctx.lineTo(45, -4);
  ctx.bezierCurveTo(35, -4, 26, -8, 20, -13);
  ctx.lineTo(20, 22);
  ctx.arc(-6, 22, 26, 0, Math.PI * 1.48, false);
  ctx.lineTo(-10, 12);
  ctx.arc(-6, 22, 10, Math.PI * 1.48, 0, true);
  ctx.lineTo(4, -46);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTikTokLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const k = s / 106;
  ctx.scale(k, k);
  if (maskOnly) {
    drawTikTokGlyph(ctx, '#ffffff', 0, 0);
  } else {
    drawTikTokGlyph(ctx, '#00e5e0', -5.5, -4.5);
    drawTikTokGlyph(ctx, '#ff1f4f', 5.5, 4.5);
    drawTikTokGlyph(ctx, '#0b0f19', 0, 0);
  }
  ctx.restore();
}

function drawXLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s / 104, s / 104);

  if (maskOnly) {
    ctx.beginPath();
    ctx.moveTo(-44, -42);
    ctx.lineTo(-18, -42);
    ctx.lineTo(44, 42);
    ctx.lineTo(18, 42);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(28, -42);
    ctx.lineTo(40, -42);
    ctx.lineTo(-28, 42);
    ctx.lineTo(-40, 42);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(-44, -42);
  ctx.lineTo(-18, -42);
  ctx.lineTo(44, 42);
  ctx.lineTo(18, 42);
  ctx.closePath();
  ctx.fillStyle = '#0b101b';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-30, -35);
  ctx.lineTo(-22, -35);
  ctx.lineTo(30, 35);
  ctx.lineTo(22, 35);
  ctx.closePath();
  ctx.fillStyle = '#e2e8f0';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(28, -42);
  ctx.lineTo(40, -42);
  ctx.lineTo(-28, 42);
  ctx.lineTo(-40, 42);
  ctx.closePath();
  ctx.fillStyle = '#0b101b';
  ctx.fill();
  ctx.restore();
}

function drawInstagramLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const half = s * 0.54;
  drawRoundedRect(ctx, -half, -half, half * 2, half * 2, half * 0.5);
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(-half, half, half, -half);
  grad.addColorStop(0, '#f58529');
  grad.addColorStop(0.32, '#dd2a7b');
  grad.addColorStop(0.7, '#8134af');
  grad.addColorStop(1, '#405de6');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, s * 0.018);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.stroke();

  const inHalf = half * 0.67;
  drawRoundedRect(ctx, -inHalf, -inHalf, inHalf * 2, inHalf * 2, inHalf * 0.48);
  ctx.lineWidth = s * 0.084;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, s * 0.175, 0, Math.PI * 2);
  ctx.lineWidth = s * 0.082;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(half * 0.36, -half * 0.36, s * 0.055, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function drawTwitchLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s / 106, s / 106);

  ctx.beginPath();
  ctx.moveTo(-40, -44);
  ctx.lineTo(44, -44);
  ctx.lineTo(44, 16);
  ctx.lineTo(22, 38);
  ctx.lineTo(2, 38);
  ctx.lineTo(-14, 52);
  ctx.lineTo(-14, 38);
  ctx.lineTo(-40, 38);
  ctx.lineTo(-40, -44);
  ctx.closePath();
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(-40, -44, 44, 52);
  grad.addColorStop(0, '#9146ff');
  grad.addColorStop(1, '#5b21b6');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-26, -30);
  ctx.lineTo(31, -30);
  ctx.lineTo(31, 8);
  ctx.lineTo(15, 24);
  ctx.lineTo(-4, 24);
  ctx.lineTo(-15, 34);
  ctx.lineTo(-15, 24);
  ctx.lineTo(-26, 24);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.fillStyle = '#772ce8';
  ctx.fillRect(-4, -14, 9, 24);
  ctx.fillRect(14, -14, 9, 24);
  ctx.restore();
}

function drawFacebookLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = s * 0.56;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(0, -r, 0, r);
  grad.addColorStop(0, '#2d8cff');
  grad.addColorStop(0.6, '#1877f2');
  grad.addColorStop(1, '#0d54b8');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, s * 0.018);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
  ctx.stroke();

  // Crisp lowercase "f"
  ctx.scale(s / 112, s / 112);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(8, 60);
  ctx.lineTo(8, 12);
  ctx.lineTo(25, 12);
  ctx.lineTo(28, -6);
  ctx.lineTo(8, -6);
  ctx.lineTo(8, -17);
  ctx.bezierCurveTo(8, -24, 11, -28, 19, -28);
  ctx.lineTo(29, -28);
  ctx.lineTo(29, -45);
  ctx.bezierCurveTo(24, -46, 17, -47, 10, -47);
  ctx.bezierCurveTo(-5, -47, -14, -37, -14, -19);
  ctx.lineTo(-14, -6);
  ctx.lineTo(-29, -6);
  ctx.lineTo(-29, 12);
  ctx.lineTo(-14, 12);
  ctx.lineTo(-14, 60);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRedditLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = s * 0.56;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(-r, -r, r, r);
  grad.addColorStop(0, '#ff6a2b');
  grad.addColorStop(0.55, '#ff4500');
  grad.addColorStop(1, '#c73200');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, s * 0.018);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
  ctx.stroke();

  ctx.scale(s / 118, s / 118);
  // Antenna stem & tip
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -14);
  ctx.lineTo(8, -36);
  ctx.lineTo(25, -31);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(28, -30, 6.5, 0, Math.PI * 2);
  ctx.fill();

  // Ears
  ctx.beginPath();
  ctx.arc(-32, -2, 10, 0, Math.PI * 2);
  ctx.arc(32, -2, 10, 0, Math.PI * 2);
  ctx.fill();

  // Head ellipse
  ctx.beginPath();
  ctx.ellipse(0, 9, 32, 23, 0, 0, Math.PI * 2);
  ctx.fill();

  // Eyes
  ctx.fillStyle = '#ff4500';
  ctx.beginPath();
  ctx.arc(-12, 4, 5.5, 0, Math.PI * 2);
  ctx.arc(12, 4, 5.5, 0, Math.PI * 2);
  ctx.fill();

  // Smile
  ctx.strokeStyle = '#ff4500';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(0, 10, 13, 0.25 * Math.PI, 0.75 * Math.PI, false);
  ctx.stroke();
  ctx.restore();
}

function drawDailymotionLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = s * 0.54;
  drawRoundedRect(ctx, -r, -r, r * 2, r * 2, r * 0.38);
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(-r, -r, r, r);
  grad.addColorStop(0, '#0f2544');
  grad.addColorStop(0.55, '#001c40');
  grad.addColorStop(1, '#0066dc');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, s * 0.018);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.stroke();

  // Stylized geometric lowercase "d"
  ctx.scale(s / 112, s / 112);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-4, 10, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(8, -42, 16, 78);

  // Inner counter cutout
  ctx.fillStyle = '#072247';
  ctx.beginPath();
  ctx.arc(-4, 10, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSoundCloudLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = s * 0.55;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(0, -r, 0, r);
  grad.addColorStop(0, '#ff8800');
  grad.addColorStop(0.55, '#ff5500');
  grad.addColorStop(1, '#d93800');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, s * 0.018);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
  ctx.stroke();

  ctx.scale(s / 118, s / 118);
  ctx.fillStyle = '#ffffff';
  // Left equalizer bars
  const bars: Array<[number, number, number]> = [
    [-38, 4, 16],
    [-29, -4, 24],
    [-20, -10, 30],
    [-11, -6, 26],
  ];
  for (const [bx, by, bh] of bars) {
    drawRoundedRect(ctx, bx, by, 5.5, bh, 2.5);
    ctx.fill();
  }
  // Right cloud body
  ctx.beginPath();
  ctx.arc(10, -4, 21, Math.PI, 0, false);
  ctx.arc(30, 8, 12, -Math.PI * 0.45, Math.PI * 0.5, false);
  ctx.lineTo(-2, 20);
  ctx.lineTo(-2, -4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSpotifyLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  maskOnly = false,
) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = s * 0.56;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  if (maskOnly) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }
  const grad = ctx.createLinearGradient(-r, -r, r, r);
  grad.addColorStop(0, '#2be06c');
  grad.addColorStop(0.55, '#1db954');
  grad.addColorStop(1, '#128a3d');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, s * 0.018);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
  ctx.stroke();

  ctx.scale(s / 118, s / 118);
  ctx.strokeStyle = '#09150d';
  ctx.lineCap = 'round';

  // Three curved broadcast arcs
  ctx.lineWidth = 8.5;
  ctx.beginPath();
  ctx.arc(-2, 24, 38, -Math.PI * 0.72, -Math.PI * 0.25, false);
  ctx.stroke();

  ctx.lineWidth = 7.2;
  ctx.beginPath();
  ctx.arc(-2, 28, 29, -Math.PI * 0.72, -Math.PI * 0.26, false);
  ctx.stroke();

  ctx.lineWidth = 6.2;
  ctx.beginPath();
  ctx.arc(-2, 32, 20, -Math.PI * 0.71, -Math.PI * 0.28, false);
  ctx.stroke();
  ctx.restore();
}

function paintPlatformGlyph(
  ctx: CanvasRenderingContext2D,
  platform: SphereLogoPlatform,
  cx: number,
  cy: number,
  size: number,
  maskOnly = false,
) {
  switch (platform) {
    case 'youtube':
      drawYouTubeLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'vimeo':
      drawVimeoLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'tiktok':
      drawTikTokLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'x':
      drawXLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'instagram':
      drawInstagramLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'twitch':
      drawTwitchLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'facebook':
      drawFacebookLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'reddit':
      drawRedditLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'dailymotion':
      drawDailymotionLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'soundcloud':
      drawSoundCloudLogo(ctx, cx, cy, size, maskOnly);
      break;
    case 'spotify':
      drawSpotifyLogo(ctx, cx, cy, size, maskOnly);
      break;
  }
}

export interface PlatformSphereMaps {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Generates crisp equirectangular PBR texture maps (albedo + inlaid bump + specular
 * roughness) for a platform sphere so logos feel physically embedded beneath a polished
 * crystal dome while staying fast on mid-range laptops and mobile GPUs.
 */
export function createPlatformSphereMaps(
  platform: SphereLogoPlatform,
  maxAnisotropy: number,
  compact = false,
): PlatformSphereMaps {
  const width = compact ? 768 : 1024;
  const height = compact ? 384 : 512;
  const scale = width / 1024;

  // 1. Albedo Canvas (SRGB)
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = width;
  albedoCanvas.height = height;
  const ctx = albedoCanvas.getContext('2d');

  if (ctx) {
    const visual = SUPPORTED_PLATFORM_VISUALS[platform];
    const baseGrad = ctx.createLinearGradient(0, 0, 0, height);
    baseGrad.addColorStop(0, visual.baseTop);
    baseGrad.addColorStop(0.46, visual.baseMid);
    baseGrad.addColorStop(0.8, visual.baseBottom);
    baseGrad.addColorStop(1, visual.poleBottom);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle equatorial ceramic sheen band for richer studio curvature
    const eqBand = ctx.createLinearGradient(0, height * 0.25, 0, height * 0.72);
    eqBand.addColorStop(0, 'rgba(255, 255, 255, 0)');
    eqBand.addColorStop(0.45, 'rgba(255, 255, 255, 0.28)');
    eqBand.addColorStop(1, 'rgba(148, 163, 184, 0)');
    ctx.fillStyle = eqBand;
    ctx.fillRect(0, height * 0.25, width, height * 0.47);

    // Subtle diagonal studio softbox reflection painted delicately inside porcelain
    const centers = [width * 0.25, width * 0.75];
    for (const cx of centers) {
      const cy = height * 0.5;

      // Soft platform-tinted subsurface scattering aura behind emblem
      const halo = ctx.createRadialGradient(cx, cy, 12 * scale, cx, cy, 156 * scale);
      halo.addColorStop(0, visual.haloInner);
      halo.addColorStop(0.5, visual.haloOuter);
      halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = halo;
      ctx.fillRect(cx - 175 * scale, cy - 175 * scale, 350 * scale, 350 * scale);

      // Subtle circular crystal bezel ring framing the inlaid logo
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, 114 * scale, 0, Math.PI * 2);
      ctx.lineWidth = 2.4 * scale;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 116.5 * scale, 0, Math.PI * 2);
      ctx.lineWidth = 1.6 * scale;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.1)';
      ctx.stroke();
      ctx.restore();

      // Embedded logo with soft subsurface drop shadow beneath outer clearcoat
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.28)';
      ctx.shadowBlur = 14 * scale;
      ctx.shadowOffsetY = 4 * scale;
      paintPlatformGlyph(ctx, platform, cx, cy, 136 * scale, false);
      ctx.restore();

      // Tight upper-left specular glint keeping the emblem center vibrant and unwashed
      const glint = ctx.createRadialGradient(
        cx - 64 * scale,
        cy - 72 * scale,
        2 * scale,
        cx - 56 * scale,
        cy - 62 * scale,
        54 * scale,
      );
      glint.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
      glint.addColorStop(0.5, 'rgba(255, 255, 255, 0.08)');
      glint.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = glint;
      ctx.beginPath();
      ctx.arc(cx - 56 * scale, cy - 62 * scale, 56 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 2. Bump Map (Linear — subtle inlaid relief around logo & crystal bezel ring)
  const bumpW = Math.floor(width / 2);
  const bumpH = Math.floor(height / 2);
  const bScale = bumpW / 1024;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpW;
  bumpCanvas.height = bumpH;
  const bCtx = bumpCanvas.getContext('2d');
  if (bCtx) {
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, bumpW, bumpH);
    for (const cx of [bumpW * 0.25, bumpW * 0.75]) {
      const cy = bumpH * 0.5;
      bCtx.beginPath();
      bCtx.arc(cx, cy, 114 * bScale, 0, Math.PI * 2);
      bCtx.lineWidth = 4 * bScale;
      bCtx.strokeStyle = '#a4a4a4';
      bCtx.stroke();
      paintPlatformGlyph(bCtx, platform, cx, cy, 134 * bScale, true);
    }
  }

  // 3. Roughness Map (Linear — mirror clearcoat dome with delicate satin logo edge)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = bumpW;
  roughCanvas.height = bumpH;
  const rCtx = roughCanvas.getContext('2d');
  if (rCtx) {
    // Base low roughness (~0.13) for rich glossy pearl porcelain
    rCtx.fillStyle = '#242424';
    rCtx.fillRect(0, 0, bumpW, bumpH);
    for (const cx of [bumpW * 0.25, bumpW * 0.75]) {
      const cy = bumpH * 0.5;
      // Slightly crisper satin glint across the bezel ring (~0.24)
      rCtx.beginPath();
      rCtx.arc(cx, cy, 114 * bScale, 0, Math.PI * 2);
      rCtx.lineWidth = 6 * bScale;
      rCtx.strokeStyle = '#3c3c3c';
      rCtx.stroke();
      // Slightly silkier logo face (~0.09) so studio light pops over emblems
      rCtx.save();
      rCtx.globalAlpha = 0.7;
      paintPlatformGlyph(rCtx, platform, cx, cy, 134 * bScale, true);
      rCtx.restore();
    }
  }

  const aniso = Math.max(1, Math.min(maxAnisotropy, 8));

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = aniso;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = Math.min(aniso, 4);
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = Math.min(aniso, 4);
  roughnessMap.needsUpdate = true;

  return { map, bumpMap, roughnessMap };
}

/**
 * Generates sculptural accent orb textures (no logos) echoing SAVO's supported
 * platform palette and frosted futuristic glass language.
 */
export function createAccentOrbTexture(
  variant: AccentOrbVariant,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (variant === 'cyan-pearl') {
      grad.addColorStop(0, '#f0f9ff');
      grad.addColorStop(0.32, '#bae6fd');
      grad.addColorStop(0.68, '#38bdf8');
      grad.addColorStop(1, '#0284c7');
    } else if (variant === 'rose-aurora') {
      grad.addColorStop(0, '#fff1f2');
      grad.addColorStop(0.35, '#fbcfe8');
      grad.addColorStop(0.7, '#f472b6');
      grad.addColorStop(1, '#7e22ce');
    } else if (variant === 'violet-prism') {
      grad.addColorStop(0, '#f5f3ff');
      grad.addColorStop(0.35, '#ddd6fe');
      grad.addColorStop(0.72, '#8b5cf6');
      grad.addColorStop(1, '#312e81');
    } else {
      // smoked-titanium
      grad.addColorStop(0, '#e2e8f0');
      grad.addColorStop(0.3, '#64748b');
      grad.addColorStop(0.68, '#1e293b');
      grad.addColorStop(1, '#0f172a');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Dual-equator luminous glass caustics / softbox specular ribbon
    for (const cx of [width * 0.25, width * 0.75]) {
      const sheen = ctx.createRadialGradient(
        cx - 28,
        height * 0.34,
        4,
        cx,
        height * 0.45,
        88,
      );
      if (variant === 'smoked-titanium') {
        sheen.addColorStop(0, 'rgba(224, 242, 254, 0.85)');
        sheen.addColorStop(0.45, 'rgba(125, 211, 252, 0.25)');
        sheen.addColorStop(1, 'rgba(15, 23, 42, 0)');
      } else {
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0.94)');
        sheen.addColorStop(0.45, 'rgba(240, 249, 255, 0.38)');
        sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
      }
      ctx.fillStyle = sheen;
      ctx.fillRect(cx - 100, 0, 200, height);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.max(1, Math.min(maxAnisotropy, 4));
  texture.needsUpdate = true;
  return texture;
}
