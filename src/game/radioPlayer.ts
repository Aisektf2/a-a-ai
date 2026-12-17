import {
  createStationBroadcastState,
  FALLBACK_RADIO_CATALOG,
  getNextStationIndex,
  pickRandomTrack,
  RADIO_TRACK_GAP_SEC,
  stepStationBroadcastState,
  type RadioCatalog,
  type RadioHudState,
  type RadioStation,
  type RadioTrack,
  type RadioWheelStationSlot,
  type StationBroadcastState,
} from './radio';
import { getDefaultAudioSettings, type AudioSettings } from './settings';

export class RadioPlayer {
  private stations: RadioStation[] = FALLBACK_RADIO_CATALOG.stations;
  private stationIndex = 0;
  private currentTrack: RadioTrack | null = null;
  private broadcasts = new Map<string, StationBroadcastState>();
  private durationByTrackId = new Map<string, number>();
  private probedUrls = new Set<string>();
  private audio: HTMLAudioElement | null = null;
  private playbackActive = false;
  private sessionActive = false;
  private audioSettings: AudioSettings = getDefaultAudioSettings();
  private holdProgress01 = 0;
  private isPlayingAudio = false;
  private playPending = false;
  private loadedSrc = '';
  private pendingSeekSec: number | null = null;

  constructor() {
    this.ensureAudio();
    this.ensureBroadcastsInitialized();
    const activeBroadcast = this.getActiveBroadcast();
    this.currentTrack = activeBroadcast && !activeBroadcast.inGap ? activeBroadcast.currentTrack : null;
  }

  private ensureAudio(): HTMLAudioElement | null {
    if (this.audio) return this.audio;
    if (typeof Audio === 'undefined') return null;

    const el = new Audio();
    el.preload = 'auto';
    el.loop = false;

    el.addEventListener('loadedmetadata', () => {
      this.captureDurationFromElement(el);
      this.applyPendingSeek(el);
    });
    el.addEventListener('canplay', () => {
      this.captureDurationFromElement(el);
      this.applyPendingSeek(el);
    });
    el.addEventListener('ended', () => {
      this.isPlayingAudio = false;
      this.playPending = false;
      const b = this.getActiveBroadcast();
      if (b && b.currentTrack) {
        const dur = Number.isFinite(el.duration) && el.duration > 0.5 ? el.duration : b.durationSec;
        b.durationSec = dur;
        b.positionSec = dur;
        b.inGap = true;
        b.gapRemainingSec = RADIO_TRACK_GAP_SEC;
      }
      this.currentTrack = null;
    });
    el.addEventListener('play', () => {
      this.isPlayingAudio = true;
    });
    el.addEventListener('playing', () => {
      this.isPlayingAudio = true;
      this.playPending = false;
      this.applyPendingSeek(el);
    });
    el.addEventListener('pause', () => {
      this.isPlayingAudio = false;
      this.playPending = false;
    });
    el.addEventListener('error', () => {
      this.isPlayingAudio = false;
      this.playPending = false;
    });

    this.audio = el;
    this.syncVolume();
    return el;
  }

  private captureDurationFromElement(el: HTMLAudioElement): void {
    if (!this.currentTrack) return;
    if (Number.isFinite(el.duration) && el.duration > 0.5) {
      this.durationByTrackId.set(this.currentTrack.id, el.duration);
      const b = this.broadcasts.get(this.getCurrentStationId());
      if (b && b.currentTrack?.id === this.currentTrack.id) {
        b.durationSec = el.duration;
      }
    }
  }

  private applyPendingSeek(el: HTMLAudioElement): void {
    if (this.pendingSeekSec === null) return;
    if (el.readyState < 1) return;

    const dur = Number.isFinite(el.duration) && el.duration > 0.5 ? el.duration : null;
    const targetSec =
      dur !== null
        ? Math.max(0, Math.min(this.pendingSeekSec, Math.max(0, dur - 0.15)))
        : Math.max(0, this.pendingSeekSec);

    this.pendingSeekSec = null;
    if (Math.abs(el.currentTime - targetSec) > 0.3) {
      try {
        el.currentTime = targetSec;
      } catch {
        // Ignore seek errors on unready streams
      }
    }
  }

  private getDurationLookup = (trackId: string): number | undefined => {
    return this.durationByTrackId.get(trackId);
  };

  private getActiveBroadcast(): StationBroadcastState | null {
    const stationId = this.getCurrentStationId();
    return this.broadcasts.get(stationId) ?? null;
  }

  private ensureBroadcastsInitialized(): void {
    for (const station of this.stations) {
      if (!this.broadcasts.has(station.id)) {
        this.broadcasts.set(
          station.id,
          createStationBroadcastState(station, this.getDurationLookup)
        );
      }
    }
  }

  private preloadTrackDurations(stations: ReadonlyArray<RadioStation>): void {
    if (typeof Audio === 'undefined') return;
    for (const station of stations) {
      for (const track of station.tracks) {
        if (this.durationByTrackId.has(track.id) || this.probedUrls.has(track.audioUrl)) {
          continue;
        }
        this.probedUrls.add(track.audioUrl);
        try {
          const probe = new Audio();
          probe.preload = 'metadata';
          probe.addEventListener(
            'loadedmetadata',
            () => {
              if (Number.isFinite(probe.duration) && probe.duration > 0.5) {
                this.durationByTrackId.set(track.id, probe.duration);
                const b = this.broadcasts.get(station.id);
                if (b && b.currentTrack?.id === track.id) {
                  b.durationSec = probe.duration;
                }
              }
              probe.removeAttribute('src');
            },
            { once: true }
          );
          probe.src = track.audioUrl;
        } catch {
          // Ignore probe errors
        }
      }
    }
  }

  startNewSession(): void {
    this.sessionActive = true;
    this.broadcasts.clear();
    for (const station of this.stations) {
      this.broadcasts.set(
        station.id,
        createStationBroadcastState(station, this.getDurationLookup)
      );
    }
    const active = this.getActiveBroadcast();
    this.currentTrack = active && !active.inGap ? active.currentTrack : null;
    this.pendingSeekSec = active && !active.inGap ? active.positionSec : null;
    this.loadedSrc = '';
    this.playPending = false;
    if (this.playbackActive) {
      this.syncPlayback(true);
    }
  }

  stepGlobalBroadcast(realDtSec: number): void {
    if (!this.sessionActive) {
      this.sessionActive = true;
    }
    this.ensureBroadcastsInitialized();
    const dt = Number.isFinite(realDtSec) && realDtSec > 0 ? realDtSec : 0;
    const activeStationId = this.getCurrentStationId();

    for (const station of this.stations) {
      const b = this.broadcasts.get(station.id);
      if (!b) continue;

      const isActivelyPlayingAudio =
        station.id === activeStationId &&
        this.playbackActive &&
        Boolean(this.audio) &&
        !this.audio!.paused &&
        this.audio!.readyState >= 1 &&
        !b.inGap &&
        Boolean(b.currentTrack) &&
        this.loadedSrc === b.currentTrack?.audioUrl &&
        this.pendingSeekSec === null;

      if (isActivelyPlayingAudio && this.audio) {
        if (Number.isFinite(this.audio.duration) && this.audio.duration > 0.5 && b.currentTrack) {
          this.durationByTrackId.set(b.currentTrack.id, this.audio.duration);
          b.durationSec = this.audio.duration;
        }
        b.positionSec = Math.max(0, this.audio.currentTime);
      } else {
        const changed = stepStationBroadcastState(
          b,
          station.tracks,
          dt,
          this.getDurationLookup,
          Math.random
        );
        if (station.id === activeStationId) {
          const desiredTrack = b.inGap ? null : b.currentTrack;
          const prevTrackId = this.currentTrack?.id ?? null;
          const nextTrackId = desiredTrack?.id ?? null;
          if (changed || prevTrackId !== nextTrackId) {
            this.currentTrack = desiredTrack;
            this.pendingSeekSec = b.inGap ? null : b.positionSec;
            if (this.playbackActive) {
              this.syncPlayback(changed);
            }
          }
        }
      }
    }
  }

  async loadCatalog(): Promise<void> {
    if (typeof fetch !== 'function') return;
    try {
      const res = await fetch('/api/radio/stations', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<RadioCatalog>;
      if (!Array.isArray(data.stations) || data.stations.length === 0) return;

      const prevStationId = this.stations[this.stationIndex]?.id ?? null;
      this.stations = data.stations;
      this.preloadTrackDurations(this.stations);

      const nextBroadcasts = new Map<string, StationBroadcastState>();
      for (const station of this.stations) {
        const prevB = this.broadcasts.get(station.id);
        if (prevB) {
          const matchingTrack = prevB.currentTrack
            ? station.tracks.find((t) => t.id === prevB.currentTrack?.id) ?? null
            : null;
          if (matchingTrack) {
            nextBroadcasts.set(station.id, {
              ...prevB,
              currentTrack: matchingTrack,
              durationSec: this.durationByTrackId.get(matchingTrack.id) ?? prevB.durationSec,
            });
            continue;
          }
          if (station.tracks.length === 0) {
            nextBroadcasts.set(station.id, {
              stationId: station.id,
              currentTrack: null,
              positionSec: 0,
              durationSec: prevB.durationSec,
              inGap: false,
              gapRemainingSec: 0,
            });
            continue;
          }
        }
        nextBroadcasts.set(
          station.id,
          createStationBroadcastState(station, this.getDurationLookup)
        );
      }
      this.broadcasts = nextBroadcasts;

      const foundIdx = prevStationId
        ? this.stations.findIndex((s) => s.id === prevStationId)
        : -1;
      this.stationIndex = foundIdx >= 0 ? foundIdx : 0;

      const activeBroadcast = this.getActiveBroadcast();
      if (!activeBroadcast) {
        this.currentTrack = null;
        this.stopAudio();
        return;
      }

      const prevUrl = this.currentTrack?.audioUrl ?? '';
      this.currentTrack = activeBroadcast.inGap ? null : activeBroadcast.currentTrack;
      if ((this.currentTrack?.audioUrl ?? '') !== prevUrl) {
        this.loadedSrc = '';
        this.pendingSeekSec = activeBroadcast.inGap ? null : activeBroadcast.positionSec;
      }

      this.syncPlayback();
    } catch {
      // Keep fallback catalog when offline
    }
  }

  applyAudioSettings(settings: AudioSettings): void {
    this.audioSettings = { ...settings };
    this.syncVolume();
  }

  isPlaybackActive(): boolean {
    return this.playbackActive;
  }

  setPlaybackActive(active: boolean): void {
    if (this.playbackActive === active) {
      if (active) {
        const audio = this.ensureAudio();
        if (audio && audio.paused && !this.playPending && this.currentTrack) {
          this.syncPlayback();
        }
      }
      return;
    }

    this.playbackActive = active;
    if (!active) {
      this.playPending = false;
      const b = this.getActiveBroadcast();
      if (b && this.audio && !this.audio.paused && this.audio.readyState >= 1) {
        b.positionSec = Math.max(0, this.audio.currentTime);
      }
      this.pendingSeekSec = null;
      if (this.audio && !this.audio.paused) {
        this.audio.pause();
      }
    } else {
      const b = this.getActiveBroadcast();
      this.currentTrack = b && !b.inGap ? b.currentTrack : null;
      this.pendingSeekSec = b && !b.inGap ? b.positionSec : null;
      this.syncPlayback(false);
    }
  }

  unlockFromGesture(): void {
    if (!this.playbackActive) return;
    const audio = this.ensureAudio();
    if (audio && audio.paused && !this.playPending && this.currentTrack) {
      this.syncPlayback();
    }
  }

  setHoldProgress(progress01: number): void {
    this.holdProgress01 = Math.max(0, Math.min(1, progress01));
  }

  getStations(): ReadonlyArray<RadioStation> {
    return this.stations;
  }

  getCurrentStationId(): string {
    return this.stations[this.stationIndex]?.id ?? 'emisora1';
  }

  getCurrentPositionSec(): number {
    const b = this.getActiveBroadcast();
    if (
      b &&
      this.playbackActive &&
      this.audio &&
      !this.audio.paused &&
      this.audio.readyState >= 1
    ) {
      return this.audio.currentTime;
    }
    return b?.positionSec ?? 0;
  }

  getWheelSlots(): RadioWheelStationSlot[] {
    this.ensureBroadcastsInitialized();
    return this.stations.map((station) => {
      const b = this.broadcasts.get(station.id);
      const track = b?.currentTrack ?? pickRandomTrack(station.tracks, null);
      return {
        id: station.id,
        name: station.name,
        trackTitle: track?.title ?? null,
        coverUrl: track?.coverUrl ?? null,
      };
    });
  }

  switchToStation(stationId: string): RadioStation | null {
    const idx = this.stations.findIndex((s) => s.id === stationId);
    if (idx < 0) return null;
    this.ensureBroadcastsInitialized();

    const prevId = this.getCurrentStationId();
    if (prevId !== stationId) {
      const prevB = this.broadcasts.get(prevId);
      if (prevB && this.audio && !this.audio.paused && this.audio.readyState >= 1) {
        prevB.positionSec = Math.max(0, this.audio.currentTime);
      }
    }

    this.stationIndex = idx;
    const station = this.stations[idx];
    const b = this.broadcasts.get(station.id);
    this.currentTrack = b && !b.inGap ? b.currentTrack : null;
    this.pendingSeekSec = b && !b.inGap ? b.positionSec : null;
    if (prevId !== station.id) {
      this.loadedSrc = '';
    }
    this.syncPlayback(prevId !== station.id);
    return station;
  }

  switchToNextStation(): RadioStation | null {
    if (this.stations.length === 0) return null;
    const nextIdx = getNextStationIndex(this.stations, this.stationIndex);
    const nextStation = this.stations[nextIdx];
    return nextStation ? this.switchToStation(nextStation.id) : null;
  }

  getHudState(): RadioHudState | null {
    const station = this.stations[this.stationIndex];
    if (!station) return null;
    const b = this.broadcasts.get(station.id);
    const displayTrack = this.currentTrack ?? b?.currentTrack ?? null;
    return {
      stationId: station.id,
      stationName: station.name,
      stationIndex: this.stationIndex,
      stationCount: this.stations.length,
      trackId: displayTrack?.id ?? null,
      trackTitle: displayTrack?.title ?? null,
      coverUrl: displayTrack?.coverUrl ?? null,
      isPlaying: this.isPlayingAudio,
      holdProgress01: this.holdProgress01,
    };
  }

  dispose(): void {
    this.playbackActive = false;
    this.playPending = false;
    this.pendingSeekSec = null;
    this.stopAudio();
    this.audio = null;
  }

  private stopAudio(): void {
    if (!this.audio) return;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.loadedSrc = '';
    this.isPlayingAudio = false;
  }

  private syncVolume(): void {
    if (!this.audio) return;
    const vol = this.audioSettings.muted
      ? 0
      : Math.max(
          0,
          Math.min(1, this.audioSettings.masterVolume * this.audioSettings.radioVolume * 0.85)
        );
    this.audio.volume = vol;
    this.audio.muted = this.audioSettings.muted;
  }

  private syncPlayback(forceRestart = false): void {
    const audio = this.ensureAudio();
    if (!audio) return;
    this.syncVolume();

    if (!this.currentTrack) {
      this.stopAudio();
      return;
    }

    if (this.loadedSrc !== this.currentTrack.audioUrl || forceRestart || !audio.src) {
      this.loadedSrc = this.currentTrack.audioUrl;
      audio.src = this.currentTrack.audioUrl;
      audio.currentTime = 0;
      this.playPending = false;
    }

    if (!this.playbackActive) {
      if (!audio.paused) {
        audio.pause();
      }
      return;
    }

    this.applyPendingSeek(audio);

    if (audio.paused && !this.playPending) {
      this.playPending = true;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        void playPromise
          .then(() => {
            this.playPending = false;
            this.isPlayingAudio = !audio.paused;
            this.applyPendingSeek(audio);
          })
          .catch(() => {
            this.playPending = false;
            this.isPlayingAudio = false;
          });
      } else {
        this.playPending = false;
      }
    }
  }
}
