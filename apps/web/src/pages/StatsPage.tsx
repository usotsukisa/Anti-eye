import React from 'react';
import { BarChart3, CheckCircle2, Download, Eye, Laptop, RefreshCw, Smartphone } from 'lucide-react';
import type { StatsSummary } from '@anti-eye/shared';
import { formatDurationZh } from './DashboardPage';

interface StatsPageProps {
  stats: StatsSummary | null;
  onRefresh: () => void;
  onExport: () => void;
}

export const StatsPage: React.FC<StatsPageProps> = ({ stats, onRefresh, onExport }) => {
  const days = stats?.last7Days ?? [];
  const maxSec = Math.max(1800, ...days.map((d) => d.deduplicatedActiveSec));

  const todayDesktop = stats?.today.desktopActiveSec ?? 0;
  const todayMobile = stats?.today.mobileActiveSec ?? 0;
  const sumSplit = Math.max(1, todayDesktop + todayMobile);
  const desktopPct = Math.round((todayDesktop / sumSplit) * 100);
  const mobilePct = todayDesktop + todayMobile === 0 ? 0 : 100 - desktopPct;

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span className="md3-muted">采用跨端时间区间并集去重算法，避免双端同时亮屏导致时长翻倍。</span>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="md3-btn md3-btn-tonal" style={{ height: 38 }} onClick={onRefresh}>
            <RefreshCw size={15} />
            刷新
          </button>
          <button className="md3-btn md3-btn-outlined" style={{ height: 38 }} onClick={onExport}>
            <Download size={15} />
            导出 JSON
          </button>
        </div>
      </div>

      {/* 今日双端占比 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Eye size={18} color="var(--md-primary)" />
            今日多端用眼分布
          </div>
          <strong style={{ fontSize: 18 }}>
            共 {stats ? formatDurationZh(stats.today.deduplicatedActiveSec) : '0分钟'}
          </strong>
        </div>

        <div
          style={{
            height: 16,
            borderRadius: 999,
            overflow: 'hidden',
            display: 'flex',
            background: 'var(--md-surface-container-highest)',
            marginBottom: 14,
          }}
        >
          <div
            style={{
              width: `${desktopPct}%`,
              background: 'var(--md-primary)',
              transition: 'width 400ms var(--md-ease)',
            }}
          />
          <div
            style={{
              width: `${mobilePct}%`,
              background: 'var(--md-tertiary)',
              transition: 'width 400ms var(--md-ease)',
            }}
          />
        </div>

        <div className="grid-2">
          <div className="md3-card" style={{ padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <span className="md3-dot" style={{ background: 'var(--md-primary)' }} />
              <Laptop size={15} />
              Windows 桌面端
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
              {formatDurationZh(todayDesktop)}
              <span className="md3-muted" style={{ marginLeft: 8 }}>
                ({desktopPct}%)
              </span>
            </div>
          </div>

          <div className="md3-card" style={{ padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <span className="md3-dot" style={{ background: 'var(--md-tertiary)' }} />
              <Smartphone size={15} />
              Android 移动端
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
              {formatDurationZh(todayMobile)}
              <span className="md3-muted" style={{ marginLeft: 8 }}>
                ({mobilePct}%)
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 最近 7 天趋势柱状图 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <BarChart3 size={18} color="var(--md-primary)" />
            近 7 日真实用眼趋势
          </div>
          <span className="md3-chip md3-chip-active">
            <CheckCircle2 size={14} />
            7日休息达成率 {stats?.complianceRate ?? 100}%
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${Math.max(1, days.length)}, 1fr)`,
            gap: 12,
            alignItems: 'end',
            height: 210,
            paddingTop: 16,
          }}
        >
          {days.map((d, idx) => {
            const pct = Math.max(6, Math.round((d.deduplicatedActiveSec / maxSec) * 100));
            const isToday = idx === days.length - 1;
            const totalBreaks = d.completedBreaks + d.autoRestedBreaks;
            return (
              <div
                key={d.date}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  height: '100%',
                  justifyContent: 'flex-end',
                  gap: 8,
                }}
                title={`${d.date}：真实用眼 ${formatDurationZh(d.deduplicatedActiveSec)}，完成休息 ${totalBreaks} 次`}
              >
                <span className="md3-muted" style={{ fontSize: 11.5 }}>
                  {d.deduplicatedActiveSec > 0 ? `${Math.round(d.deduplicatedActiveSec / 60)}m` : '-'}
                </span>
                <div
                  style={{
                    width: '100%',
                    maxWidth: 44,
                    height: `${Math.round(pct * 1.35)}px`,
                    borderRadius: '14px 14px 6px 6px',
                    background: isToday ? 'var(--md-primary)' : 'var(--md-primary-container)',
                    transition: 'height 380ms var(--md-ease)',
                  }}
                />
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 12, fontWeight: isToday ? 700 : 500 }}>
                    {isToday ? '今天' : d.date.slice(5)}
                  </div>
                  <div className="md3-muted" style={{ fontSize: 11 }}>
                    休 {totalBreaks} 次
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
};
