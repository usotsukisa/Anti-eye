import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  applyBreakAction,
  applyDeviceActive,
  applyDeviceIdle,
  applyGameState,
  createInitialState,
  mergeActivityIntervals,
  tickState,
} from './engine.js';
import type { DevicePresence } from './types.js';

describe('Anti-Eye Global Eye-Strain State Machine', () => {
  const settings = { ...DEFAULT_SETTINGS, workDurationSec: 1200, shortBreakSec: 20, autoResetIdleSec: 20 };

  it('无缝接力：PC 用眼 15 分钟离开，10 秒后手机解锁应接续剩余 5 分钟', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    let devices: DevicePresence[] = [];

    // 1. PC 开始活跃
    const r1 = applyDeviceActive(state, devices, settings, {
      deviceId: 'pc-1',
      deviceName: 'Windows PC',
      platform: 'windows',
      nowMs: t0,
    });
    state = r1.state;
    devices = r1.devices;
    assert.equal(state.phase, 'ACTIVE');
    assert.equal(state.nextBreakAtMs, t0 + 1200_000);

    // 2. 15 分钟后 PC 离开（真实最后输入为 t0 + 15min）
    const t15 = t0 + 15 * 60_000;
    const r2 = applyDeviceIdle(state, devices, settings, {
      deviceId: 'pc-1',
      lastInputAtMs: t15,
      nowMs: t15 + 30_000,
    });
    state = r2.state;
    devices = r2.devices;
    assert.equal(state.phase, 'IDLE');
    assert.equal(state.accumulatedActiveMs, 15 * 60_000);

    // 3. 仅隔 10 秒（< 20s 休息阈值）手机亮屏解锁
    const tPhone = t15 + 10_000;
    const r3 = applyDeviceActive(state, devices, settings, {
      deviceId: 'android-1',
      deviceName: 'Pixel Android',
      platform: 'android',
      nowMs: tPhone,
    });
    state = r3.state;
    devices = r3.devices;
    assert.equal(state.phase, 'ACTIVE');
    assert.equal(state.accumulatedActiveMs, 15 * 60_000);
    assert.equal(state.nextBreakAtMs, tPhone + 5 * 60_000);
    assert.equal(state.primaryDeviceId, 'android-1');
    assert.ok(state.lastHandoff);
    assert.equal(state.lastHandoff.fromDeviceName, 'Windows PC');
    assert.equal(state.lastHandoff.toDeviceName, 'Pixel Android');
    assert.equal(state.lastHandoff.gapSec, 10);
  });

  it('自然休息重置：PC 离开 30 秒（>= 20s 阈值）后再拿手机应自动重置计时', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    let devices: DevicePresence[] = [];

    ({ state, devices } = applyDeviceActive(state, devices, settings, {
      deviceId: 'pc-1',
      deviceName: 'Windows PC',
      platform: 'windows',
      nowMs: t0,
    }));

    const t15 = t0 + 15 * 60_000;
    ({ state, devices } = applyDeviceIdle(state, devices, settings, {
      deviceId: 'pc-1',
      lastInputAtMs: t15,
      nowMs: t15,
    }));

    // 30 秒后手机解锁
    const tPhone = t15 + 30_000;
    const r3 = applyDeviceActive(state, devices, settings, {
      deviceId: 'android-1',
      deviceName: 'Android Phone',
      platform: 'android',
      nowMs: tPhone,
    });
    assert.equal(r3.state.phase, 'ACTIVE');
    assert.equal(r3.state.accumulatedActiveMs, 0);
    assert.equal(r3.state.nextBreakAtMs, tPhone + 1200_000);
    assert.equal(r3.breakRecord?.status, 'auto_rested');
  });

  it('双端同时活跃防重复计时：PC 与手机同时亮屏不双倍扣减倒计时', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    let devices: DevicePresence[] = [];

    ({ state, devices } = applyDeviceActive(state, devices, settings, {
      deviceId: 'pc-1',
      deviceName: 'Windows PC',
      platform: 'windows',
      nowMs: t0,
    }));

    // 5 分钟后手机也亮屏
    const t5 = t0 + 5 * 60_000;
    ({ state, devices } = applyDeviceActive(state, devices, settings, {
      deviceId: 'android-1',
      deviceName: 'Android Phone',
      platform: 'android',
      nowMs: t5,
    }));

    assert.equal(state.nextBreakAtMs, t0 + 1200_000);
    assert.equal(state.activeDeviceIds.length, 2);

    // 10 分钟时 PC 进入空闲，手机仍活跃 -> 计时连续不停
    const t10 = t0 + 10 * 60_000;
    ({ state, devices } = applyDeviceIdle(state, devices, settings, {
      deviceId: 'pc-1',
      lastInputAtMs: t10,
      nowMs: t10,
    }));
    assert.equal(state.phase, 'ACTIVE');
    assert.equal(state.nextBreakAtMs, t0 + 1200_000);
    assert.equal(state.primaryDeviceId, 'android-1');
  });

  it('到点触发休息、推迟、休息倒计时自动完成', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    let devices: DevicePresence[] = [];

    ({ state, devices } = applyDeviceActive(state, devices, settings, {
      deviceId: 'pc-1',
      deviceName: 'Windows PC',
      platform: 'windows',
      nowMs: t0,
      leaseMs: 1_500_000,
    }));

    // 20 分钟到点
    const t20 = t0 + 1200_000;
    const tick1 = tickState(state, devices, settings, t20);
    assert.equal(tick1.breakTriggered, true);
    assert.equal(tick1.state.phase, 'BREAK_DUE');

    // 手机点击推迟 5 分钟
    const snoozeRes = applyBreakAction(tick1.state, tick1.devices, settings, {
      deviceId: 'android-1',
      action: 'snooze',
      snoozeSec: 300,
      nowMs: t20 + 2000,
    });
    assert.equal(snoozeRes.state.phase, 'SNOOZED');

    // 开始休息 -> 20s 后自动完成并进入下一轮
    const restRes = applyBreakAction(snoozeRes.state, snoozeRes.devices, settings, {
      deviceId: 'pc-1',
      action: 'start_rest',
      nowMs: t20 + 5000,
    });
    assert.equal(restRes.state.phase, 'RESTING');
    const doneTick = tickState(restRes.state, restRes.devices, settings, t20 + 26_000);
    assert.equal(doneTick.state.phase, 'ACTIVE');
    assert.equal(doneTick.state.cycleCount, 1);
    assert.equal(doneTick.breakRecord?.status, 'completed');
  });

  it('设备异常掉线租约过期后自动回退 IDLE', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    let devices: DevicePresence[] = [];

    ({ state, devices } = applyDeviceActive(state, devices, settings, {
      deviceId: 'pc-1',
      deviceName: 'Windows PC',
      platform: 'windows',
      nowMs: t0,
      leaseMs: 90_000,
    }));

    const expired = tickState(state, devices, settings, t0 + 95_000);
    assert.equal(expired.state.phase, 'IDLE');
    assert.equal(expired.state.activeDeviceIds.length, 0);
  });

  it('扫描线区间并集归并：准确去重重叠用眼区间', () => {
    const res = mergeActivityIntervals([
      { startedAtMs: 0, endedAtMs: 600_000 },         // PC: 0 - 10min
      { startedAtMs: 300_000, endedAtMs: 900_000 },   // Phone: 5 - 15min (与 PC 重叠 5min)
      { startedAtMs: 1_200_000, endedAtMs: 1_500_000 }, // 20 - 25min
    ]);
    assert.equal(res.intervals.length, 2);
    assert.equal(res.totalMs, 1_200_000); // 15min + 5min = 20min，而非 25min
    assert.equal(res.longestMs, 900_000);
  });

  it('游戏防打扰：对局期间到点不弹窗，一局游戏结束后立即触发提醒', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    let devices: DevicePresence[] = [];

    ({ state, devices } = applyDeviceActive(state, devices, settings, {
      deviceId: 'pc-1',
      deviceName: 'Windows PC',
      platform: 'windows',
      nowMs: t0,
      leaseMs: 2_000_000,
    }));

    // 10 分钟后进入一局游戏（例如英雄联盟对局）
    const t10 = t0 + 10 * 60_000;
    const enterGame = applyGameState(state, devices, settings, {
      deviceId: 'pc-1',
      inGame: true,
      gameName: 'League of Legends',
      nowMs: t10,
    });
    state = enterGame.state;
    devices = enterGame.devices;
    assert.equal(state.inGame, true);
    assert.equal(state.gameName, 'League of Legends');

    // 20 分钟用眼时间到（仍在对局中）-> 应暂缓提醒，不打扰！
    const t20 = t0 + 20 * 60_000;
    const midGameTick = tickState(state, devices, settings, t20);
    state = midGameTick.state;
    devices = midGameTick.devices;
    assert.equal(state.phase, 'BREAK_DUE');
    assert.equal(state.breakDeferredByGame, true);
    assert.equal(midGameTick.breakTriggered, false);

    // 32 分钟对局结束退出全屏/对局进程 -> 立刻弹出局后休息提醒！
    const t32 = t0 + 32 * 60_000;
    const exitGame = applyGameState(state, devices, settings, {
      deviceId: 'pc-1',
      inGame: false,
      gameName: null,
      nowMs: t32,
    });
    assert.equal(exitGame.state.inGame, false);
    assert.equal(exitGame.state.breakDeferredByGame, false);
    assert.equal(exitGame.breakTriggered, true);
    assert.equal(exitGame.afterGame, true);
  });
});
