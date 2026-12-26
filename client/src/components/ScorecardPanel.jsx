import React, { useState } from 'react';
import { ClipboardList } from 'lucide-react';

export default function ScorecardPanel({ match }) {
  const [selectedInnings, setSelectedInnings] = useState(null);
  const inningsList = match?.inningsData || [];
  const activeIdx = selectedInnings
    ? selectedInnings - 1
    : Math.max(0, (match?.currentInnings || 1) - 1);
  const inn = inningsList[activeIdx];

  if (!match || !inn) {
    return (
      <section className="card">
        <div className="skeleton" style={{ height: 180 }} />
      </section>
    );
  }

  return (
    <section className="card" aria-label="Full match scorecard">
      <div className="card-header">
        <h2 className="card-title">
          <ClipboardList size={17} color="#38bdf8" />
          Scorecard
        </h2>
        <div style={{ display: 'flex', gap: 6 }}>
          {inningsList.map((item) => (
            <button
              key={item.inningsNumber}
              type="button"
              className={`btn btn-sm ${activeIdx === item.inningsNumber - 1 ? 'btn-primary' : ''}`}
              onClick={() => setSelectedInnings(item.inningsNumber)}
            >
              {item.battingShort} ({item.runs}/{item.wickets})
            </button>
          ))}
        </div>
      </div>

      <div style={{ marginBottom: 14 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '0.84rem',
            marginBottom: 8,
            color: 'var(--text-secondary)',
          }}
        >
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>{inn.battingTeam}</strong>{' '}
            {inn.runs}/{inn.wickets} ({inn.overs} ov)
          </span>
          <span className="tabular">
            Extras: {inn.extras?.total || 0} (wd {inn.extras?.wides || 0}, nb {inn.extras?.noBalls || 0}, lb{' '}
            {inn.extras?.legByes || 0})
          </span>
        </div>

        <div className="table-wrap">
          <table className="stats-table">
            <caption className="sr-only">Batting statistics</caption>
            <thead>
              <tr>
                <th scope="col">Batter</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">R</th>
                <th scope="col" className="num">B</th>
                <th scope="col" className="num">4s</th>
                <th scope="col" className="num">6s</th>
                <th scope="col" className="num">SR</th>
              </tr>
            </thead>
            <tbody>
              {(inn.batsmen || []).length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ color: 'var(--text-muted)', textAlign: 'center' }}>
                    Innings has not started yet.
                  </td>
                </tr>
              ) : (
                inn.batsmen.map((b) => {
                  const sr = b.balls > 0 ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0';
                  const isCrease = b.name === inn.striker || b.name === inn.nonStriker;
                  return (
                    <tr key={b.name}>
                      <td style={{ fontWeight: isCrease && !b.isOut ? 700 : 500 }}>
                        {b.name}
                        {b.name === inn.striker && !b.isOut ? ' *' : ''}
                      </td>
                      <td style={{ color: b.isOut ? 'var(--text-secondary)' : 'var(--emerald)' }}>
                        {b.dismissal}
                      </td>
                      <td className="num" style={{ fontWeight: 700 }}>{b.runs}</td>
                      <td className="num">{b.balls}</td>
                      <td className="num">{b.fours}</td>
                      <td className="num">{b.sixes}</td>
                      <td className="num">{sr}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {inn.fallOfWickets?.length > 0 && (
        <div style={{ marginBottom: 14, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          <strong style={{ color: 'var(--text-primary)' }}>Fall of wickets: </strong>
          {inn.fallOfWickets.map((f) => `${f.score} (${f.batsman}, ${f.over})`).join(' • ')}
        </div>
      )}

      <div className="table-wrap">
        <table className="stats-table">
          <caption className="sr-only">Bowling statistics</caption>
          <thead>
            <tr>
              <th scope="col">Bowler</th>
              <th scope="col" className="num">O</th>
              <th scope="col" className="num">R</th>
              <th scope="col" className="num">W</th>
              <th scope="col" className="num">Econ</th>
            </tr>
          </thead>
          <tbody>
            {(inn.bowlers || []).length === 0 ? (
              <tr>
                <td colSpan={5} style={{ color: 'var(--text-muted)', textAlign: 'center' }}>
                  No overs bowled yet.
                </td>
              </tr>
            ) : (
              inn.bowlers.map((bw) => (
                <tr key={bw.name}>
                  <td style={{ fontWeight: bw.name === inn.bowler ? 700 : 500 }}>
                    {bw.name}
                    {bw.name === inn.bowler ? ' •' : ''}
                  </td>
                  <td className="num">{bw.overs}</td>
                  <td className="num">{bw.runsConceded}</td>
                  <td className="num" style={{ fontWeight: 700, color: bw.wickets > 0 ? 'var(--gold)' : undefined }}>
                    {bw.wickets}
                  </td>
                  <td className="num">{Number(bw.economy || 0).toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
