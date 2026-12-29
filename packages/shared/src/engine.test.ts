import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  applyBreakAction,
  createInitialState,
  onGameStateChange,
  onLocalActive,
  onLocalIdle,
  onPeerPacket,
  tickEyeState,
} from './engine.js';

describe('Anti-Eye v2.0 Pure Local + UDP Peer State Machine', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    workDurationSec: 1200,
    shortBreakSec: 20,
    autoResetIdleSec: 20,
    autoStartRest: true,
    preBreakWarnSec: 15,
  };

  it('零点击黄金闭环：提前 15s 轻预告 -> 到点自动进入 20s 远眺 -> 20s 后自动结束', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);

    ({ state } = onLocalActive(state, settings, t0));
    assert.equal(state.phase, 'ACTIVE');

    // T - 10s（进入 15 秒预警窗口）
    const warn = tickEyeState(state, settings, true, t0 + 1190_000);
    state = warn.state;
    assert.equal(warn.effects.preBreakWarning, true);
    assert.equal(state.preBreakWarned, true);

    // 同一轮不重复触发预告
    const warnAgain = tickEyeState(state, settings, true, t0 + 1195_000);
    assert.equal(warnAgain.effects.preBreakWarning, undefined);

    // T = 20:00 到点：零点击自动进入 RESTING
    const due = tickEyeState(state, settings, true, t0 + 1200_000);
    state = due.state;
    assert.equal(state.phase, 'RESTING');
    assert.equal(due.effects.restStarted, true);
    assert.equal(state.restEndsAtMs, t0 + 1220_000);

    // 20 秒结束：自动完成休息并开启下一轮
    const finished = tickEyeState(state, settings, true, t0 + 1220_000);
    assert.equal(finished.state.phase, 'ACTIVE');
    assert.equal(finished.state.cycleCount, 1);
    assert.equal(finished.effects.restCompleted, true);
  });

  it('手动确认模式（autoStartRest = false）：到点进入 BREAK_DUE 等待点击', () => {
    const t0 = 1_700_000_000_000;
    const manualSettings = { ...settings, autoStartRest: false };
    let state = createInitialState(t0);
    ({ state } = onLocalActive(state, manualSettings, t0));

    const due = tickEyeState(state, manualSettings, true, t0 + 1200_000);
    assert.equal(due.state.phase, 'BREAK_DUE');
    assert.equal(due.effects.breakDue, true);
  });

  it('局域网 UDP 无感接力：PC 用眼 15m 离开，10 秒后手机亮屏无缝接续剩余 5m', () => {
    const t0 = 1_700_000_000_000;
    let phoneState = createInitialState(t0);

    // 收到 PC 发来的局域网 UDP 离开包（累计已用眼 15 分钟）
    const peerRes = onPeerPacket(
      phoneState,
      settings,
      {
        v: 2,
        type: 'idle',
        deviceId: 'win-1',
        deviceName: 'Windows 电脑',
        platform: 'windows',
        active: false,
        phase: 'IDLE',
        elapsedMs: 15 * 60_000,
        inGame: false,
        gameName: null,
        ts: t0,
      },
      false,
      t0,
    );
    phoneState = peerRes.state;

    // 10 秒后手机解锁亮屏（< 20s 休息阈值）-> 无缝接力剩余 5 分钟！
    const wake = onLocalActive(phoneState, settings, t0 + 10_000);
    assert.equal(wake.state.phase, 'ACTIVE');
    assert.equal(wake.state.accumulatedActiveMs, 15 * 60_000);
    assert.equal(wake.state.nextBreakAtMs, t0 + 10_000 + 5 * 60_000);
    assert.ok(wake.state.handoffNotice?.includes('Windows 电脑'));
  });

  it('自然休息重置：空闲 >= 20 秒后自动清零重新计时', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    ({ state } = onLocalActive(state, settings, t0));
    ({ state } = onLocalIdle(state, t0 + 10 * 60_000, t0 + 10 * 60_000));

    const afterRest = onLocalActive(state, settings, t0 + 10 * 60_000 + 30_000);
    assert.equal(afterRest.state.accumulatedActiveMs, 0);
  });

  it('游戏防打扰：对局期间不发预告、不弹休息，一局结束立刻自动进入局后远眺', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    ({ state } = onLocalActive(state, settings, t0));
    ({ state } = onGameStateChange(state, settings, true, 'League of Legends', t0 + 600_000));

    // 对局期间到点 -> 静默暂缓
    const due = tickEyeState(state, settings, true, t0 + 1200_000);
    state = due.state;
    assert.equal(state.phase, 'BREAK_DUE');
    assert.equal(state.breakDeferredByGame, true);
    assert.equal(due.effects.restStarted, undefined);
    assert.equal(due.effects.breakDue, undefined);

    // 对局结束 -> 立刻触发局后休息！
    const end = onGameStateChange(state, settings, false, null, t0 + 1800_000);
    assert.equal(end.state.phase, 'RESTING');
    assert.equal(end.effects.restStarted, true);
    assert.equal(end.effects.afterGame, true);
  });

  it('对端休息操作同步：PC 点击完成休息，手机端收到 UDP 包立刻同步重置', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState(t0);
    ({ state } = onLocalActive(state, settings, t0));
    ({ state } = applyBreakAction(state, settings, 'snooze', true, t0 + 5000, 300));
    assert.equal(state.phase, 'SNOOZED');

    const synced = onPeerPacket(
      state,
      settings,
      {
        v: 2,
        type: 'action',
        deviceId: 'win-1',
        deviceName: 'Windows 电脑',
        platform: 'windows',
        active: true,
        phase: 'ACTIVE',
        elapsedMs: 0,
        inGame: false,
        gameName: null,
        action: 'complete_rest',
        ts: t0 + 10_000,
      },
      true,
      t0 + 10_000,
    );
    assert.equal(synced.state.phase, 'ACTIVE');
    assert.equal(synced.state.accumulatedActiveMs, 0);
  });

  it('长短休严格同步：PC 进入 5 分钟长休，手机轮次落后也能同步为 5 分钟长休而非 20 秒', () => {
    const t0 = 1_700_000_000_000;
    let phoneState = createInitialState(t0);
    ({ state: phoneState } = onLocalActive(phoneState, settings, t0));
    assert.equal(phoneState.cycleCount, 0);

    const synced = onPeerPacket(
      phoneState,
      settings,
      {
        v: 2,
        type: 'action',
        deviceId: 'win-1',
        deviceName: 'Windows 电脑',
        platform: 'windows',
        active: true,
        phase: 'RESTING',
        elapsedMs: 0,
        cycleCount: 2,
        breakType: 'long',
        restRemainingMs: 300_000,
        phaseChangedAtMs: t0 + 10_000,
        inGame: false,
        gameName: null,
        action: 'start_rest',
        ts: t0 + 10_000,
      },
      true,
      t0 + 10_000,
    );
    assert.equal(synced.state.phase, 'RESTING');
    assert.equal(synced.state.currentBreakType, 'long');
    assert.equal(synced.state.cycleCount, 2);
    assert.equal(synced.state.restEndsAtMs, t0 + 310_000);
  });

  it('丢包兜底收敛：手机完成 20 秒休息后电脑漏收 action，下次心跳立刻结束电脑端残余长休', () => {
    const t0 = 1_700_000_000_000;
    let pcState = createInitialState(t0);
    ({ state: pcState } = onLocalActive(pcState, settings, t0));
    pcState = { ...pcState, cycleCount: 2 };
    ({ state: pcState } = applyBreakAction(pcState, settings, 'start_rest', true, t0 + 5_000));
    assert.equal(pcState.phase, 'RESTING');
    assert.equal(pcState.currentBreakType, 'long');

    // 25 秒后，手机早已完成 20 秒休息并重新进入 ACTIVE，发来普通 beacon 心跳
    const recovered = onPeerPacket(
      pcState,
      settings,
      {
        v: 2,
        type: 'beacon',
        deviceId: 'android-1',
        deviceName: 'Android 手机',
        platform: 'android',
        active: true,
        phase: 'ACTIVE',
        elapsedMs: 4_000,
        cycleCount: 1,
        breakType: 'short',
        phaseChangedAtMs: t0 + 25_000,
        inGame: false,
        gameName: null,
        ts: t0 + 29_000,
      },
      true,
      t0 + 29_000,
    );
    assert.equal(recovered.state.phase, 'ACTIVE');
    assert.equal(recovered.state.cycleCount, 1);
    assert.equal(recovered.state.restEndsAtMs, null);
    assert.equal(recovered.effects.restCompleted, true);
  });
});
