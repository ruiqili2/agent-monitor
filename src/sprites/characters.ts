// ============================================================================
// Generic Character Sprite System
// ============================================================================

import type { CharacterAnim, Direction, AgentAvatar, OwnerAvatar } from '@/lib/types';
import type { HudMicroPill } from '@/office/choreography';

export interface DrawAgentOptions {
  scale?: number;
  isCoordinator?: boolean;
  isSubagent?: boolean;
  parentColor?: string | null;
  activeSubagentCount?: number;
  totalSubagentCount?: number;
  isSelected?: boolean;
  isHovered?: boolean;
  dimmed?: boolean;
}

export interface DrawNameTagOptions {
  isCoordinator?: boolean;
  isSubagent?: boolean;
  parentColor?: string | null;
  dimmed?: boolean;
}

interface CharPalette {
  skin: string;
  skinShadow: string;
  hair: string;
  hairLight: string;
  top: string;
  topLight: string;
  accent: string;
  accentFrame: string;
  pants: string;
  shoes: string;
  eyes: string;
}

const BASE_SKIN = '#FFDAB9';
const BASE_SKIN_SHADOW = '#E8C4A0';

function agentPalette(avatar: AgentAvatar, color: string): CharPalette {
  switch (avatar) {
    case 'glasses':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#2D1B00', hairLight: '#4A2F10',
        top: '#2D2D3D', topLight: '#3D3D4D',
        accent: color, accentFrame: '#333333',
        pants: '#37474F', shoes: '#5D4037', eyes: '#333333',
      };
    case 'hoodie':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#1A1A1A', hairLight: '#333333',
        top: color, topLight: lighten(color, 20),
        accent: '#FFFFFF', accentFrame: '#CCCCCC',
        pants: '#37474F', shoes: '#424242', eyes: '#333333',
      };
    case 'suit':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#3E2723', hairLight: '#5D4037',
        top: '#263238', topLight: '#37474F',
        accent: color, accentFrame: color,
        pants: '#1A237E', shoes: '#3E2723', eyes: '#333333',
      };
    case 'casual':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#6D4C41', hairLight: '#8D6E63',
        top: color, topLight: lighten(color, 25),
        accent: '#FFFFFF', accentFrame: '#E0E0E0',
        pants: '#455A64', shoes: '#795548', eyes: '#333333',
      };
    case 'robot':
      return {
        skin: '#B0BEC5', skinShadow: '#90A4AE',
        hair: '#546E7A', hairLight: '#78909C',
        top: '#455A64', topLight: '#607D8B',
        accent: color, accentFrame: color,
        pants: '#37474F', shoes: '#263238', eyes: color,
      };
    case 'cat':
      return {
        skin: '#FFE0B2', skinShadow: '#FFD180',
        hair: '#FF8A65', hairLight: '#FFAB91',
        top: color, topLight: lighten(color, 20),
        accent: '#FF7043', accentFrame: '#E64A19',
        pants: '#5D4037', shoes: '#4E342E', eyes: '#333333',
      };
    case 'dog':
      return {
        skin: '#D7CCC8', skinShadow: '#BCAAA4',
        hair: '#795548', hairLight: '#8D6E63',
        top: color, topLight: lighten(color, 20),
        accent: '#3E2723', accentFrame: '#4E342E',
        pants: '#455A64', shoes: '#37474F', eyes: '#333333',
      };
    case 'duckbot':
      return {
        skin: '#FFF176', skinShadow: '#FBC02D',
        hair: '#FFB300', hairLight: '#FFE082',
        top: color, topLight: lighten(color, 20),
        accent: '#FF6F00', accentFrame: '#E65100',
        pants: '#37474F', shoes: '#FF8F00', eyes: '#212121',
      };
    case 'alien':
      return {
        skin: '#A5D6A7', skinShadow: '#81C784',
        hair: '#00E676', hairLight: '#69F0AE',
        top: '#1A237E', topLight: '#283593',
        accent: color, accentFrame: '#00E5FF',
        pants: '#263238', shoes: '#00BFA5', eyes: '#111111',
      };
    case 'wizard':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#E0E0E0', hairLight: '#FFFFFF',
        top: '#4A148C', topLight: '#6A1B9A',
        accent: '#FFD54F', accentFrame: color,
        pants: '#311B92', shoes: '#4E342E', eyes: '#333333',
      };
    case 'superhero':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#212121', hairLight: '#424242',
        top: color, topLight: lighten(color, 25),
        accent: '#FFD600', accentFrame: '#D50000',
        pants: '#1565C0', shoes: '#C62828', eyes: '#333333',
      };
    case 'gamer':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#311B92', hairLight: '#651FFF',
        top: '#212121', topLight: '#333333',
        accent: '#00E5FF', accentFrame: color,
        pants: '#263238', shoes: '#00E676', eyes: '#333333',
      };
    default:
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#3E2723', hairLight: '#5D4037',
        top: color, topLight: lighten(color, 20),
        accent: '#CCCCCC', accentFrame: '#999999',
        pants: '#455A64', shoes: '#795548', eyes: '#333333',
      };
  }
}

function ownerPalette(avatar: OwnerAvatar): CharPalette {
  switch (avatar) {
    case 'boss':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#4A2800', hairLight: '#6B3A00',
        top: '#5C6BC0', topLight: '#7986CB',
        accent: '#FFFFFF', accentFrame: '#E0E0E0',
        pants: '#37474F', shoes: '#795548', eyes: '#333333',
      };
    case 'casual':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#5D4037', hairLight: '#795548',
        top: '#43A047', topLight: '#66BB6A',
        accent: '#FFFFFF', accentFrame: '#E0E0E0',
        pants: '#455A64', shoes: '#6D4C41', eyes: '#333333',
      };
    case 'creative':
      return {
        skin: BASE_SKIN, skinShadow: BASE_SKIN_SHADOW,
        hair: '#880E4F', hairLight: '#AD1457',
        top: '#FF6F00', topLight: '#FFA000',
        accent: '#FFFFFF', accentFrame: '#FFE0B2',
        pants: '#37474F', shoes: '#4E342E', eyes: '#333333',
      };
  }
}

function px(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  color: string,
  scale: number, ox: number, oy: number,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(ox + x * scale, oy + y * scale, scale, scale);
}

function lighten(hex: string, pct: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.min(255, ((n >> 16) & 0xff) + pct);
  const g = Math.min(255, ((n >> 8) & 0xff) + pct);
  const b = Math.min(255, (n & 0xff) + pct);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function drawCharacter(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  anim: CharacterAnim,
  direction: Direction,
  tick: number,
  palette: CharPalette,
  emoji: string,
  hasGlasses: boolean,
  hasPonytail: boolean,
): void {
  const scale = 2;
  const ox = x - 12;
  const oy = y - 36;

  ctx.save();

  if (direction === 'w') {
    ctx.translate(x, 0);
    ctx.scale(-1, 1);
    ctx.translate(-x, 0);
  }

  const frame = Math.floor(tick / 8) % 2;

  ctx.font = '12px monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFFFF';
  ctx.save();
  if (direction === 'w') {
    ctx.translate(x, 0);
    ctx.scale(-1, 1);
    ctx.translate(-x, 0);
  }
  ctx.fillText(emoji, x, oy + 2);
  ctx.restore();

  // Hair
  for (let i = 3; i <= 8; i++) px(ctx, i, 2, palette.hair, scale, ox, oy);
  for (let i = 2; i <= 9; i++) px(ctx, i, 3, palette.hair, scale, ox, oy);

  if (hasPonytail) {
    px(ctx, 9, 4, palette.hairLight, scale, ox, oy);
    px(ctx, 10, 4, palette.hairLight, scale, ox, oy);
    px(ctx, 10, 5, palette.hairLight, scale, ox, oy);
  }

  // Head/face
  for (let i = 3; i <= 8; i++) px(ctx, i, 4, palette.skin, scale, ox, oy);
  for (let i = 3; i <= 8; i++) px(ctx, i, 5, palette.skin, scale, ox, oy);
  for (let i = 3; i <= 8; i++) px(ctx, i, 6, palette.skin, scale, ox, oy);
  for (let i = 4; i <= 7; i++) px(ctx, i, 7, palette.skin, scale, ox, oy);

  if (hasGlasses) {
    px(ctx, 4, 5, palette.accentFrame, scale, ox, oy);
    px(ctx, 5, 5, palette.accent, scale, ox, oy);
    px(ctx, 6, 5, palette.accentFrame, scale, ox, oy);
    px(ctx, 7, 5, palette.accent, scale, ox, oy);
    px(ctx, 8, 5, palette.accentFrame, scale, ox, oy);
  }

  // Eyes
  if (tick % 120 < 115) {
    px(ctx, 5, 5, palette.eyes, scale, ox, oy);
    px(ctx, 7, 5, palette.eyes, scale, ox, oy);
  } else {
    px(ctx, 5, 5, palette.skinShadow, scale, ox, oy);
    px(ctx, 7, 5, palette.skinShadow, scale, ox, oy);
  }

  // Mouth
  px(ctx, 5, 7, palette.skinShadow, scale, ox, oy);
  px(ctx, 6, 7, palette.skinShadow, scale, ox, oy);

  drawBody(ctx, anim, frame, palette, scale, ox, oy);

  ctx.restore();
}

function drawBody(
  ctx: CanvasRenderingContext2D,
  anim: CharacterAnim,
  frame: number,
  p: CharPalette,
  scale: number, ox: number, oy: number,
): void {
  if (anim === 'sit_typing' || anim === 'sit_idle') {
    for (let row = 8; row <= 11; row++) {
      for (let i = 3; i <= 8; i++) {
        px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
      }
    }
    px(ctx, 5, 10, p.topLight, scale, ox, oy);
    px(ctx, 6, 10, p.topLight, scale, ox, oy);

    if (anim === 'sit_typing') {
      const armOff = frame;
      px(ctx, 2, 9 + armOff, p.top, scale, ox, oy);
      px(ctx, 1, 10, p.skin, scale, ox, oy);
      px(ctx, 9, 9 + armOff, p.top, scale, ox, oy);
      px(ctx, 10, 10, p.skin, scale, ox, oy);
    } else {
      px(ctx, 2, 9, p.top, scale, ox, oy);
      px(ctx, 2, 10, p.skin, scale, ox, oy);
      px(ctx, 9, 9, p.top, scale, ox, oy);
      px(ctx, 9, 10, p.skin, scale, ox, oy);
    }
    for (let i = 3; i <= 8; i++) px(ctx, i, 12, p.pants, scale, ox, oy);
    px(ctx, 3, 13, p.shoes, scale, ox, oy);
    px(ctx, 4, 13, p.shoes, scale, ox, oy);
    px(ctx, 7, 13, p.shoes, scale, ox, oy);
    px(ctx, 8, 13, p.shoes, scale, ox, oy);

  } else if (anim === 'sleep') {
    for (let row = 8; row <= 10; row++) {
      for (let i = 2; i <= 9; i++) {
        px(ctx, i, row, p.top, scale, ox, oy);
      }
    }

  } else if (anim === 'walk_frame1' || anim === 'walk_frame2') {
    for (let row = 8; row <= 12; row++) {
      for (let i = 3; i <= 8; i++) {
        px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
      }
    }
    if (anim === 'walk_frame1') {
      px(ctx, 2, 9, p.top, scale, ox, oy);
      px(ctx, 2, 10, p.skin, scale, ox, oy);
      px(ctx, 9, 10, p.top, scale, ox, oy);
      px(ctx, 9, 11, p.skin, scale, ox, oy);
      px(ctx, 4, 13, p.pants, scale, ox, oy);
      px(ctx, 4, 14, p.shoes, scale, ox, oy);
      px(ctx, 7, 13, p.pants, scale, ox, oy);
      px(ctx, 8, 14, p.shoes, scale, ox, oy);
    } else {
      px(ctx, 2, 10, p.top, scale, ox, oy);
      px(ctx, 2, 11, p.skin, scale, ox, oy);
      px(ctx, 9, 9, p.top, scale, ox, oy);
      px(ctx, 9, 10, p.skin, scale, ox, oy);
      px(ctx, 3, 13, p.pants, scale, ox, oy);
      px(ctx, 3, 14, p.shoes, scale, ox, oy);
      px(ctx, 7, 13, p.pants, scale, ox, oy);
      px(ctx, 7, 14, p.shoes, scale, ox, oy);
    }

  } else if (anim === 'drink_coffee') {
    for (let row = 8; row <= 12; row++) {
      for (let i = 3; i <= 8; i++) {
        px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
      }
    }
    px(ctx, 2, 9, p.top, scale, ox, oy);
    px(ctx, 2, 10, p.skin, scale, ox, oy);
    px(ctx, 9, 8, p.top, scale, ox, oy);
    px(ctx, 9, 7, p.skin, scale, ox, oy);
    px(ctx, 10, 7, '#8B6914', scale, ox, oy);
    px(ctx, 10, 6, '#8B6914', scale, ox, oy);
    if (frame === 0) {
      px(ctx, 10, 5, '#FFFFFF80', scale, ox, oy);
      px(ctx, 11, 4, '#FFFFFF60', scale, ox, oy);
    } else {
      px(ctx, 11, 5, '#FFFFFF80', scale, ox, oy);
      px(ctx, 10, 4, '#FFFFFF60', scale, ox, oy);
    }
    drawStandingLegs(ctx, p, scale, ox, oy);

  } else if (anim === 'raise_hand') {
    for (let row = 8; row <= 12; row++) {
      for (let i = 3; i <= 8; i++) {
        px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
      }
    }
    px(ctx, 2, 9, p.top, scale, ox, oy);
    px(ctx, 2, 10, p.skin, scale, ox, oy);
    px(ctx, 9, 8, p.top, scale, ox, oy);
    px(ctx, 9, 7, p.top, scale, ox, oy);
    px(ctx, 9, 6, p.skin, scale, ox, oy);
    drawStandingLegs(ctx, p, scale, ox, oy);

  } else if (anim === 'headphones') {
    px(ctx, 2, 3, '#FF5722', scale, ox, oy);
    px(ctx, 3, 2, '#FF5722', scale, ox, oy);
    px(ctx, 8, 2, '#FF5722', scale, ox, oy);
    px(ctx, 9, 3, '#FF5722', scale, ox, oy);
    px(ctx, 2, 4, '#FF5722', scale, ox, oy);
    px(ctx, 2, 5, '#FF5722', scale, ox, oy);
    px(ctx, 9, 4, '#FF5722', scale, ox, oy);
    px(ctx, 9, 5, '#FF5722', scale, ox, oy);
    for (let row = 8; row <= 12; row++) {
      for (let i = 3; i <= 8; i++) {
        px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
      }
    }
    px(ctx, 2, 9, p.top, scale, ox, oy);
    px(ctx, 2, 10, p.skin, scale, ox, oy);
    px(ctx, 9, 9, p.top, scale, ox, oy);
    px(ctx, 9, 10, p.skin, scale, ox, oy);
    drawStandingLegs(ctx, p, scale, ox, oy);

  } else if (anim === 'thumbs_up') {
    for (let row = 8; row <= 12; row++) {
      for (let i = 3; i <= 8; i++) {
        if (i >= 5 && i <= 6 && row >= 9) {
          px(ctx, i, row, p.accent, scale, ox, oy);
        } else {
          px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
        }
      }
    }
    px(ctx, 2, 9, p.top, scale, ox, oy);
    px(ctx, 2, 10, p.skin, scale, ox, oy);
    px(ctx, 9, 8, p.top, scale, ox, oy);
    px(ctx, 9, 7, p.skin, scale, ox, oy);
    px(ctx, 9, 6, '#FFD700', scale, ox, oy);
    drawStandingLegs(ctx, p, scale, ox, oy);

  } else if (anim === 'hand_task') {
    for (let row = 8; row <= 12; row++) {
      for (let i = 3; i <= 8; i++) {
        if (i >= 5 && i <= 6 && row >= 9) {
          px(ctx, i, row, p.accent, scale, ox, oy);
        } else {
          px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
        }
      }
    }
    px(ctx, 2, 9, p.top, scale, ox, oy);
    px(ctx, 2, 10, p.skin, scale, ox, oy);
    px(ctx, 9, 9, p.top, scale, ox, oy);
    px(ctx, 10, 9, p.skin, scale, ox, oy);
    px(ctx, 11, 8, '#FFFFFF', scale, ox, oy);
    px(ctx, 11, 9, '#FFFFFF', scale, ox, oy);
    px(ctx, 12, 8, '#FFFFFF', scale, ox, oy);
    px(ctx, 12, 9, '#FFFFFF', scale, ox, oy);
    drawStandingLegs(ctx, p, scale, ox, oy);

  } else if (anim === 'run') {
    for (let row = 8; row <= 12; row++) {
      for (let i = 3; i <= 8; i++) {
        px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
      }
    }
    // Running arms
    px(ctx, 1, 9, p.top, scale, ox, oy);
    px(ctx, 1, 10, p.skin, scale, ox, oy);
    px(ctx, 10, 8, p.top, scale, ox, oy);
    px(ctx, 10, 9, p.skin, scale, ox, oy);
    // Running legs (wider stance)
    px(ctx, 3, 13, p.pants, scale, ox, oy);
    px(ctx, 2, 14, p.shoes, scale, ox, oy);
    px(ctx, 8, 13, p.pants, scale, ox, oy);
    px(ctx, 9, 14, p.shoes, scale, ox, oy);

  } else {
    // Default standing pose
    for (let row = 8; row <= 12; row++) {
      for (let i = 3; i <= 8; i++) {
        px(ctx, i, row, row === 8 ? p.topLight : p.top, scale, ox, oy);
      }
    }
    px(ctx, 5, 10, p.topLight, scale, ox, oy);
    px(ctx, 6, 10, p.topLight, scale, ox, oy);
    px(ctx, 2, 9, p.top, scale, ox, oy);
    px(ctx, 2, 10, p.skin, scale, ox, oy);
    px(ctx, 9, 9, p.top, scale, ox, oy);
    px(ctx, 9, 10, p.skin, scale, ox, oy);
    drawStandingLegs(ctx, p, scale, ox, oy);
  }
}

function drawStandingLegs(
  ctx: CanvasRenderingContext2D,
  p: CharPalette,
  scale: number, ox: number, oy: number,
): void {
  for (let i = 4; i <= 7; i++) px(ctx, i, 13, p.pants, scale, ox, oy);
  px(ctx, 4, 14, p.shoes, scale, ox, oy);
  px(ctx, 5, 14, p.shoes, scale, ox, oy);
  px(ctx, 6, 14, p.shoes, scale, ox, oy);
  px(ctx, 7, 14, p.shoes, scale, ox, oy);
}

function drawFootRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  tick: number,
  options?: DrawAgentOptions,
): void {
  const isSelected = Boolean(options?.isSelected);
  const isHovered = Boolean(options?.isHovered);
  const isCoordinator = Boolean(options?.isCoordinator);

  if (!isSelected && !isHovered && !isCoordinator) return;

  ctx.save();
  const pulse = 1 + Math.sin(tick * 0.12) * 0.08;
  const rx = (isSelected ? 17 : isHovered ? 15 : 13) * pulse;
  const ry = (isSelected ? 8 : isHovered ? 7 : 6) * pulse;

  ctx.beginPath();
  if (typeof ctx.ellipse === 'function') {
    ctx.ellipse(x, y - 4, rx, ry, 0, 0, Math.PI * 2);
  } else {
    ctx.arc(x, y - 4, rx * 0.7, 0, Math.PI * 2);
  }

  if (isSelected) {
    ctx.fillStyle = 'rgba(0, 229, 255, 0.18)';
    ctx.fill();
    ctx.strokeStyle = '#00E5FF';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else if (isHovered) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fill();
    ctx.strokeStyle = '#FFFFFFB0';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else if (isCoordinator) {
    ctx.strokeStyle = `${color}88`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.restore();
}

function drawCoordinatorCrownAndPip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  tick: number,
  activeSubagentCount: number,
  totalSubagentCount: number,
): void {
  const scale = 2;
  const ox = x - 12;
  const oy = y - 36;

  ctx.save();

  // Glowing Lead Headset Halo arc above head
  const haloAlpha = 0.55 + Math.sin(tick * 0.1) * 0.2;
  ctx.strokeStyle = `rgba(0, 229, 255, ${haloAlpha.toFixed(2)})`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (typeof ctx.ellipse === 'function') {
    ctx.ellipse(x, oy + 1, 11, 3.5, 0, 0, Math.PI * 2);
  } else {
    ctx.arc(x, oy + 1, 8, 0, Math.PI * 2);
  }
  ctx.stroke();

  // Crisp pixel-art Command Crown (3 peaks + center gem)
  px(ctx, 3, 1, '#FFB300', scale, ox, oy);
  px(ctx, 4, 1, '#FFD54F', scale, ox, oy);
  px(ctx, 5, 1, '#FFD54F', scale, ox, oy);
  px(ctx, 6, 1, '#FFD54F', scale, ox, oy);
  px(ctx, 7, 1, '#FFD54F', scale, ox, oy);
  px(ctx, 8, 1, '#FFB300', scale, ox, oy);
  // Crown peaks
  px(ctx, 3, 0, '#FFD700', scale, ox, oy);
  px(ctx, 5, 0, '#FFF59D', scale, ox, oy);
  px(ctx, 6, 0, color, scale, ox, oy); // Coordinator color jewel
  px(ctx, 8, 0, '#FFD700', scale, ox, oy);

  // Lead Headset mic boom on side of face
  px(ctx, 2, 5, '#00E5FF', scale, ox, oy);
  px(ctx, 2, 6, '#263238', scale, ox, oy);
  px(ctx, 3, 7, '#00E5FF', scale, ox, oy);

  // Active subagent count pip badge (e.g. ×3)
  const displayCount = activeSubagentCount > 0 ? activeSubagentCount : totalSubagentCount;
  if (displayCount > 0) {
    const badgeText = `×${displayCount}`;
    const bx = x + 11;
    const by = oy - 6;
    const bw = badgeText.length * 5 + 8;
    const bh = 12;

    ctx.fillStyle = activeSubagentCount > 0 ? '#0D2938EE' : '#1E2430DD';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = activeSubagentCount > 0 ? '#00E5FF' : '#90A4AE';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = activeSubagentCount > 0 ? '#69F0AE' : '#CFD8DC';
    ctx.fillText(badgeText, bx + bw / 2, by + 9);
  }

  ctx.restore();
}

function drawSubagentSatelliteBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  parentColor: string,
  tick: number,
): void {
  const scale = 2;
  const ox = x - 12;
  const oy = y - 36;

  // Pixel-art satellite transceiver antenna + blinking parent-colored tip
  px(ctx, 9, 1, '#90A4AE', scale, ox, oy);
  px(ctx, 9, 0, tick % 30 < 20 ? parentColor : '#00E5FF', scale, ox, oy);

  // Color-matched collar band at neck/shoulders (row 8) matching parent Coordinator
  for (let i = 3; i <= 8; i++) {
    px(ctx, i, 8, parentColor, scale, ox, oy);
  }
  px(ctx, 5, 8, '#FFFFFF', scale, ox, oy);
  px(ctx, 6, 8, '#FFFFFF', scale, ox, oy);
}

export function drawAgent(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  anim: CharacterAnim,
  direction: Direction,
  tick: number,
  avatar: AgentAvatar,
  color: string,
  emoji: string,
  options?: DrawAgentOptions,
): void {
  const pal = agentPalette(avatar, color);
  const spriteScale = options?.scale ?? (options?.isSubagent ? 0.88 : 1);

  ctx.save();
  if (options?.dimmed) {
    ctx.globalAlpha = 0.36;
  }

  drawFootRing(ctx, x, y, color, tick, options);

  if (spriteScale !== 1) {
    ctx.translate(x, y);
    ctx.scale(spriteScale, spriteScale);
    ctx.translate(-x, -y);
  }

  // If coordinator crown is present, shift emoji slightly higher so crown sits cleanly
  const displayEmoji = options?.isCoordinator ? '' : emoji;
  drawCharacter(ctx, x, y, anim, direction, tick, pal, displayEmoji, avatar === 'glasses', false);

  if (options?.isSubagent) {
    drawSubagentSatelliteBadge(ctx, x, y, options.parentColor || color, tick);
  }

  if (options?.isCoordinator) {
    drawCoordinatorCrownAndPip(
      ctx,
      x,
      y,
      color,
      tick,
      options.activeSubagentCount ?? 0,
      options.totalSubagentCount ?? 0,
    );
  }

  ctx.restore();
}

export function drawOwner(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  anim: CharacterAnim,
  tick: number,
  avatar: OwnerAvatar,
  emoji: string,
): void {
  const pal = ownerPalette(avatar);
  drawCharacter(ctx, x, y, anim, 's', tick, pal, emoji, false, avatar === 'boss');
}

export function drawNameTag(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  name: string,
  color: string,
  options?: DrawNameTagOptions,
): void {
  ctx.save();
  if (options?.dimmed) {
    ctx.globalAlpha = 0.36;
  }
  ctx.font = 'bold 9px monospace';
  ctx.textAlign = 'center';

  const label = options?.isCoordinator
    ? `👑 ${name}`
    : options?.isSubagent
      ? `↳ ${name}`
      : name;

  // Subtle dark pill backdrop for crisp legibility over floor tiles
  const textWidth = ctx.measureText(label).width;
  const padX = 4;
  const bx = x - textWidth / 2 - padX;
  const by = y - 5;
  const bw = textWidth + padX * 2;
  const bh = 12;

  ctx.fillStyle = 'rgba(10, 14, 22, 0.72)';
  ctx.fillRect(bx, by, bw, bh);

  if (options?.isSubagent && options.parentColor) {
    // Parent coordinator color tag bar on left edge
    ctx.fillStyle = options.parentColor;
    ctx.fillRect(bx, by, 3, bh);
  }

  ctx.fillStyle = color;
  ctx.fillText(label, x + (options?.isSubagent && options.parentColor ? 1 : 0), y + 4);
  ctx.restore();
}

export function drawAgentHudTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  name: string,
  agentColor: string,
  hudPill: HudMicroPill,
  options?: {
    isCoordinator?: boolean;
    isSubagent?: boolean;
    parentColor?: string | null;
    scale?: number;
    isSelected?: boolean;
  },
): void {
  const spriteScale = options?.scale ?? 1;
  const anchorY = y - Math.round(48 * spriteScale);

  ctx.save();
  ctx.font = 'bold 8px monospace';

  const shortName = name.length > 10 ? `${name.slice(0, 9)}…` : name;
  const leftText = options?.isCoordinator ? `👑${shortName}` : shortName;
  const rightText = hudPill.text;

  const leftW = ctx.measureText(leftText).width;
  const rightW = ctx.measureText(rightText).width;
  const gap = 6;
  const padX = 5;
  const totalW = Math.ceil(leftW + gap + rightW + padX * 2);
  const totalH = 14;
  const bx = Math.round(x - totalW / 2);
  const by = Math.round(anchorY - totalH);

  // Dark pixel HUD plate
  ctx.fillStyle = hudPill.bgColor;
  ctx.fillRect(bx, by, totalW, totalH);

  // Border (bright cyan when selected, parentColor for subagents, else pill color)
  ctx.strokeStyle = options?.isSelected
    ? '#00E5FF'
    : options?.isSubagent && options.parentColor
      ? options.parentColor
      : hudPill.color;
  ctx.lineWidth = options?.isSelected ? 1.5 : 1;
  ctx.strokeRect(bx, by, totalW, totalH);

  // Small pointer notch
  ctx.fillStyle = hudPill.bgColor;
  ctx.fillRect(Math.round(x - 2), by + totalH, 4, 2);

  // Name segment
  ctx.textAlign = 'left';
  ctx.fillStyle = agentColor;
  ctx.fillText(leftText, bx + padX, by + 10);

  // Divider pixel dot
  ctx.fillStyle = '#FFFFFF44';
  ctx.fillRect(Math.round(bx + padX + leftW + 2), by + 3, 1, totalH - 6);

  // Live tool / status micro-pill text
  ctx.fillStyle = hudPill.color;
  ctx.fillText(rightText, bx + padX + leftW + gap, by + 10);

  ctx.restore();
}
