import React, { useState } from 'react';
import { Target, Trophy, Lock } from 'lucide-react';

const BUCKETS = [
  { value: '0-5', label: '0-5 Runs', hint: 'Tight over' },
  { value: '6-10', label: '6-10 Runs', hint: 'Balanced' },
  { value: '11+', label: '11+ Runs', hint: 'Big over' },
];

export default function PredictionsPanel({
  match,
  user,
  myPredictions,
  leaderboard,
  onSubmitPrediction,
  onRequireAuth,
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const openTarget = match?.openPrediction || { innings: 1, over: null };
  const targetInnings = openTarget.innings;
  const targetOver = openTarget.over;

  const existingForOpen = myPredictions.find(
    (p) => p.innings === targetInnings && p.over === targetOver
  );

  async function handlePick(bucket) {
    setError('');
    setNotice('');
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!targetOver) return;
    setSubmitting(true);
    try {
      await onSubmitPrediction({ innings: targetInnings, over: targetOver, bucket });
      setNotice(`Locked in "${bucket}" for Innings ${targetInnings}, Over ${targetOver}!`);
    } catch (err) {
      setError(err.message || 'Could not place prediction');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="card" aria-label="Over predictions">
        <div className="card-header">
          <h2 className="card-title">
            <Target size={17} color="#f59e0b" />
            Over Runs Prediction
          </h2>
          <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
            Exact: +10 pts &bull; Adjacent: +3 pts
          </span>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="alert alert-info" role="status">
            <span>{notice}</span>
          </div>
        )}

        {targetOver ? (
          <>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Predicting <strong style={{ color: 'var(--text-primary)' }}>Innings {targetInnings}, Over {targetOver}</strong>
              {existingForOpen ? (
                <span style={{ color: 'var(--emerald)', marginLeft: 8, fontWeight: 700 }}>
                  (Picked: {existingForOpen.bucket})
                </span>
              ) : (
                <span> &bull; Locks when ball {targetOver - 1}.1 is bowled</span>
              )}
            </div>

            <div className="bucket-grid">
              {BUCKETS.map((b) => {
                const selected = existingForOpen?.bucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    className={`bucket-btn ${selected ? 'selected' : ''}`}
                    disabled={submitting || Boolean(existingForOpen)}
                    onClick={() => handlePick(b.value)}
                  >
                    <span className="bucket-range">{b.label}</span>
                    <span className="bucket-hint">{b.hint}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="alert alert-info">
            <span>
              <Lock size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              All overs in this innings have started or finished. New prediction window opens shortly!
            </span>
          </div>
        )}

        {user && myPredictions.length > 0 && (
          <div>
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-secondary)', marginTop: 6 }}>
              Your Cycle Picks
            </div>
            <div className="pred-list">
              {myPredictions.map((p) => {
                const badgeCls =
                  p.status === 'pending'
                    ? 'pending'
                    : p.pointsAwarded === 10
                      ? 'win'
                      : p.pointsAwarded === 3
                        ? 'near'
                        : 'zero';
                return (
                  <div key={`${p.innings}-${p.over}`} className="pred-item">
                    <span>
                      Inn {p.innings} &bull; Over {p.over}: <strong>{p.bucket}</strong>
                      {p.status === 'scored' && (
                        <span style={{ color: 'var(--text-secondary)' }}>
                          {' '}
                          (Actual: {p.actualRuns} runs / {p.actualBucket})
                        </span>
                      )}
                    </span>
                    <span className={`pts-badge ${badgeCls}`}>
                      {p.status === 'pending' ? 'Pending' : `+${p.pointsAwarded} pts`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="Live prediction leaderboard">
        <div className="card-header">
          <h2 className="card-title">
            <Trophy size={17} color="#f59e0b" />
            Live Leaderboard
          </h2>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            {leaderboard.length} fan{leaderboard.length === 1 ? '' : 's'} ranked
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="empty-state">
            No predictions placed yet. Pick the next over bucket to claim #1!
          </div>
        ) : (
          <div className="table-wrap">
            <table className="stats-table">
              <caption className="sr-only">Match prediction leaderboard</caption>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Fan</th>
                  <th scope="col" className="num">Exact</th>
                  <th scope="col" className="num">Near</th>
                  <th scope="col" className="num">Pts</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row) => (
                  <tr
                    key={row.userId}
                    style={
                      user && row.userId === user.id
                        ? { background: 'var(--emerald-soft)' }
                        : undefined
                    }
                  >
                    <td style={{ fontWeight: 700 }}>{row.rank}</td>
                    <td style={{ fontWeight: 600 }}>{row.name}</td>
                    <td className="num">{row.exactHits}</td>
                    <td className="num">{row.nearHits}</td>
                    <td className="num" style={{ fontWeight: 800, color: 'var(--emerald)' }}>
                      {row.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
