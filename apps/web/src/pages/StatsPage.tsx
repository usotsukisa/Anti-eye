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
      {/* 2 列核心 Bento 指标 */}
      <section className="bento-2">
        <div className="md3-card-primary-soft">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, opacity: 0.85, fontWeight: 600 }}>
            <Eye size={15} />
            今日真实用眼
          </div>
          <div className="metric-value" style={{ marginTop: 8 }}>
            {stats ? formatDurationZh(stats.today.deduplicatedActiveSec) : '0分钟'}
          </div>
          <div style={{ fontSize: 11.5, opacity: 0.8, marginTop: 4 }}>跨端重叠已自动去重</div>
        </div>

        <div className="md3-card">
          <div className="md3-muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <CheckCircle2 size={15} color="var(--md-primary)" />
            7 日休息达成率
          </div>
          <div className="metric-value" style={{ marginTop: 8 }}>
            {stats?.complianceRate ?? 100}%
          </div>
          <div className="md3-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
            连续打卡 {stats?.streakDays ?? 1} 天
          </div>
        </div>
      </section>

      {/* 今日双端占比 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header" style={{ marginBottom: 12 }}>
          <div className="md3-card-title">今日双端用眼分布</div>
          <button className="md3-icon-btn" onClick={onRefresh} title="刷新统计" style={{ width: 34, height: 34 }}>
            <RefreshCw size={16} />
          </button>
        </div>

        <div
          style={{
            height: 14,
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

        <div className="bento-2">
          <div className="md3-card" style={{ padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
              <span className="md3-dot" style={{ background: 'var(--md-primary)' }} />
              <Laptop size={14} />
              桌面端
            </div>
            <div style={{ fontSize: 19, fontWeight: 700, marginTop: 6 }}>
              {formatDurationZh(todayDesktop)}
              <span className="md3-muted" style={{ marginLeft: 6, fontSize: 12 }}>
                {desktopPct}%
              </span>
            </div>
          </div>

          <div className="md3-card" style={{ padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
              <span className="md3-dot" style={{ background: 'var(--md-tertiary)' }} />
              <Smartphone size={14} />
              手机端
            </div>
            <div style={{ fontSize: 19, fontWeight: 700, marginTop: 6 }}>
              {formatDurationZh(todayMobile)}
              <span className="md3-muted" style={{ marginLeft: 6, fontSize: 12 }}>
                {mobilePct}%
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
            近 7 日用眼趋势
          </div>
          <button
            className="md3-btn md3-btn-text"
            style={{ height: 32, fontSize: 12.5, padding: '0 8px' }}
            onClick={onExport}
          >
            <Download size={14} />
            导出
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${Math.max(1, days.length)}, 1fr)`,
            gap: 8,
            alignItems: 'end',
            height: 195,
            paddingTop: 12,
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
                  gap: 6,
                }}
              >
                <span className="md3-muted" style={{ fontSize: 11 }}>
                  {d.deduplicatedActiveSec > 0 ? `${Math.round(d.deduplicatedActiveSec / 60)}m` : '-'}
                </span>
                <div
                  style={{
                    width: '100%',
                    maxWidth: 34,
                    height: `${Math.round(pct * 1.2)}px`,
                    borderRadius: '12px 12px 5px 5px',
                    background: isToday ? 'var(--md-primary)' : 'var(--md-primary-container)',
                    transition: 'height 380ms var(--md-ease)',
                  }}
                />
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 11.5, fontWeight: isToday ? 700 : 500 }}>
                    {isToday ? '今天' : d.date.slice(5)}
                  </div>
                  <div className="md3-muted" style={{ fontSize: 10.5 }}>
                    {totalBreaks}休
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
