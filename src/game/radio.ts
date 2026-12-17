export interface RadioTrack {
  id: string;
  folderName: string;
  title: string;
  audioFileName: string;
  audioUrl: string;
  coverUrl: string | null;
  subtitleUrl: string | null;
}

export interface RadioStation {
  id: string;
  name: string;
  tracks: RadioTrack[];
}

export interface RadioCatalog {
  stations: RadioStation[];
}

export interface RadioHudState {
  stationId: string;
  stationName: string;
  stationIndex: number;
  stationCount: number;
  trackId: string | null;
  trackTitle: string | null;
  coverUrl: string | null;
  isPlaying: boolean;
  holdProgress01: number;
}

export interface RadioWheelStationSlot {
  id: string;
  name: string;
  trackTitle: string | null;
  coverUrl: string | null;
}

export interface RadioWheelUiState {
  open: boolean;
  selectedStationId: string;
  activeStationId: string;
  dx: number;
  dy: number;
  stations: RadioWheelStationSlot[];
}

export interface RadioHoldState {
  holding: boolean;
  holdSec: number;
  triggeredThisHold: boolean;
}

export const RADIO_HOLD_THRESHOLD_SEC = 0.45;
export const DEFAULT_TRACK_DURATION_SEC = 180;
export const RADIO_TRACK_GAP_SEC = 0.65;

export interface StationBroadcastState {
  stationId: string;
  currentTrack: RadioTrack | null;
  positionSec: number;
  durationSec: number;
  inGap: boolean;
  gapRemainingSec: number;
}

export function createStationBroadcastState(
  station: RadioStation,
  getDurationSec?: (trackId: string) => number | undefined,
  rng: () => number = Math.random
): StationBroadcastState {
  const track = pickRandomTrack(station.tracks, null, rng);
  const rawDur = track ? getDurationSec?.(track.id) : undefined;
  const durationSec =
    typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0.5
      ? rawDur
      : DEFAULT_TRACK_DURATION_SEC;
  return {
    stationId: station.id,
    currentTrack: track,
    positionSec: 0,
    durationSec,
    inGap: false,
    gapRemainingSec: 0,
  };
}

export function stepStationBroadcastState(
  state: StationBroadcastState,
  tracks: ReadonlyArray<RadioTrack>,
  dtSec: number,
  getDurationSec?: (trackId: string) => number | undefined,
  rng: () => number = Math.random
): boolean {
  if (tracks.length === 0) {
    state.currentTrack = null;
    state.positionSec = 0;
    state.inGap = false;
    state.gapRemainingSec = 0;
    return false;
  }

  let trackChanged = false;
  if (!state.currentTrack) {
    state.currentTrack = pickRandomTrack(tracks, null, rng);
    state.positionSec = 0;
    state.inGap = false;
    state.gapRemainingSec = 0;
    const rawDur = state.currentTrack ? getDurationSec?.(state.currentTrack.id) : undefined;
    state.durationSec =
      typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0.5
        ? rawDur
        : DEFAULT_TRACK_DURATION_SEC;
    trackChanged = true;
  }

  let remaining = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
  let guard = 0;
  while (remaining > 0 && guard < 16) {
    guard++;
    if (state.inGap) {
      if (remaining < state.gapRemainingSec) {
        state.gapRemainingSec -= remaining;
        remaining = 0;
      } else {
        remaining -= state.gapRemainingSec;
        state.inGap = false;
        state.gapRemainingSec = 0;
        const nextTrack = pickRandomTrack(tracks, state.currentTrack?.id ?? null, rng);
        state.currentTrack = nextTrack;
        state.positionSec = 0;
        const rawDur = nextTrack ? getDurationSec?.(nextTrack.id) : undefined;
        state.durationSec =
          typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0.5
            ? rawDur
            : DEFAULT_TRACK_DURATION_SEC;
        trackChanged = true;
      }
    } else {
      const knownDur = state.currentTrack ? getDurationSec?.(state.currentTrack.id) : undefined;
      if (typeof knownDur === 'number' && Number.isFinite(knownDur) && knownDur > 0.5) {
        state.durationSec = knownDur;
      }
      const dur = Math.max(1, state.durationSec);
      const leftInTrack = Math.max(0, dur - state.positionSec);
      if (remaining < leftInTrack) {
        state.positionSec += remaining;
        remaining = 0;
      } else {
        remaining -= leftInTrack;
        state.positionSec = dur;
        state.inGap = true;
        state.gapRemainingSec = RADIO_TRACK_GAP_SEC;
      }
    }
  }

  return trackChanged;
}

export function extractTrackTitleFromFilename(fileName: string): string {
  const clean = fileName.split(/[\\/]/).pop() ?? fileName;
  const lastDot = clean.lastIndexOf('.');
  return lastDot > 0 ? clean.slice(0, lastDot) : clean;
}

export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
}

export function pickRandomTrack(
  tracks: ReadonlyArray<RadioTrack>,
  excludeTrackId: string | null = null,
  rng: () => number = Math.random
): RadioTrack | null {
  if (tracks.length === 0) return null;
  if (tracks.length === 1) return tracks[0];

  const candidates =
    excludeTrackId !== null ? tracks.filter((t) => t.id !== excludeTrackId) : tracks;
  const pool = candidates.length > 0 ? candidates : tracks;
  const rawIdx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * pool.length);
  return pool[rawIdx] ?? pool[0];
}

export function getNextStationIndex(
  stations: ReadonlyArray<Pick<RadioStation, 'id'>>,
  currentIndex: number
): number {
  if (stations.length === 0) return 0;
  if (currentIndex < 0 || currentIndex >= stations.length) return 0;
  return (currentIndex + 1) % stations.length;
}

export function getStationWheelAngleRad(index: number, total: number): number {
  if (total <= 0) return -Math.PI / 2;
  return -Math.PI / 2 + (index * Math.PI * 2) / total;
}

export function selectStationFromWheelVector(
  dx: number,
  dy: number,
  stations: ReadonlyArray<Pick<RadioStation, 'id'>>,
  fallbackStationId: string,
  minMagnitude = 0.2
): string {
  if (stations.length === 0) return fallbackStationId;
  const mag = Math.hypot(dx, dy);
  if (!Number.isFinite(mag) || mag < minMagnitude) {
    return fallbackStationId;
  }

  const pointerAngle = Math.atan2(dy, dx);
  let bestId = fallbackStationId;
  let bestDiff = Infinity;

  for (let i = 0; i < stations.length; i++) {
    const targetAngle = getStationWheelAngleRad(i, stations.length);
    const diff = Math.abs(
      Math.atan2(Math.sin(pointerAngle - targetAngle), Math.cos(pointerAngle - targetAngle))
    );
    if (diff < bestDiff) {
      bestDiff = diff;
      bestId = stations[i].id;
    }
  }

  return bestId;
}

export function createRadioHoldState(): RadioHoldState {
  return {
    holding: false,
    holdSec: 0,
    triggeredThisHold: false,
  };
}

export function stepRadioHold(
  state: RadioHoldState,
  held: boolean,
  dt: number,
  thresholdSec = RADIO_HOLD_THRESHOLD_SEC
): { triggerSwitch: boolean; shortTap: boolean; progress01: number } {
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const thresh = Math.max(0.1, thresholdSec);

  if (held) {
    state.holding = true;
    state.holdSec += safeDt;
    if (!state.triggeredThisHold && state.holdSec >= thresh) {
      state.triggeredThisHold = true;
      return {
        triggerSwitch: true,
        shortTap: false,
        progress01: 1,
      };
    }
    return {
      triggerSwitch: false,
      shortTap: false,
      progress01: state.triggeredThisHold ? 1 : Math.min(1, state.holdSec / thresh),
    };
  }

  const wasHolding = state.holding;
  const shortTap = wasHolding && !state.triggeredThisHold && state.holdSec > 0;
  state.holding = false;
  state.holdSec = 0;
  state.triggeredThisHold = false;
  return {
    triggerSwitch: false,
    shortTap,
    progress01: 0,
  };
}

export const FALLBACK_RADIO_CATALOG: RadioCatalog = {
  stations: [
    {
      id: 'emisora1',
      name: 'emisora1',
      tracks: [
        {
          id: 'emisora1/cancion1',
          folderName: 'cancion1',
          title: 'Rotten Klapz - Rkviruz',
          audioFileName: 'Rotten Klapz - Rkviruz.mp3',
          audioUrl: '/Radio/emisora1/cancion1/Rotten%20Klapz%20-%20Rkviruz.mp3',
          coverUrl: '/Radio/emisora1/cancion1/cover.jpeg',
          subtitleUrl: '/Radio/emisora1/cancion1/subtitulos.lrc',
        },
      ],
    },
    { id: 'emisora2', name: 'emisora2', tracks: [] },
    { id: 'emisora3', name: 'emisora3', tracks: [] },
  ],
};
