import { getGlyph } from '@/src/components/digit';

export type ViewportKind = 'desktop' | 'mobile';
export type TimeVizMode = 'reference' | 'countdown';

export interface DigitLayoutInput {
  digits: string[];
  mode: TimeVizMode;
  viewport: ViewportKind;
  seed?: number;
}

export interface DigitInstance {
  key: string;
  digitIndex: number;
  groupRow: number;
  position: readonly [number, number, number];
  color: string;
  visible: boolean;
  scale?: number;
}

export interface LayoutMetrics {
  columns: number;
  rows: number;
  digitCapacity: number;
  cubeSpacing: number;
  digitSpacing: number;
  rowSpacing: number;
}

const LOGICAL_DIGIT_ROWS = 10;
const LOGICAL_DIGIT_COLUMNS = 7;
export const DIGIT_LATTICE_ROWS = LOGICAL_DIGIT_ROWS * 2;
export const DIGIT_LATTICE_COLUMNS = LOGICAL_DIGIT_COLUMNS * 2;
export const CELLS_PER_DIGIT = DIGIT_LATTICE_ROWS * DIGIT_LATTICE_COLUMNS;
const REFERENCE_DIGIT_CAPACITY = 6;
const COUNTDOWN_DIGIT_CAPACITY = 9;
const DEFAULT_SEED = 26;
const MOBILE_COUNTDOWN_ROW_STARTS = [0, 3, 5, 7] as const;
const MOBILE_COUNTDOWN_ROW_LENGTHS = [3, 2, 2, 2] as const;

const LAYOUTS: Record<ViewportKind, Omit<LayoutMetrics, 'columns' | 'rows' | 'digitCapacity'>> = {
  desktop: {
    cubeSpacing: 0.17,
    digitSpacing: 2.45,
    rowSpacing: 4.1,
  },
  mobile: {
    cubeSpacing: 0.17,
    digitSpacing: 2.3,
    rowSpacing: 4.95,
  },
};

function digitCapacity(mode: TimeVizMode): number {
  return mode === 'countdown' ? COUNTDOWN_DIGIT_CAPACITY : REFERENCE_DIGIT_CAPACITY;
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function pastelColor(
  random: () => number,
  digitIndex: number,
  row: number,
  column: number,
): string {
  const jitter = (random() - 0.5) * 16;
  const spatialHue = digitIndex * 47 + row * 26 - column * 21 + jitter;
  const hue = Math.floor((spatialHue + 360) % 360);
  const saturation = 70 + Math.floor(random() * 14);
  const lightness = 58 + Math.floor(random() * 12);
  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}

function isGlyphCellVisible(glyph: number[][] | undefined, row: number, column: number): boolean {
  if (!glyph) return false;
  const glyphRow = Math.floor(row / 2);
  const glyphCol = Math.floor(column / 2);
  return glyph[glyphRow]?.[glyphCol] === 1;
}

export function getTimeVizLayout(mode: TimeVizMode, viewport: ViewportKind): LayoutMetrics {
  const capacity = digitCapacity(mode);
  const mobileCountdown = viewport === 'mobile' && mode === 'countdown';
  const columns = viewport === 'desktop' ? capacity : mobileCountdown ? 3 : 2;

  return {
    ...LAYOUTS[viewport],
    ...(mobileCountdown ? { rowSpacing: 4.2 } : {}),
    columns,
    rows: mobileCountdown ? MOBILE_COUNTDOWN_ROW_LENGTHS.length : Math.ceil(capacity / columns),
    digitCapacity: capacity,
  };
}

function mobileCountdownPlacement(digitIndex: number): {
  column: number;
  row: number;
  rowLength: number;
} {
  const row = MOBILE_COUNTDOWN_ROW_STARTS.findIndex((start, index) => (
    digitIndex >= start
    && digitIndex < start + MOBILE_COUNTDOWN_ROW_LENGTHS[index]
  ));
  const safeRow = Math.max(0, row);
  return {
    column: digitIndex - MOBILE_COUNTDOWN_ROW_STARTS[safeRow],
    row: safeRow,
    rowLength: MOBILE_COUNTDOWN_ROW_LENGTHS[safeRow],
  };
}

function desktopShanghaiOriginX(digitIndex: number, digitSpacing = 2.85, wordGap = 1.6): number {
  const centers: number[] = [];
  let curr = 0;
  for (let i = 0; i < 8; i++) {
    if (i > 0) {
      curr += digitSpacing;
      // Distinct word break between SHANG (0..4) and HAI (5..7)
      if (i === 5) {
        curr += wordGap;
      }
    }
    centers.push(curr);
  }
  const mid = (centers[0] + centers[7]) / 2;
  return centers[digitIndex] - mid;
}

function desktopCountdownOriginX(digitIndex: number, digitSpacing: number, totalDigits = 9, groupGap = 1.15): number {
  const activeCount = totalDigits <= 6 ? 6 : totalDigits === 8 ? 8 : 9;
  const gapBoundaries = activeCount === 6
    ? new Set([2, 4])
    : activeCount === 8
      ? new Set([2, 4, 6])
      : new Set([3, 5, 7]);
  const centers: number[] = [];
  let curr = 0;
  for (let i = 0; i < activeCount; i += 1) {
    if (i > 0) {
      curr += digitSpacing;
      if (gapBoundaries.has(i)) {
        curr += groupGap;
      }
    }
    centers.push(curr);
  }
  const mid = (centers[0] + centers[activeCount - 1]) / 2;
  const safeIndex = Math.min(digitIndex, activeCount - 1);
  return centers[safeIndex] - mid;
}

export function buildDigitInstances({
  digits,
  mode,
  viewport,
  seed = DEFAULT_SEED,
}: DigitLayoutInput): DigitInstance[] {
  const layout = getTimeVizLayout(mode, viewport);
  const random = createRandom(seed);
  const instances: DigitInstance[] = [];
  const activeDigits = digits.filter((char) => char !== '' && char !== undefined);
  const hasLetters = activeDigits.some((char) => typeof char === 'string' && /[A-Za-z]/.test(char));
  const is6DigitCountdown = mode === 'countdown' && !hasLetters && activeDigits.length === 6;
  const is8DigitCountdown = mode === 'countdown' && !hasLetters && activeDigits.length === 8;

  for (let digitIndex = 0; digitIndex < layout.digitCapacity; digitIndex += 1) {
    const semanticMobilePlacement = mode === 'countdown' && viewport === 'mobile' && !hasLetters
      ? (is6DigitCountdown || is8DigitCountdown
          ? { row: Math.floor(digitIndex / 2), column: digitIndex % 2, rowLength: 2 }
          : mobileCountdownPlacement(digitIndex))
      : null;
    const groupColumn = semanticMobilePlacement?.column ?? digitIndex % layout.columns;
    const groupRow = semanticMobilePlacement?.row ?? Math.floor(digitIndex / layout.columns);
    const rowLength = semanticMobilePlacement?.rowLength ?? layout.columns;
    const glyph = getGlyph(digits[digitIndex]);

    let originX: number;
    let originY: number;

    const isMobileCountdown9 = viewport === 'mobile' && mode === 'countdown' && !hasLetters && !is6DigitCountdown && !is8DigitCountdown;
    const isMobileCountdown8 = viewport === 'mobile' && mode === 'countdown' && !hasLetters && is8DigitCountdown;
    const isMobileCountdown6 = viewport === 'mobile' && mode === 'countdown' && !hasLetters && is6DigitCountdown;
    let rowScale = 1.0;
    let originZ = 0;

    if (viewport === 'desktop' && mode === 'reference') {
      originX = (Math.floor(digitIndex / 2) - 1) * 6.1 + ((digitIndex % 2) - 0.5) * layout.digitSpacing;
      originY = ((layout.rows - 1) / 2 - groupRow) * layout.rowSpacing;
    } else if (viewport === 'desktop' && mode === 'countdown') {
      if (hasLetters) {
        originX = desktopShanghaiOriginX(digitIndex);
      } else {
        const countdownLength = is6DigitCountdown ? 6 : is8DigitCountdown ? 8 : 9;
        originX = desktopCountdownOriginX(digitIndex, layout.digitSpacing, countdownLength);
      }
      originY = ((layout.rows - 1) / 2 - groupRow) * layout.rowSpacing;
    } else if (viewport === 'mobile' && hasLetters) {
      // 8 letters on mobile: SHANG (row 0), HAI (row 1)
      if (digitIndex < 5) {
        originX = (digitIndex - 2) * 2.3;
        originY = 2.4;
      } else {
        originX = (digitIndex - 5 - 1) * 2.6;
        originY = -2.4;
      }
    } else if (isMobileCountdown6) {
      // 6-digit countdown: HH (left), MM (mid), SS (right) - 从大到小，绝不重叠
      const mobileGroupOffsets6 = [
        { x: -0.64, z: -0.50, scale: 0.36 }, // Hours (2 位, scale 0.36)
        { x: 0.00, z: 0.00, scale: 0.31 },  // Minutes (2 位, scale 0.31)
        { x: 0.60, z: 0.50, scale: 0.26 },  // Seconds (2 位, scale 0.26)
      ];
      const grp = Math.floor(digitIndex / 2);
      const colInGrp = digitIndex % 2;
      const cfg = mobileGroupOffsets6[grp] ?? mobileGroupOffsets6[0];
      rowScale = cfg.scale;
      originX = cfg.x + (colInGrp - 0.5) * (0.31 * (rowScale / 0.36));
      originY = 0;
      originZ = cfg.z;
    } else if (isMobileCountdown8) {
      // 8-digit countdown: DD (left), HH (mid-left), MM (mid-right), SS (right) - 居中对称排布
      const mobileGroupOffsets8 = [
        { x: -0.88, z: -0.75, scale: 0.38 }, // Days (2 位, scale 0.38)
        { x: -0.22, z: -0.25, scale: 0.34 }, // Hours (2 位, scale 0.34)
        { x: 0.36, z: 0.25, scale: 0.30 },   // Minutes (2 位, scale 0.30)
        { x: 0.88, z: 0.75, scale: 0.26 },   // Seconds (2 位, scale 0.26)
      ];
      const grp = Math.floor(digitIndex / 2);
      const colInGrp = digitIndex % 2;
      const cfg = mobileGroupOffsets8[grp] ?? mobileGroupOffsets8[0];
      rowScale = cfg.scale;
      originX = cfg.x + (colInGrp - 0.5) * (0.35 * (rowScale / 0.38));
      originY = 0;
      originZ = cfg.z;
    } else if (isMobileCountdown9) {
      // 9-digit countdown: DDD (left), HH (mid-left), MM (mid-right), SS (right) - 从大到小，绝不重叠
      const mobileGroupOffsets9 = [
        { x: -0.83, z: -0.80, scale: 0.39 }, // Days (3 位, scale 0.39)
        { x: 0.02, z: -0.25, scale: 0.34 },  // Hours (2 位, scale 0.34)
        { x: 0.57, z: 0.25, scale: 0.30 },   // Minutes (2 位, scale 0.30)
        { x: 1.08, z: 0.80, scale: 0.26 },   // Seconds (2 位, scale 0.26)
      ];
      const cfg = mobileGroupOffsets9[groupRow] ?? mobileGroupOffsets9[0];
      rowScale = cfg.scale;
      originX = cfg.x + (groupColumn - (rowLength - 1) / 2) * (0.37 * (rowScale / 0.39));
      originY = 0;
      originZ = cfg.z;
    } else {
      originX = (groupColumn - (rowLength - 1) / 2) * layout.digitSpacing;
      originY = ((layout.rows - 1) / 2 - groupRow) * layout.rowSpacing;
    }

    const verticalCubeSpacing = (viewport === 'mobile' ? 0.212 : 0.176) * rowScale;
    const horizontalCubeSpacing = layout.cubeSpacing * rowScale;

    for (let row = 0; row < DIGIT_LATTICE_ROWS; row += 1) {
      for (let column = 0; column < DIGIT_LATTICE_COLUMNS; column += 1) {
        instances.push({
          key: `${digitIndex}:${row}:${column}`,
          digitIndex,
          groupRow,
          position: [
            originX + (column - (DIGIT_LATTICE_COLUMNS - 1) / 2) * horizontalCubeSpacing,
            originY + ((DIGIT_LATTICE_ROWS - 1) / 2 - row) * verticalCubeSpacing,
            originZ,
          ],
          scale: rowScale,
          color: pastelColor(random, digitIndex, row, column),
          visible: isGlyphCellVisible(glyph, row, column),
        });
      }
    }
  }

  return instances;
}
