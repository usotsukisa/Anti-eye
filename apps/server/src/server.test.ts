import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import type { ServerWsMessage } from '@anti-eye/shared';
import { startAntiEyeServer } from './server.js';

function waitForMessage(
  ws: WebSocket,
  predicate: (m: ServerWsMessage) => boolean,
  timeoutMs = 3000,
): Promise<ServerWsMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error('Timed out waiting for WS message'));
    }, timeoutMs);

    const handler = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(raw.toString()) as ServerWsMessage;
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(msg);
      }
    };
    ws.on('message', handler);
  });
}

describe('Anti-Eye Sync Server Integration', () => {
  it('Windows 与 Android 双端通过 WebSocket 实时无缝接力与远端操作同步', async () => {
    const srv = await startAntiEyeServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:' });
    const baseUrl = `http://127.0.0.1:${srv.port}`;
    const wsUrl = `ws://127.0.0.1:${srv.port}/ws?syncKey=test-room-123`;

    const pcWs = new WebSocket(wsUrl);
    const phoneWs = new WebSocket(wsUrl);

    try {
      await Promise.all([
        waitForMessage(pcWs, (m) => m.type === 'welcome'),
        waitForMessage(phoneWs, (m) => m.type === 'welcome'),
      ]);

      // 1. Windows PC 上线并开始活跃
      const phoneSeesPc = waitForMessage(
        phoneWs,
        (m) => m.type === 'state.updated' && m.state.phase === 'ACTIVE' && m.state.primaryDeviceId === 'win-1',
      );
      pcWs.send(
        JSON.stringify({
          type: 'hello',
          deviceId: 'win-1',
          deviceName: 'Windows 台式机',
          platform: 'windows',
          isActive: true,
          clientTsMs: Date.now(),
        }),
      );
      const pcActiveMsg = await phoneSeesPc;
      assert.equal(pcActiveMsg.type, 'state.updated');
      assert.equal(pcActiveMsg.state.primaryDeviceName, 'Windows 台式机');

      // 2. Android 手机上线并无缝接力活跃
      const pcSeesHandoff = waitForMessage(
        pcWs,
        (m) => m.type === 'state.updated' && m.state.primaryDeviceId === 'and-1',
      );
      phoneWs.send(
        JSON.stringify({
          type: 'hello',
          deviceId: 'and-1',
          deviceName: 'Android 手机',
          platform: 'android',
          isActive: true,
          clientTsMs: Date.now(),
        }),
      );
      const handoffMsg = await pcSeesHandoff;
      assert.equal(handoffMsg.type, 'state.updated');
      assert.ok(handoffMsg.state.lastHandoff);
      assert.equal(handoffMsg.state.lastHandoff.fromDeviceName, 'Windows 台式机');
      assert.equal(handoffMsg.state.lastHandoff.toDeviceName, 'Android 手机');

      // 3. Android 端点击“立即休息”，Windows 端 1 秒内同步进入 RESTING 状态
      const pcSeesResting = waitForMessage(
        pcWs,
        (m) => m.type === 'state.updated' && m.state.phase === 'RESTING',
      );
      phoneWs.send(
        JSON.stringify({
          type: 'break.action',
          eventId: 'evt-rest-1',
          deviceId: 'and-1',
          action: 'start_rest',
          clientTsMs: Date.now(),
        }),
      );
      const restMsg = await pcSeesResting;
      assert.equal(restMsg.type, 'state.updated');
      assert.equal(restMsg.state.phase, 'RESTING');

      // 4. REST API 配置更新与统计接口验证
      const settingsRes = await fetch(`${baseUrl}/api/v1/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-sync-key': 'test-room-123' },
        body: JSON.stringify({ workDurationSec: 1500, reminderMode: 'strict' }),
      });
      assert.equal(settingsRes.status, 200);
      const settingsJson = (await settingsRes.json()) as { settings: { workDurationSec: number } };
      assert.equal(settingsJson.settings.workDurationSec, 1500);

      const statsRes = await fetch(`${baseUrl}/api/v1/stats/summary`, {
        headers: { 'x-sync-key': 'test-room-123' },
      });
      assert.equal(statsRes.status, 200);
      const statsJson = (await statsRes.json()) as { last7Days: unknown[] };
      assert.equal(statsJson.last7Days.length, 7);

      // 5. 模拟 Android 外出离线记录用眼片段与休息事件，回家连 Wi-Fi 批量补传合并
      const now = Date.now();
      const batchRes = await fetch(`${baseUrl}/api/v1/sync/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-sync-key': 'test-room-123' },
        body: JSON.stringify({
          segments: [
            {
              id: 'and_seg_trip_1',
              deviceId: 'and-1',
              platform: 'android',
              startedAtMs: now - 15 * 60_000,
              endedAtMs: now - 5 * 60_000, // 外出看手机 10 分钟
              source: 'offline_sync',
            },
          ],
          events: [
            {
              eventId: 'and_off_break_1',
              type: 'break.action',
              deviceId: 'and-1',
              platform: 'android',
              action: 'complete_rest',
              clientTsMs: now - 4 * 60_000,
            },
          ],
        }),
      });
      assert.equal(batchRes.status, 200);

      const afterBatchStats = (await (
        await fetch(`${baseUrl}/api/v1/stats/summary`, {
          headers: { 'x-sync-key': 'test-room-123' },
        })
      ).json()) as { today: { mobileActiveSec: number; completedBreaks: number } };
      assert.ok(afterBatchStats.today.mobileActiveSec >= 600);
      assert.ok(afterBatchStats.today.completedBreaks >= 1);
    } finally {
      pcWs.close();
      phoneWs.close();
      await srv.close();
    }
  });
});
