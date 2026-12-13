import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express, { Request, Response } from 'express';
import { WebSocketServer } from 'ws';
import type { ClientWsMessage, OfflineEventItem, ActivitySegment, UserSettings } from '@anti-eye/shared';
import { EyeStateArbiter } from './arbiter.js';
import { AntiEyeStore, hashSyncKey } from './db.js';

export interface AntiEyeServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  webDistDir?: string;
}

export interface AntiEyeServerHandle {
  port: number;
  host: string;
  lanUrls: string[];
  server: http.Server;
  arbiter: EyeStateArbiter;
  store: AntiEyeStore;
  close: () => Promise<void>;
}

export function getLanUrls(port: number): string[] {
  const ifaces = os.networkInterfaces();
  const urls: string[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    // 跳过明显虚拟网卡优先展示真实局域网 IP
    const isVirtual = /vEthernet|VirtualBox|VMware|WSL|Docker|Loopback/i.test(name);
    for (const addr of list) {
      if (addr.family === 'IPv4' && !addr.internal) {
        const url = `http://${addr.address}:${port}`;
        if (isVirtual) {
          urls.push(url);
        } else {
          urls.unshift(url);
        }
      }
    }
  }
  return Array.from(new Set(urls));
}

function resolveRoomId(req: Request): string {
  const key =
    (req.headers['x-sync-key'] as string | undefined) ||
    (req.query.syncKey as string | undefined) ||
    'personal-anti-eye';
  return hashSyncKey(key);
}

export async function startAntiEyeServer(
  options: AntiEyeServerOptions = {},
): Promise<AntiEyeServerHandle> {
  const port = options.port ?? Number(process.env.PORT ?? 3847);
  const host = options.host ?? process.env.HOST ?? '0.0.0.0';
  const dbPath =
    options.dbPath ??
    process.env.ANTI_EYE_DB_PATH ??
    path.resolve(process.cwd(), 'data', 'anti-eye.sqlite');

  const store = new AntiEyeStore(dbPath);
  let actualPort = port;
  const arbiter = new EyeStateArbiter(store, () => getLanUrls(actualPort));
  arbiter.start();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/v1/health', (_req: Request, res: Response) => {
    res.json({ ok: true, serverTimeMs: Date.now(), version: '1.0.0' });
  });

  app.get('/api/v1/time', (_req: Request, res: Response) => {
    res.json({ serverTimeMs: Date.now() });
  });

  app.get('/api/v1/network', (_req: Request, res: Response) => {
    res.json({ port: actualPort, lanUrls: getLanUrls(actualPort) });
  });

  app.get('/api/v1/state', (req: Request, res: Response) => {
    const roomId = resolveRoomId(req);
    const snap = arbiter.getRoomSnapshot(roomId);
    res.json({
      serverTimeMs: Date.now(),
      ...snap,
      lanUrls: getLanUrls(actualPort),
    });
  });

  app.get('/api/v1/settings', (req: Request, res: Response) => {
    const roomId = resolveRoomId(req);
    const snap = arbiter.getRoomSnapshot(roomId);
    res.json({ settings: snap.settings });
  });

  app.put('/api/v1/settings', (req: Request, res: Response) => {
    const roomId = resolveRoomId(req);
    const updated = arbiter.updateSettings(roomId, req.body as Partial<UserSettings>);
    res.json({ settings: updated });
  });

  app.post('/api/v1/sync/batch', (req: Request, res: Response) => {
    const roomId = resolveRoomId(req);
    const body = req.body as {
      events?: OfflineEventItem[];
      segments?: Array<Omit<ActivitySegment, 'id'> & { id?: string }>;
    };
    const state = arbiter.processOfflineBatch(
      roomId,
      Array.isArray(body?.events) ? body.events : [],
      Array.isArray(body?.segments) ? body.segments : [],
    );
    const snap = arbiter.getRoomSnapshot(roomId);
    res.json({ serverTimeMs: Date.now(), state, devices: snap.devices });
  });

  app.get('/api/v1/stats/summary', (req: Request, res: Response) => {
    const roomId = resolveRoomId(req);
    res.json(arbiter.getStatsSummary(roomId));
  });

  app.delete('/api/v1/devices/:deviceId', (req: Request, res: Response) => {
    const roomId = resolveRoomId(req);
    arbiter.removeDevice(roomId, String(req.params.deviceId));
    res.json({ ok: true });
  });

  app.get('/api/v1/export', (req: Request, res: Response) => {
    const roomId = resolveRoomId(req);
    res.json(arbiter.exportData(roomId));
  });

  // 托管前端 MD3 PWA 静态文件，Android 手机浏览器扫码直连即用
  const webDistDir = options.webDistDir;
  if (webDistDir && fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.get(/^(?!\/api\/|\/ws).*/, (_req: Request, res: Response) => {
      const indexFile = path.join(webDistDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Web UI not built yet.');
      }
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
    const syncKey = url.searchParams.get('syncKey') || 'personal-anti-eye';
    const roomId = hashSyncKey(syncKey);

    const conn = arbiter.attachClient(ws, roomId);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as ClientWsMessage;
        arbiter.handleClientMessage(conn, msg);
      } catch {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON message' }));
      }
    });

    ws.on('close', () => {
      arbiter.detachClient(conn);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        actualPort = addr.port;
      }
      resolve();
    });
  });

  const lanUrls = getLanUrls(actualPort);

  return {
    port: actualPort,
    host,
    lanUrls,
    server,
    arbiter,
    store,
    close: async () => {
      arbiter.stop();
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    },
  };
}
