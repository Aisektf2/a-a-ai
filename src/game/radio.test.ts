import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  createRadioHoldState,
  createStationBroadcastState,
  extractTrackTitleFromFilename,
  getNextStationIndex,
  naturalCompare,
  pickRandomTrack,
  selectStationFromWheelVector,
  stepRadioHold,
  stepStationBroadcastState,
  type RadioTrack,
} from './radio';
import { resolveRadioRoot, scanRadioDirectory } from './radioCatalog';

function makeTrack(id: string, title = id): RadioTrack {
  return {
    id,
    folderName: id,
    title,
    audioFileName: `${title}.mp3`,
    audioUrl: `/Radio/emisora1/${id}/${title}.mp3`,
    coverUrl: `/Radio/emisora1/${id}/cover.jpeg`,
    subtitleUrl: null,
  };
}

test('extractTrackTitleFromFilename strips only the file extension', () => {
  assert.equal(
    extractTrackTitleFromFilename('Rotten Klapz - Rkviruz.mp3'),
    'Rotten Klapz - Rkviruz'
  );
  assert.equal(extractTrackTitleFromFilename('Tema 01.wav'), 'Tema 01');
});

test('naturalCompare orders emisora and cancion folders numerically', () => {
  const sorted = ['cancion10', 'cancion2', 'cancion1', 'cancion3'].sort(naturalCompare);
  assert.deepEqual(sorted, ['cancion1', 'cancion2', 'cancion3', 'cancion10']);
});

test('pickRandomTrack selects randomly without repeating the current track when multiple exist', () => {
  const tracks = [makeTrack('c1'), makeTrack('c2'), makeTrack('c3')];
  for (let r = 0; r < 10; r++) {
    const picked = pickRandomTrack(tracks, 'c2', () => r / 10);
    assert.ok(picked);
    assert.notEqual(picked.id, 'c2');
  }
  assert.equal(pickRandomTrack([], null), null);
  assert.equal(pickRandomTrack([tracks[0]], tracks[0].id)?.id, 'c1');
});

test('getNextStationIndex cycles cleanly across stations', () => {
  const stations = [{ id: 'emisora1' }, { id: 'emisora2' }, { id: 'emisora3' }];
  assert.equal(getNextStationIndex(stations, 0), 1);
  assert.equal(getNextStationIndex(stations, 1), 2);
  assert.equal(getNextStationIndex(stations, 2), 0);
});

test('selectStationFromWheelVector maps right stick directions to emisora1, emisora2, emisora3', () => {
  const stations = [{ id: 'emisora1' }, { id: 'emisora2' }, { id: 'emisora3' }];
  // Neutral / deadzone returns fallback
  assert.equal(selectStationFromWheelVector(0.05, 0.05, stations, 'emisora2', 0.2), 'emisora2');
  // Up -> emisora1 (-90 deg)
  assert.equal(selectStationFromWheelVector(0, -1, stations, 'emisora2', 0.2), 'emisora1');
  // Bottom-right -> emisora2 (+30 deg)
  assert.equal(selectStationFromWheelVector(0.86, 0.5, stations, 'emisora1', 0.2), 'emisora2');
  // Bottom-left -> emisora3 (+150 deg)
  assert.equal(selectStationFromWheelVector(-0.86, 0.5, stations, 'emisora1', 0.2), 'emisora3');
});

test('stepRadioHold distinguishes short tap (headlights) from hold (radio station switch)', () => {
  const hold = createRadioHoldState();

  // Short press + release -> shortTap, no station switch
  let res = stepRadioHold(hold, true, 0.12, 0.45);
  assert.equal(res.triggerSwitch, false);
  assert.equal(res.shortTap, false);
  assert.ok(res.progress01 > 0 && res.progress01 < 1);

  res = stepRadioHold(hold, false, 0.016, 0.45);
  assert.equal(res.triggerSwitch, false);
  assert.equal(res.shortTap, true);
  assert.equal(res.progress01, 0);

  // Hold past threshold -> triggerSwitch once, no shortTap on release
  stepRadioHold(hold, true, 0.25, 0.45);
  res = stepRadioHold(hold, true, 0.25, 0.45);
  assert.equal(res.triggerSwitch, true);
  assert.equal(res.shortTap, false);
  assert.equal(res.progress01, 1);

  // Continuing to hold does not re-trigger rapidly
  res = stepRadioHold(hold, true, 0.2, 0.45);
  assert.equal(res.triggerSwitch, false);

  // Releasing after switch does not fire shortTap
  res = stepRadioHold(hold, false, 0.016, 0.45);
  assert.equal(res.triggerSwitch, false);
  assert.equal(res.shortTap, false);
});

test('scanRadioDirectory finds emisora1, emisora2, emisora3 and test track in emisora1/cancion1', () => {
  const radioRoot = resolveRadioRoot(path.resolve('.'));
  const catalog = scanRadioDirectory(radioRoot);
  assert.deepEqual(
    catalog.stations.map((s) => s.name),
    ['emisora1', 'emisora2', 'emisora3']
  );
  assert.equal(catalog.stations[0].tracks.length, 1);
  assert.equal(catalog.stations[0].tracks[0].title, 'Rotten Klapz - Rkviruz');
  assert.equal(
    catalog.stations[0].tracks[0].audioUrl,
    '/Radio/emisora1/cancion1/Rotten%20Klapz%20-%20Rkviruz.mp3'
  );
  assert.equal(catalog.stations[0].tracks[0].coverUrl, '/Radio/emisora1/cancion1/cover.jpeg');
  assert.equal(catalog.stations[0].tracks[0].subtitleUrl, '/Radio/emisora1/cancion1/subtitulos.lrc');
  assert.equal(catalog.stations[1].tracks.length, 0);
  assert.equal(catalog.stations[2].tracks.length, 0);
});

test('global station broadcast timeline advances continuously and switches random tracks after duration + gap', () => {
  const tracks = [makeTrack('c1'), makeTrack('c2'), makeTrack('c3')];
  const durations: Record<string, number> = { c1: 10, c2: 12, c3: 15 };
  const state = createStationBroadcastState(
    { id: 'emisora1', name: 'emisora1', tracks },
    (id) => durations[id],
    () => 0
  );
  assert.equal(state.currentTrack?.id, 'c1');
  assert.equal(state.positionSec, 0);
  assert.equal(state.durationSec, 10);

  // Advances 6s while player is on foot -> song already at 6s upon entering vehicle
  let changed = stepStationBroadcastState(state, tracks, 6, (id) => durations[id], () => 0.4);
  assert.equal(changed, false);
  assert.equal(state.positionSec, 6);
  assert.equal(state.inGap, false);

  // Crosses end of 10s track into 0.65s inter-track gap
  changed = stepStationBroadcastState(state, tracks, 4.2, (id) => durations[id], () => 0.4);
  assert.equal(changed, false);
  assert.equal(state.inGap, true);
  assert.ok(Math.abs(state.gapRemainingSec - 0.45) < 1e-6);

  // Finishes gap and starts a different random track at elapsed offset 1.55s
  changed = stepStationBroadcastState(state, tracks, 2.0, (id) => durations[id], () => 0.4);
  assert.equal(changed, true);
  assert.equal(state.inGap, false);
  assert.notEqual(state.currentTrack?.id, 'c1');
  assert.ok(Math.abs(state.positionSec - 1.55) < 1e-6);
});
