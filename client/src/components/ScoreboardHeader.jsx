import React from 'react';

function classifyBallToken(token) {
  if (token === 'W') return 'wicket';
  if (token === '6') return 'six';
  if (token === '4') return 'four';
  if (token.includes('wd') || token.includes('nb') || token.includes('lb') || token.includes('b')) {
    return 'extra';
  }
  return '';
}

export default function ScoreboardHeader({ match }) {
  if (!match) {
    return (
      <section className="scoreboard-card" aria-label="Loading scoreboard">
        <div className="skeleton" style={{ height: 96 }} />
      </section>
    );
  }

  const sb = match.scoreboard;
  const statusClass =
    match.status === 'live' ? 'live' : match.status === 'innings_break' ? 'break' : 'completed';
  const statusLabel =
    match.status === 'live'
      ? `LIVE • INN ${sb.innings}`
      : match.status === 'innings_break'
        ? 'INNINGS BREAK'
        : 'MATCH COMPLETE';

  return (
    <section className="scoreboard-card" aria-label="Live scoreboard">
      <div className="score-meta-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={`live-badge ${statusClass}`}>{statusLabel}</span>
          <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>{match.title}</span>
        </div>
        <span className="match-venue">
          {match.venue} • {match.format} (Cycle #{match.cycle})
        </span>
      </div>

      <div className="score-main-grid">
        <div aria-live="polite">
          <div className="score-big-row">
            <span className="team-short">{sb.battingShort}</span>
            <span className="score-figures tabular">
              {sb.runs}/{sb.wickets}
            </span>
            <span className="score-overs tabular">
              ({sb.overs} / {match.oversPerInnings} ov)
            </span>
          </div>

          <div className="score-sub-metrics tabular">
            <span>
              CRR: <strong>{sb.runRate.toFixed(2)}</strong>
            </span>
            {sb.firstInningsScore && (
              <span>
                1st Inn: <strong>{sb.firstInningsScore}</strong>
              </span>
            )}
            {match.target !== null && (
              <span>
                Target: <strong>{match.target}</strong>
              </span>
            )}
            {sb.requiredRunRate !== null && (
              <span>
                RRR: <strong>{sb.requiredRunRate.toFixed(2)}</strong>
              </span>
            )}
          </div>

          {match.status === 'live' && match.currentInnings === 2 && sb.runsNeeded !== null && (
            <div className="chase-banner tabular">
              {sb.battingShort} need {sb.runsNeeded} run{sb.runsNeeded === 1 ? '' : 's'} in{' '}
              {sb.ballsRemaining} ball{sb.ballsRemaining === 1 ? '' : 's'}
            </div>
          )}

          {match.result && <div className="result-banner">{match.result}</div>}
        </div>

        <div className="crease-panel">
          <div className="crease-row">
            <span className="crease-label">Batters</span>
            <span className="tabular" style={{ fontWeight: 600 }}>
              {sb.striker}* &bull; {sb.nonStriker}
            </span>
          </div>
          <div className="crease-row">
            <span className="crease-label">Bowler</span>
            <span className="tabular" style={{ fontWeight: 600 }}>
              {sb.bowler}
            </span>
          </div>
          <div>
            <span className="crease-label">This Over</span>
            <div className="this-over-strip" aria-label="Current over deliveries">
              {(sb.recentOverBalls || []).length === 0 ? (
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Waiting for first ball...
                </span>
              ) : (
                sb.recentOverBalls.map((tok, idx) => (
                  <span key={`${idx}-${tok}`} className={`ball-dot ${classifyBallToken(tok)}`}>
                    {tok}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
