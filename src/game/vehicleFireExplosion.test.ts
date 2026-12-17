import assert from 'node:assert/strict';
import test from 'node:test';
import { latToZ, lngToX, metersXZToLatLng } from './geo';
import {
  computeExplosionBlastForDistance,
  detonateVehicleExplosion,
  EXPLOSION_LETHAL_RADIUS_M,
  EXPLOSION_MAX_RADIUS_M,
  igniteVehicle,
  stepBurningVehicles,
  VEHICLE_FIRE_DURATION_SEC,
} from './vehicleFireExplosion';
import {
  createInitialPedestrians,
  createInitialPlayer,
  createInitialVehicles,
  VEHICLE_SPECS,
} from './worldInit';

test('Vehicle durability specs are substantially higher than baseline', () => {
  assert.ok(VEHICLE_SPECS.sedan.hp >= 260);
  assert.ok(VEHICLE_SPECS.taxi.hp >= 260);
  assert.ok(VEHICLE_SPECS.police.hp >= 350);
  assert.ok(VEHICLE_SPECS.suv.hp >= 380);
  assert.ok(VEHICLE_SPECS.chiva.hp >= 550);
  assert.ok(VEHICLE_SPECS.moto.hp >= 150);
});

test('computeExplosionBlastForDistance scales continuously from lethal up close down to 1 HP & minimal push at outer limit', () => {
  const lethal = computeExplosionBlastForDistance(1.2, 100);
  assert.equal(lethal.hit, true);
  assert.equal(lethal.damage, 100);
  assert.ok(lethal.knockSpeed >= 12);

  const mid = computeExplosionBlastForDistance(8.5, 100);
  assert.equal(mid.hit, true);
  assert.ok(mid.damage > 1 && mid.damage < 100);
  assert.ok(mid.knockSpeed > 2 && mid.knockSpeed < lethal.knockSpeed);

  const edge = computeExplosionBlastForDistance(EXPLOSION_MAX_RADIUS_M, 100);
  assert.equal(edge.hit, true);
  assert.equal(edge.damage, 1);
  assert.ok(edge.knockSpeed > 0.5 && edge.knockSpeed < 2.2);

  const out = computeExplosionBlastForDistance(EXPLOSION_MAX_RADIUS_M + 0.5, 100);
  assert.equal(out.hit, false);
  assert.equal(out.damage, 0);
  assert.equal(out.knockSpeed, 0);
});

test('Vehicle at 0 HP catches fire for 5 seconds and kills occupant inside upon detonation', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  const car = vehicles.find((v) => v.kind === 'sedan')!;
  car.occupiedBy = 'player';
  player.vehicleId = car.id;
  player.lat = car.lat;
  player.lng = car.lng;
  car.hp = 0;

  let ignited = 0;
  let exploded = 0;
  // First step ignites the car and starts 5s countdown
  stepBurningVehicles(vehicles, player, peds, 0.05, {
    onIgnite: (v) => {
      if (v.id === car.id) ignited++;
    },
  });
  assert.equal(ignited, 1);
  assert.equal(car.onFire, true);
  assert.equal(car.exploded ?? false, false);
  assert.equal(car.fireTimer, VEHICLE_FIRE_DURATION_SEC);

  // Burn for 4.9 seconds -> still burning, player still alive
  for (let i = 0; i < 49; i++) {
    stepBurningVehicles(vehicles, player, peds, 0.1, {
      onExplosion: () => exploded++,
    });
  }
  assert.equal(car.onFire, true);
  assert.equal(exploded, 0);
  assert.ok(player.hp > 0);
  assert.equal(player.vehicleId, car.id);

  // Crossing 5.0 seconds triggers explosion and kills occupant inside
  stepBurningVehicles(vehicles, player, peds, 0.25, {
    onExplosion: () => exploded++,
  });
  assert.equal(exploded, 1);
  assert.equal(car.onFire, false);
  assert.equal(car.exploded, true);
  assert.equal(player.hp, 0);
  assert.equal(player.vehicleId, null);
  assert.ok(player.ragdoll && player.ragdoll.phase !== 'none');
});

test('Explosion near player outside vehicle triggers outward ragdoll launch scaled by proximity', () => {
  const vehicles = createInitialVehicles();
  const car = vehicles.find((v) => v.kind === 'taxi')!;
  car.hp = 0;
  igniteVehicle(car);

  const cx = lngToX(car.lng);
  const cz = latToZ(car.lat);

  // Case A: right next to exploding vehicle (inside lethal radius) -> instant death + ragdoll away
  const closePlayer = createInitialPlayer();
  closePlayer.vehicleId = null;
  const closeLL = metersXZToLatLng(cx + (EXPLOSION_LETHAL_RADIUS_M - 0.5), cz);
  closePlayer.lat = closeLL.lat;
  closePlayer.lng = closeLL.lng;
  const peds = createInitialPedestrians();

  const evClose = detonateVehicleExplosion(car, vehicles, closePlayer, peds);
  assert.ok(evClose);
  assert.equal(evClose!.playerBlastHit, true);
  assert.equal(closePlayer.hp, 0);
  assert.ok(closePlayer.ragdoll && closePlayer.ragdoll.phase !== 'none');
  const closePushX = closePlayer.ragdoll!.pos[0] - closePlayer.ragdoll!.prev[0];
  assert.ok(closePushX > 0.05, 'Ragdoll should be pushed outward (+X) away from blast');

  // Case B: at outer edge (16m away) -> loses exactly 1 HP and gets minimal ragdoll nudge
  const car2 = vehicles.find((v) => v.kind === 'suv')!;
  car2.hp = 0;
  igniteVehicle(car2);
  const c2x = lngToX(car2.lng);
  const c2z = latToZ(car2.lat);

  const farPlayer = createInitialPlayer();
  farPlayer.vehicleId = null;
  const startHp = farPlayer.hp;
  const farLL = metersXZToLatLng(c2x + EXPLOSION_MAX_RADIUS_M - 0.05, c2z);
  farPlayer.lat = farLL.lat;
  farPlayer.lng = farLL.lng;

  const evFar = detonateVehicleExplosion(car2, vehicles, farPlayer, peds);
  assert.ok(evFar);
  assert.equal(evFar!.playerBlastHit, true);
  assert.equal(evFar!.playerBlastDamage, 1);
  assert.equal(farPlayer.hp, startHp - 1);
  assert.ok(farPlayer.ragdoll && farPlayer.ragdoll.phase !== 'none');
  const farPushX = farPlayer.ragdoll!.pos[0] - farPlayer.ragdoll!.prev[0];
  assert.ok(farPushX > 0);
  assert.ok(farPushX < closePushX, 'Outer-edge push must be smaller than close-range blast');
});
