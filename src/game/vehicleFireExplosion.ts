import {
  CALDAS_URBAN_BOUNDS,
  latToZ,
  lngToX,
  metersXZToLatLng,
  surfaceHeightAtXZ,
} from './geo';
import { triggerRagdoll } from './ragdollPhysics';
import type { Pedestrian, PlayerState, Vehicle } from './types';
import { triggerDriverlessCoasting } from './vehicleImpactPhysics';

/** Seconds a vehicle burns at 0 HP before exploding */
export const VEHICLE_FIRE_DURATION_SEC = 5.0;

/** Distance from explosion center within which entities suffer instant direct death */
export const EXPLOSION_LETHAL_RADIUS_M = 2.8;

/** Outer radius beyond which explosion deals no damage or blast push */
export const EXPLOSION_MAX_RADIUS_M = 16.0;

export interface ExplosionBlastSample {
  hit: boolean;
  damage: number;
  knockSpeed: number;
  knockUp: number;
  holdSec: number;
  impactStrength: number;
}

export interface VehicleExplosionEvent {
  vehicle: Vehicle;
  x: number;
  y: number;
  z: number;
  playerInsideKilled: boolean;
  playerBlastHit: boolean;
  playerBlastDamage: number;
}

export interface FireExplosionCallbacks {
  onIgnite?: (v: Vehicle) => void;
  onExplosion?: (ev: VehicleExplosionEvent) => void;
  rng?: () => number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Computes distance-scaled damage and ragdoll launch impulse for an explosion.
 * Smoothly spans from lethal core damage (`maxHp`) down to `1` HP and minimal push
 * at the outer blast limit (`EXPLOSION_MAX_RADIUS_M`).
 */
export function computeExplosionBlastForDistance(
  distM: number,
  maxHp = 100
): ExplosionBlastSample {
  if (!Number.isFinite(distM) || distM > EXPLOSION_MAX_RADIUS_M) {
    return {
      hit: false,
      damage: 0,
      knockSpeed: 0,
      knockUp: 0,
      holdSec: 0,
      impactStrength: 0,
    };
  }

  const clampedMaxHp = Math.max(1, Math.round(maxHp));
  if (distM <= EXPLOSION_LETHAL_RADIUS_M) {
    return {
      hit: true,
      damage: clampedMaxHp,
      knockSpeed: 14.0,
      knockUp: 5.4,
      holdSec: 1.25,
      impactStrength: 10.5,
    };
  }

  const u = clamp(
    (distM - EXPLOSION_LETHAL_RADIUS_M) / (EXPLOSION_MAX_RADIUS_M - EXPLOSION_LETHAL_RADIUS_M),
    0,
    1
  );
  const dmgFalloff = Math.pow(1 - u, 2.35);
  const pushFalloff = Math.pow(1 - u, 1.55);

  const damage = Math.max(1, Math.round(1 + (clampedMaxHp - 1) * dmgFalloff));
  const knockSpeed = 1.6 + 11.8 * pushFalloff;
  const knockUp = 0.55 + 4.4 * pushFalloff;
  const holdSec = 0.35 + 0.8 * pushFalloff;
  const impactStrength = 2.2 + 7.8 * pushFalloff;

  return {
    hit: true,
    damage,
    knockSpeed,
    knockUp,
    holdSec,
    impactStrength,
  };
}

/**
 * Transitions a wrecked (0 HP) vehicle into the 5-second burning state prior to detonation.
 */
export function igniteVehicle(v: Vehicle): boolean {
  if (v.exploded || v.onFire || v.waterDamaged) return false;
  v.hp = 0;
  v.onFire = true;
  v.fireTimer = VEHICLE_FIRE_DURATION_SEC;
  v.sirenOn = false;
  v.hitFlash = Math.max(v.hitFlash, 0.9);
  v.frontDamage = Math.max(v.frontDamage, 0.72);
  if (v.occupiedBy === 'npc') {
    v.aiWaitTimer = 0;
  }
  return true;
}

/**
 * Detonates a vehicle immediately, killing anyone still inside and blasting/damaging
 * nearby players, pedestrians, and neighboring vehicles using the 12-node Verlet ragdoll system.
 */
export function detonateVehicleExplosion(
  v: Vehicle,
  vehicles: Vehicle[],
  player: PlayerState,
  peds: Pedestrian[],
  callbacks?: FireExplosionCallbacks
): VehicleExplosionEvent | null {
  if (v.exploded) return null;

  const rng = callbacks?.rng ?? Math.random;
  v.exploded = true;
  v.onFire = false;
  v.fireTimer = 0;
  v.hp = 0;
  v.sirenOn = false;
  v.frontDamage = 1;
  v.rearDamage = 1;
  v.sideDamage = 1;
  v.brokenWindows = { front: true, rear: true, left: true, right: true };
  v.hitFlash = 1;

  // Hull shock-wave hop
  v.verticalVel = Math.max(v.verticalVel ?? 0, 2.8);
  v.pitchVel = clamp((v.pitchVel ?? 0) + (rng() > 0.5 ? 2.1 : -2.1), -5, 5);
  v.rollVel = clamp((v.rollVel ?? 0) + (rng() > 0.5 ? 1.9 : -1.9), -5, 5);
  v.impactShudder = 1.0;

  if (v.occupiedBy === 'npc') {
    v.driverHp = 0;
    v.driverDead = true;
    v.occupiedBy = 'none';
    triggerDriverlessCoasting(v, -1);
  }

  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const vy = surfaceHeightAtXZ(vx, vz) + (v.verticalY ?? 0) + 0.55;

  let playerInsideKilled = false;
  let playerBlastHit = false;
  let playerBlastDamage = 0;

  if (player.vehicleId === v.id) {
    playerInsideKilled = true;
    playerBlastHit = true;
    playerBlastDamage = Math.max(1, player.hp);
    player.vehicleId = null;
    player.hp = 0;
    player.hitFlash = 1;
    player.swimming = false;

    const ejectAng = v.heading + Math.PI * 0.42;
    const ux = Math.cos(ejectAng);
    const uz = Math.sin(ejectAng);
    const exitLL = metersXZToLatLng(vx + ux * (v.widthM * 0.5 + 0.65), vz + uz * (v.widthM * 0.5 + 0.65));
    player.lat = clamp(exitLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(exitLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = ejectAng;
    player.speed = 6.5;
    player.knockTimer = 6.0;
    player.verticalY = (v.verticalY ?? 0) + 0.45;

    triggerRagdoll(
      player,
      {
        vx: ux * 7.8,
        vy: 5.2,
        vz: uz * 7.8,
        spinRate: 4.5,
        impactZone: 'chest',
        impactDirX: ux,
        impactDirY: 0.4,
        impactDirZ: uz,
        impactStrength: 10.5,
        startVertY: player.verticalY,
        holdDurationSec: 60,
        alive: false,
        rng,
      },
      surfaceHeightAtXZ
    );
  } else if (player.hp > 0) {
    const px = lngToX(player.lng);
    const pz = latToZ(player.lat);
    const dx = px - vx;
    const dz = pz - vz;
    const dist = Math.hypot(dx, dz);
    const blast = computeExplosionBlastForDistance(dist, player.maxHp);

    if (blast.hit) {
      playerBlastHit = true;
      playerBlastDamage = blast.damage;
      player.hp = Math.max(0, player.hp - blast.damage);
      player.hitFlash = 1;

      const invD = dist > 0.05 ? 1 / dist : 0;
      const ux = dist > 0.05 ? dx * invD : -Math.sin(v.heading);
      const uz = dist > 0.05 ? dz * invD : Math.cos(v.heading);

      let playerOtherVeh: Vehicle | null = null;
      if (player.vehicleId !== null) {
        for (let vi = 0; vi < vehicles.length; vi++) {
          if (vehicles[vi].id === player.vehicleId) {
            playerOtherVeh = vehicles[vi];
            break;
          }
        }
      }

      if (playerOtherVeh) {
        // Blast pushes/damages adjacent vehicle; if fatal or high shock on moto, launch player via ragdoll
        playerOtherVeh.hp = Math.max(0, playerOtherVeh.hp - Math.round(blast.damage * 1.45));
        playerOtherVeh.hitFlash = 1;
        playerOtherVeh.impactShudder = 1.0;
        const oFwdX = Math.cos(playerOtherVeh.heading);
        const oFwdZ = Math.sin(playerOtherVeh.heading);
        const oRightX = -oFwdZ;
        const oRightZ = oFwdX;
        const pushSpd = blast.knockSpeed * 0.55;
        playerOtherVeh.speed += (ux * oFwdX + uz * oFwdZ) * pushSpd;
        playerOtherVeh.lateralSpeed += (ux * oRightX + uz * oRightZ) * pushSpd;

        if (player.hp <= 0 || (playerOtherVeh.kind === 'moto' && blast.damage >= 28)) {
          player.vehicleId = null;
          playerOtherVeh.occupiedBy = 'none';
          triggerDriverlessCoasting(playerOtherVeh, -1);
          player.heading = Math.atan2(uz, ux);
          player.speed = blast.knockSpeed;
          player.knockTimer = blast.holdSec + 0.65;
          triggerRagdoll(
            player,
            {
              vx: ux * blast.knockSpeed,
              vy: blast.knockUp,
              vz: uz * blast.knockSpeed,
              spinRate: (ux >= 0 ? 1 : -1) * 3.8,
              impactZone: 'chest',
              impactDirX: ux,
              impactDirY: 0.35,
              impactDirZ: uz,
              impactStrength: blast.impactStrength,
              startVertY: (playerOtherVeh.verticalY ?? 0) + 0.28,
              holdDurationSec: player.hp <= 0 ? 60 : blast.holdSec,
              alive: player.hp > 0,
              fromMotoSeat: playerOtherVeh.kind === 'moto',
              rng,
            },
            surfaceHeightAtXZ
          );
        }
      } else {
        player.heading = Math.atan2(uz, ux);
        player.speed = blast.knockSpeed;
        player.knockTimer = player.hp <= 0 ? 60 : blast.holdSec + 0.65;
        player.swimming = false;
        player.verticalY = Math.max(player.verticalY ?? 0, 0.12);

        triggerRagdoll(
          player,
          {
            vx: ux * blast.knockSpeed,
            vy: blast.knockUp,
            vz: uz * blast.knockSpeed,
            spinRate: (ux >= 0 ? 1 : -1) * 3.6,
            impactZone: 'chest',
            impactDirX: ux,
            impactDirY: 0.35,
            impactDirZ: uz,
            impactStrength: blast.impactStrength,
            startVertY: player.verticalY,
            holdDurationSec: player.hp <= 0 ? 60 : blast.holdSec,
            alive: player.hp > 0,
            rng,
          },
          surfaceHeightAtXZ
        );
      }
    }
  }

  // Blast neighboring vehicles radially
  for (let i = 0; i < vehicles.length; i++) {
    const ov = vehicles[i];
    if (ov.id === v.id || ov.exploded || ov.id === player.vehicleId) continue;
    const ox = lngToX(ov.lng);
    const oz = latToZ(ov.lat);
    const dx = ox - vx;
    const dz = oz - vz;
    const dist = Math.hypot(dx, dz);
    if (dist > EXPLOSION_MAX_RADIUS_M) continue;

    const blast = computeExplosionBlastForDistance(dist, 220);
    if (!blast.hit) continue;
    ov.hp = Math.max(0, ov.hp - blast.damage);
    ov.hitFlash = 1;
    ov.impactShudder = Math.max(ov.impactShudder ?? 0, 0.85);
    const invD = dist > 0.05 ? 1 / dist : 1;
    const ux = dist > 0.05 ? dx * invD : 1;
    const uz = dist > 0.05 ? dz * invD : 0;
    const oFwdX = Math.cos(ov.heading);
    const oFwdZ = Math.sin(ov.heading);
    const oRightX = -oFwdZ;
    const oRightZ = oFwdX;
    const impulseSpd = blast.knockSpeed * (ov.kind === 'moto' ? 0.95 : 0.45);
    ov.speed += (ux * oFwdX + uz * oFwdZ) * impulseSpd;
    ov.lateralSpeed += (ux * oRightX + uz * oRightZ) * impulseSpd;
    ov.verticalVel = Math.max(ov.verticalVel ?? 0, blast.knockUp * 0.38);
  }

  // Blast nearby pedestrians radially using 12-node Verlet ragdolls
  for (let p = 0; p < peds.length; p++) {
    const ped = peds[p];
    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dx = px - vx;
    const dz = pz - vz;
    const dist = Math.hypot(dx, dz);
    if (dist > EXPLOSION_MAX_RADIUS_M) continue;

    const pedMaxHp = ped.maxHp ?? (ped.role === 'police' ? 130 : 100);
    const blast = computeExplosionBlastForDistance(dist, pedMaxHp);
    if (!blast.hit) continue;

    const curHp = ped.hp ?? pedMaxHp;
    const nextHp = Math.max(0, curHp - blast.damage);
    ped.hp = nextHp;
    ped.hitFlash = 1;
    ped.state = 'ko';
    ped.koTimer = nextHp <= 0 ? 45 : Math.max(ped.koTimer, blast.holdSec + 1.8);
    ped.panicTimer = 0;
    ped.combatAggroTimer = 0;
    ped.combatReactionTimer = 0;
    ped.combatMoveSpeed = 0;
    ped.equippedWeapon = 'unarmed';
    ped.dialogueText = null;

    const invD = dist > 0.05 ? 1 / dist : 1;
    const ux = dist > 0.05 ? dx * invD : 1;
    const uz = dist > 0.05 ? dz * invD : 0;

    triggerRagdoll(
      ped,
      {
        vx: ux * blast.knockSpeed,
        vy: blast.knockUp,
        vz: uz * blast.knockSpeed,
        spinRate: (ux >= 0 ? 1 : -1) * 3.8,
        impactZone: 'chest',
        impactDirX: ux,
        impactDirY: 0.35,
        impactDirZ: uz,
        impactStrength: blast.impactStrength,
        startVertY: (ped.verticalY ?? 0) + 0.08,
        holdDurationSec: nextHp <= 0 ? 999 : blast.holdSec,
        alive: nextHp > 0,
        rng,
      },
      surfaceHeightAtXZ
    );
  }

  const ev: VehicleExplosionEvent = {
    vehicle: v,
    x: vx,
    y: vy,
    z: vz,
    playerInsideKilled,
    playerBlastHit,
    playerBlastDamage,
  };
  callbacks?.onExplosion?.(ev);
  return ev;
}

/**
 * Steps fire ignition and 5-second burn countdowns across all world vehicles.
 */
export function stepBurningVehicles(
  vehicles: Vehicle[],
  player: PlayerState,
  peds: Pedestrian[],
  dt: number,
  callbacks?: FireExplosionCallbacks
): VehicleExplosionEvent[] {
  const explosions: VehicleExplosionEvent[] = [];
  if (dt <= 0) return explosions;

  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.exploded) continue;

    if (v.inWater && v.onFire) {
      v.onFire = false;
      v.fireTimer = 0;
      v.waterDamaged = true;
      continue;
    }

    if (!v.onFire && !v.waterDamaged && v.hp <= 0) {
      if (igniteVehicle(v)) {
        callbacks?.onIgnite?.(v);
      }
      continue;
    }

    if (v.onFire) {
      const nextTimer = Math.max(0, (v.fireTimer ?? VEHICLE_FIRE_DURATION_SEC) - dt);
      v.fireTimer = nextTimer;
      if (nextTimer <= 0) {
        const ev = detonateVehicleExplosion(v, vehicles, player, peds, callbacks);
        if (ev) explosions.push(ev);
      }
    }
  }

  return explosions;
}
