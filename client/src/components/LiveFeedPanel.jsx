import React from 'react';
import { Sparkles, Radio } from 'lucide-react';

function getBallBadge(ball) {
  if (ball.isWicket) return { label: 'W', cls: 'wicket' };
  if (ball.isSix) return { label: '6', cls: 'six' };
  if (ball.isFour) return { label: '4', cls: 'four' };
  if (ball.extraType === 'wide') return { label: ball.runs > 1 ? `${ball.runs - 1}wd` : 'wd', cls: 'extra' };
  if (ball.extraType === 'noball') return { label: ball.runsOffBat > 0 ? `${ball.runsOffBat}nb` : 'nb', cls: 'extra' };
  if (ball.extraType === 'legbye') return { label: `${ball.runs}lb`, cls: 'extra' };
  if (ball.extraType === 'bye') return { label: `${ball.runs}b`, cls: 'extra' };
  return { label: ball.runs === 0 ? '•' : String(ball.runs), cls: '' };
}

export default function LiveFeedPanel({ match, balls, loading }) {
  const summaries = (match?.inningsData || [])
    .map((inn) => inn.summary)
    .filter(Boolean)
    .reverse();

  const orderedBalls = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <section className="card" aria-label="Live ball-by-ball commentary">
      <div className="card-header">
        <h2 className="card-title">
          <Radio size={17} color="#00d084" />
          Live Ball-by-Ball Feed
        </h2>
        <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }} className="tabular">
          {orderedBalls.length} deliveries (latest seq #{orderedBalls[0]?.seq ?? match?.lastSeq ?? 0})
        </span>
      </div>

      {summaries.map((sum) => (
        <div key={`summary-${sum.inningsNumber}-${sum.generatedAt}`} className="summary-card">
          <div className="summary-badge">
            <Sparkles size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            AI Innings {sum.inningsNumber} Summary &bull; 3 Key Highlights
          </div>
          <p className="summary-headline">{sum.headline}</p>
          <ul className="summary-list">
            {(sum.highlights || []).map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      ))}

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : orderedBalls.length === 0 ? (
        <div className="empty-state">
          Waiting for the opening delivery of this match cycle...
        </div>
      ) : (
        <div className="feed-list">
          {orderedBalls.map((ball) => {
            const badge = getBallBadge(ball);
            const cardHighlight = ball.isWicket
              ? 'highlight-wicket'
              : ball.isFour || ball.isSix
                ? 'highlight-boundary'
                : '';
            return (
              <article key={ball.seq} className={`ball-card ${cardHighlight}`}>
                <div className="ball-orb-col">
                  <span className={`ball-dot ${badge.cls}`}>{badge.label}</span>
                  <span className="ball-over-label">{ball.displayOver}</span>
                  <span className="ball-seq-label">#{ball.seq}</span>
                </div>
                <div>
                  <div className="ball-meta-line">
                    <span>
                      {ball.bowler} to {ball.batsman}
                    </span>
                    <span className="ball-score-tag">
                      Inn {ball.innings} &bull; {ball.scoreSnapshot?.runs}/{ball.scoreSnapshot?.wickets}
                    </span>
                  </div>
                  {ball.commentary ? (
                    <p className="ball-commentary">{ball.commentary}</p>
                  ) : (
                    <p className="commentary-pending">Generating live AI commentary...</p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
